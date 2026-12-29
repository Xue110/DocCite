import ipaddress
import re
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urlparse

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Chunk, Document, DocumentVersion
from app.services.documents import build_chunk_rows, extract_text

MAX_WEB_BYTES = 2_000_000
MAX_WEB_CHARS = 60_000


class _PageTextParser(HTMLParser):
    """把 HTML 转成保留段落结构的纯文本，并提取标题。"""

    SKIP_TAGS = {"script", "style", "noscript", "svg", "template", "iframe"}
    BLOCK_TAGS = {"p", "div", "section", "article", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "br", "blockquote", "pre"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.title_parts: list[str] = []
        self._skip_depth = 0
        self._in_title = False

    def handle_starttag(self, tag: str, attrs) -> None:
        if tag in self.SKIP_TAGS:
            self._skip_depth += 1
            return
        if tag == "title":
            self._in_title = True
        if tag in self.BLOCK_TAGS:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
            return
        if tag == "title":
            self._in_title = False
        if tag in self.BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        if self._in_title:
            self.title_parts.append(data)
            return
        self.parts.append(data)

    @property
    def title(self) -> str:
        return re.sub(r"\s+", " ", "".join(self.title_parts)).strip()

    @property
    def text(self) -> str:
        raw = "".join(self.parts)
        lines = [re.sub(r"[ \t\u00a0]+", " ", line).strip() for line in raw.splitlines()]
        merged = "\n".join(line for line in lines if line)
        return re.sub(r"\n{3,}", "\n\n", merged).strip()


def _check_public_url(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("只支持 http/https 链接")
    host = (parsed.hostname or "").strip().lower()
    if not host or host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} or host.endswith(".local"):
        raise ValueError("不支持内网或本地地址")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if ip is not None and (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved):
        raise ValueError("不支持内网或本地地址")
    return url.strip()


def extract_web_text(html: str) -> tuple[str, str]:
    parser = _PageTextParser()
    parser.feed(html)
    return parser.title, parser.text


async def ingest_url(
    db: AsyncSession,
    *,
    user_id: int,
    url: str,
    category: str = "网页资料",
) -> Document:
    target = _check_public_url(url)
    try:
        async with httpx.AsyncClient(
            timeout=20.0,
            follow_redirects=True,
            headers={"User-Agent": "Mozilla/5.0 (compatible; DocCite/1.0)"},
        ) as client:
            response = await client.get(target)
    except httpx.HTTPError as exc:
        raise ValueError(f"网页抓取失败：{str(exc)[:120]}") from exc
    if response.status_code >= 400:
        raise ValueError(f"网页抓取失败：HTTP {response.status_code}")
    content_type = (response.headers.get("content-type") or "").lower()
    if content_type and not any(key in content_type for key in ("html", "text/plain", "xml", "text")):
        raise ValueError("只支持抓取网页（HTML）或纯文本内容")
    raw_bytes = response.content[:MAX_WEB_BYTES]
    encoding = response.encoding or "utf-8"
    try:
        body = raw_bytes.decode(encoding, errors="ignore")
    except LookupError:
        body = raw_bytes.decode("utf-8", errors="ignore")
    if "html" in content_type or "<html" in body[:500].lower() or "<body" in body[:2000].lower():
        title, text = extract_web_text(body)
    else:
        title, text = "", body.strip()
    if not text:
        raise ValueError("没能从网页里解析出文本内容")
    host = (urlparse(target).hostname or "web").replace(".", "_")
    safe_title = re.sub(r'[\\/:*?"<>|\r\n]+', " ", title).strip()[:60]
    filename = f"{safe_title or host}.md"
    markdown = f"# {title or filename}\n\n来源：{target}\n\n{text[:MAX_WEB_CHARS]}"
    return await ingest_document(
        db,
        user_id=user_id,
        filename=filename,
        content_type="text/markdown",
        raw=markdown.encode("utf-8"),
        scope="personal",
        category=category or "网页资料",
    )


async def ingest_document(
    db: AsyncSession,
    *,
    user_id: int,
    filename: str,
    content_type: str,
    raw: bytes,
    scope: str = "personal",
    category: str = "未分类",
) -> Document:
    text = extract_text(filename, raw)
    if not text:
        raise ValueError("没能从文件里解析出文本")
    document = Document(
        user_id=user_id,
        filename=filename,
        content_type=content_type or "text/plain",
        status="ready",
        scope=scope,
        category=category or "未分类",
        content=text,
        char_count=len(text),
    )
    db.add(document)
    await db.flush()
    for row in build_chunk_rows(document.id, user_id, text):
        db.add(Chunk(**row))
    db.add(
        DocumentVersion(
            document_id=document.id,
            version=1,
            filename=filename,
            content_type=document.content_type,
            content=text,
            char_count=len(text),
            note="初始版本",
            created_by=user_id,
        )
    )
    await db.commit()
    await db.refresh(document)
    return document


async def reindex_document(db: AsyncSession, document: Document) -> Document:
    text = document.content or "\n\n".join(chunk.content for chunk in document.chunks)
    for chunk in list(document.chunks):
        await db.delete(chunk)
    await db.flush()
    document.content = text
    document.char_count = len(text)
    document.status = "ready"
    for row in build_chunk_rows(document.id, document.user_id, text):
        db.add(Chunk(**row))
    await db.commit()
    await db.refresh(document)
    return document


async def apply_new_version(
    db: AsyncSession, document: Document, text: str, *, note: str, editor_id: int
) -> Document:
    """把新内容写成文档的最新版本：保留快照、重建切片索引。"""
    text = (text or "").strip()
    if not text:
        raise ValueError("新内容不能为空")
    new_version = int(document.version or 1) + 1
    for chunk in list(document.chunks):
        await db.delete(chunk)
    await db.flush()
    db.add(
        DocumentVersion(
            document_id=document.id,
            version=new_version,
            filename=document.filename,
            content_type=document.content_type,
            content=text,
            char_count=len(text),
            note=(note or "").strip()[:200],
            created_by=editor_id,
        )
    )
    document.version = new_version
    document.content = text
    document.char_count = len(text)
    document.status = "ready"
    document.updated_at = datetime.now(timezone.utc)
    for row in build_chunk_rows(document.id, document.user_id, text):
        db.add(Chunk(**row))
    await db.commit()
    await db.refresh(document)
    return document
