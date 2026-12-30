"""document 相关请求/响应模型。"""

from datetime import datetime

from pydantic import BaseModel, EmailStr, Field


class DocumentOut(BaseModel):
    id: int
    filename: str
    content_type: str
    status: str
    char_count: int
    created_at: datetime
    scope: str = "personal"
    category: str = "未分类"
    user_id: int | None = None
    owner_email: str | None = None
    version: int = 1
    updated_at: datetime | None = None
    is_owner: bool = False
    shared_with: list[str] = []

    model_config = {"from_attributes": True}

class CategoryItem(BaseModel):
    name: str
    description: str = ""
    icon: str = "folder"
    tone: str = "slate"
    sort_order: int = 100
    count: int = 0
    standard: bool = False

class CategoryResponse(BaseModel):
    categories: list[CategoryItem]
    total_documents: int = 0
    total_categories: int = 0

class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = ""
    icon: str = "folder"
    tone: str = "slate"
    sort_order: int = 100

class CategoryUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    icon: str | None = None
    tone: str | None = None
    sort_order: int | None = None

class CategoryMerge(BaseModel):
    source: str
    target: str

class ChunkOut(BaseModel):
    id: int
    document_id: int
    chunk_index: int
    content: str
    filename: str | None = None
    score: float | None = None

class DocumentShareIn(BaseModel):
    emails: list[EmailStr] = []

class DocumentShareOut(BaseModel):
    user_id: int
    email: str

class DocumentVersionOut(BaseModel):
    id: int
    version: int
    filename: str
    char_count: int
    note: str = ""
    created_at: datetime

    model_config = {"from_attributes": True}

class DocumentVersionContent(BaseModel):
    version: int
    filename: str
    content: str
    note: str = ""


class DocumentContent(BaseModel):
    """文档完整正文（预览完整文档用）。"""

    id: int
    filename: str
    category: str = "未分类"
    content_type: str = "text/plain"
    char_count: int = 0
    version: int = 1
    content: str = ""

class UrlIngestRequest(BaseModel):
    url: str = Field(min_length=4, max_length=2000)
    category: str = Field(default="网页资料", max_length=80)
