"""文档解析与结构化切片：保留标题路径、PDF 页码与来源 URL。"""

from __future__ import annotations

from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
import re

from pypdf import PdfReader

from app.services.embeddings import embed_text, embed_texts_async, LOCAL_PROFILE

ALLOWED_SUFFIXES = {".md", ".markdown", ".txt", ".pdf"}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PDF_PAGES = 200
HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")
SOURCE_RE = re.compile(r"^来源[：:]\s*(https?://\S+)")
CN_HEADING_RE = re.compile(r"^(第[一二三四五六七八九十百0-9]+[章节部分]|[一二三四五六七八九十]+、|\d+[.、]\s*\S{2,30})\s*$")


class UploadTooLargeError(Exception):
    """上传文件超过体积上限。"""


@dataclass
class Segment:
    text: str
    heading_path: str = ""
    page_no: int | None = None
    source_url: str = ""


async def read_upload_limit(file, max_bytes: int = MAX_UPLOAD_BYTES) -> bytes:
    """流式分块读取上传文件，超过上限立即中止，避免一次性读入超大内容。"""
    chunks: list[bytes] = []
    size = 0
    while True:
        piece = await file.read(256 * 1024)
        if not piece:
            break
        size += len(piece)
        if size > max_bytes:
            raise UploadTooLargeError(f"文件超过 {max_bytes // (1024 * 1024)}MB 上限")
        chunks.append(piece)
    return b"".join(chunks)


def extract_text(filename: str, data: bytes) -> str:
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise ValueError("只支持 Markdown、TXT 和 PDF")
    if len(data) > MAX_UPLOAD_BYTES:
        raise UploadTooLargeError(f"文件超过 {MAX_UPLOAD_BYTES // (1024 * 1024)}MB 上限")
    if suffix == ".pdf":
        try:
            reader = PdfReader(BytesIO(data))
        except Exception as exc:  # noqa: BLE001 - 损坏的 PDF 转成用户可读提示
            raise ValueError("PDF 文件无法解析，请检查文件是否损坏") from exc
        if reader.is_encrypted:
            raise ValueError("不支持加密 PDF，请先解除密码保护")
        if len(reader.pages) > MAX_PDF_PAGES:
            raise ValueError(f"PDF 页数超过 {MAX_PDF_PAGES} 页上限，请拆分后再上传")
        try:
            pages = [(page.extract_text() or "") for page in reader.pages]
        except Exception as exc:  # noqa: BLE001
            raise ValueError("PDF 内容提取失败，请检查文件是否损坏") from exc
        return "\n\n".join(pages).strip()
    return data.decode("utf-8", errors="ignore").strip()


def _text_segments(text: str, source_url: str = "") -> list[Segment]:
    """按 Markdown 标题层级与空行切分，记录每段所属标题路径。"""
    cleaned = "\n".join(line.rstrip() for line in text.splitlines()).strip()
    if not cleaned:
        return []
    heading_stack: list[tuple[int, str]] = []
    source = source_url
    paragraphs: list[list[str]] = []
    paths: list[str] = []
    current: list[str] = []
    current_path = ""
    is_markdown = any(HEADING_RE.match(line) for line in cleaned.splitlines())

    for line in cleaned.splitlines():
        match = HEADING_RE.match(line)
        if match and is_markdown:
            level = len(match.group(1))
            title = match.group(2).strip()
            previous_path = current_path
            heading_stack = [(lv, t) for lv, t in heading_stack if lv < level]
            heading_stack.append((level, title))
            current_path = " / ".join(t for _, t in heading_stack)
            if current:
                paragraphs.append(current)
                paths.append(previous_path)
                current = []
            continue
        src_match = SOURCE_RE.match(line.strip())
        if src_match and not source:
            source = src_match.group(1)
            continue
        if not line.strip():
            if current:
                paragraphs.append(current)
                paths.append(current_path)
                current = []
            continue
        if CN_HEADING_RE.match(line.strip()) and current:
            paragraphs.append(current)
            paths.append(current_path)
            current = []
            current_path = line.strip()
        current.append(line)
    if current:
        paragraphs.append(current)
        paths.append(current_path)

    return [Segment(text="\n".join(lines).strip(), heading_path=path, source_url=source) for lines, path in zip(paragraphs, paths) if "\n".join(lines).strip()]


