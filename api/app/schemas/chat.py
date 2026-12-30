"""chat 相关请求/响应模型。"""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class ConversationCreate(BaseModel):
    title: str = "新对话"

class ConversationBranch(BaseModel):
    message_id: int | None = None
    title: str | None = None

class ConversationUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=200)

class ConversationOut(BaseModel):
    id: int
    title: str
    created_at: datetime

    model_config = {"from_attributes": True}

class MessageOut(BaseModel):
    id: int
    role: str
    content: str
    prompt_tokens: int
    completion_tokens: int
    cost: float
    created_at: datetime
    latency_ms: int = 0

    model_config = {"from_attributes": True}

class ChatRequest(BaseModel):
    conversation_id: int | None = None
    content: str = Field(min_length=1, max_length=8000)
    retry: bool = False
    mode: Literal["general", "knowledge"] = "general"
    model: str | None = None
    document_id: int | None = None
    image_url: str = ""
    recognition_context: str = ""

class ExtractRequest(BaseModel):
    text: str = Field(min_length=1, max_length=8000)

class ExtractResult(BaseModel):
    title: str
    summary: str
    tags: list[str]
    action_items: list[str]

class RagAskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    document_id: int | None = None
    model: str | None = None
    retrieval_mode: Literal["hybrid", "semantic", "keyword"] = "hybrid"

class Citation(BaseModel):
    chunk_id: int
    document_id: int
    filename: str
    chunk_index: int
    heading_path: str = ""
    page_no: int | None = None
    source_url: str = ""
    label: str = ""
    quote: str
    score: float

class RagAskResponse(BaseModel):
    answer: str
    refused: bool
    citations: list[Citation]
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0

class BadCaseCreate(BaseModel):
    kind: Literal["chunk", "retrieve", "generate"]
    question: str
    note: str = ""

class BadCaseOut(BaseModel):
    id: int
    kind: str
    question: str
    note: str
    created_at: datetime

    model_config = {"from_attributes": True}

class FeedbackCreate(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    answer: str = Field(min_length=1, max_length=8000)
    rating: Literal["up", "down"]
    note: str = ""

class FeedbackOut(BaseModel):
    id: int
    user_id: int
    question: str
    answer: str
    rating: str
    note: str
    created_at: datetime

    model_config = {"from_attributes": True}
