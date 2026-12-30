"""vision 相关请求/响应模型。"""

from pydantic import BaseModel, Field


class VisionDetectRequest(BaseModel):
    image_url: str = Field(min_length=1, max_length=1000)
    detect_type: str = "ADVANCED_GENERAL"

class VisionChatRequest(BaseModel):
    chat_id: int | None = None
    question: str = Field(min_length=1, max_length=4000)
    image_url: str = ""
    recognition_context: str = ""
