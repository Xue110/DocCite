from io import BytesIO
from pathlib import Path

from pypdf import PdfReader

from app.services.embeddings import embed_text

ALLOWED_SUFFIXES = {".md", ".markdown", ".txt", ".pdf"}


def extract_text(filename: str, data: bytes) -> str:
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise ValueError("只支持 Markdown、TXT 和 PDF")
    if suffix == ".pdf":
        reader = PdfReader(BytesIO(data))
        pages = [(page.extract_text() or "") for page in reader.pages]
        return "\n\n".join(pages).strip()
    return data.decode("utf-8", errors="ignore").strip()


def chunk_text(text: str, size: int = 420, overlap: int = 60) -> list[str]:
    cleaned = "\n".join(line.rstrip() for line in text.splitlines()).strip()
    if not cleaned:
        return []

    normalized = cleaned.replace("\n#", "\n\n#")
    paragraphs = [p.strip() for p in normalized.split("\n\n") if p.strip()]
    chunks: list[str] = []
    buf = ""
    for para in paragraphs:
        candidate = f"{buf}\n\n{para}".strip() if buf else para
        if len(candidate) <= size:
            buf = candidate
            continue
        if buf:
            chunks.append(buf)
        if len(para) <= size:
            buf = para
            continue
        start = 0
        while start < len(para):
            end = min(start + size, len(para))
            chunks.append(para[start:end])
            if end == len(para):
                break
            start = max(end - overlap, start + 1)
        buf = ""
    if buf:
        chunks.append(buf)
    return chunks


def build_chunk_rows(document_id: int, user_id: int, text: str) -> list[dict]:
    rows = []
    for index, content in enumerate(chunk_text(text)):
        rows.append(
            {
                "document_id": document_id,
                "user_id": user_id,
                "chunk_index": index,
                "content": content,
                "embedding": embed_text(content),
            }
        )
    return rows