def extract_segments(filename: str, data: bytes, source_url: str = "") -> list[Segment]:
    """解析文件并返回带结构元数据的段落。PDF 逐页记录页码。"""
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise ValueError("只支持 Markdown、TXT 和 PDF")
    if len(data) > MAX_UPLOAD_BYTES:
        raise UploadTooLargeError(f"文件超过 {MAX_UPLOAD_BYTES // (1024 * 1024)}MB 上限")
    if suffix != ".pdf":
        return _text_segments(data.decode("utf-8", errors="ignore").strip(), source_url)
    try:
        reader = PdfReader(BytesIO(data))
    except Exception as exc:  # noqa: BLE001
        raise ValueError("PDF 文件无法解析，请检查文件是否损坏") from exc
    if reader.is_encrypted:
        raise ValueError("不支持加密 PDF，请先解除密码保护")
    if len(reader.pages) > MAX_PDF_PAGES:
        raise ValueError(f"PDF 页数超过 {MAX_PDF_PAGES} 页上限，请拆分后再上传")
    segments: list[Segment] = []
    try:
        for page_no, page in enumerate(reader.pages, start=1):
            page_text = (page.extract_text() or "").strip()
            if not page_text:
                continue
            for seg in _text_segments(page_text, source_url):
                seg.page_no = page_no
                segments.append(seg)
    except Exception as exc:  # noqa: BLE001
        raise ValueError("PDF 内容提取失败，请检查文件是否损坏") from exc
    return segments


def _split_paragraph(para: str, size: int, overlap: int) -> list[str]:
    if len(para) <= size:
        return [para]
    pieces = []
    start = 0
    while start < len(para):
        end = min(start + size, len(para))
        pieces.append(para[start:end])
        if end == len(para):
            break
        start = max(end - overlap, start + 1)
    return pieces


def chunk_segments(segments: list[Segment], size: int = 420, overlap: int = 60) -> list[Segment]:
    """把结构化段落切成不超过 size 的检索块，保留全部元数据。"""
    chunks: list[Segment] = []
    buf = ""
    meta: Segment | None = None

    for seg in segments:
        para = seg.text.strip()
        if not para:
            continue
        if meta and (meta.heading_path != seg.heading_path or meta.page_no != seg.page_no or meta.source_url != seg.source_url):
            if buf:
                chunks.append(Segment(buf, meta.heading_path, meta.page_no, meta.source_url))
                buf = ""
        meta = seg
        candidate = f"{buf}\n\n{para}".strip() if buf else para
        if len(candidate) <= size:
            buf = candidate
            continue
        if buf:
            chunks.append(Segment(buf, meta.heading_path, meta.page_no, meta.source_url))
            buf = ""
        for piece in _split_paragraph(para, size, overlap):
            chunks.append(Segment(piece, meta.heading_path, meta.page_no, meta.source_url))
    if buf and meta:
        chunks.append(Segment(buf, meta.heading_path, meta.page_no, meta.source_url))
    return chunks


def chunk_text(text: str, size: int = 420, overlap: int = 60) -> list[str]:
    return [seg.text for seg in chunk_segments(_text_segments(text), size, overlap)]


def _row_from_segments(document_id: int, user_id: int, chunks: list[Segment], vectors: list[list[float]], profile: str) -> list[dict]:
    return [
        {
            "document_id": document_id,
            "user_id": user_id,
            "chunk_index": index,
            "content": seg.text,
            "embedding": vectors[index],
            "embedding_profile": profile,
            "heading_path": seg.heading_path[:300],
            "page_no": seg.page_no,
            "source_url": seg.source_url[:500],
        }
        for index, seg in enumerate(chunks)
    ]


def build_chunk_rows(
    document_id: int, user_id: int, text: str, *, filename: str = "", source_url: str = ""
) -> list[dict]:
    """同步构造切片（使用本地向量），保留给测试与无事件循环场景。"""
    if filename.lower().endswith(".pdf"):
        segments = _text_segments(text, source_url)
    elif filename:
        segments = extract_segments(filename, text.encode("utf-8"), source_url)
    else:
        segments = _text_segments(text, source_url)
    chunks = chunk_segments(segments)
    vectors = [embed_text(seg.text) for seg in chunks]
    return _row_from_segments(document_id, user_id, chunks, vectors, LOCAL_PROFILE)


async def build_chunk_rows_async(
    document_id: int, user_id: int, text: str, *, filename: str = "", source_url: str = ""
) -> list[dict]:
    """请求路径使用：支持真实 Embedding 服务并写入结构化元数据。"""
    if filename.lower().endswith(".pdf"):
        segments = _text_segments(text, source_url)
    elif filename:
        segments = extract_segments(filename, text.encode("utf-8"), source_url)
    else:
        segments = _text_segments(text, source_url)
    chunks = chunk_segments(segments)
    vectors, profile = await embed_texts_async([seg.text for seg in chunks])
    return _row_from_segments(document_id, user_id, chunks, vectors, profile)


async def build_rows_from_segments_async(
    document_id: int, user_id: int, segments: list[Segment]
) -> list[dict]:
    """从已解析的结构化段落生成切片行，避免重复解析原始文件。"""
    chunks = chunk_segments(segments)
    vectors, profile = await embed_texts_async([seg.text for seg in chunks])
    return _row_from_segments(document_id, user_id, chunks, vectors, profile)


def build_rows_from_segments(document_id: int, user_id: int, segments: list[Segment]) -> list[dict]:
    chunks = chunk_segments(segments)
    vectors = [embed_text(seg.text) for seg in chunks]
    return _row_from_segments(document_id, user_id, chunks, vectors, LOCAL_PROFILE)
