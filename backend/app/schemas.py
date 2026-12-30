from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field, field_validator


class TokenOut(BaseModel):
    access_token: str
    refresh_token: str = ""
    token_type: str = "bearer"


class RefreshIn(BaseModel):
    refresh_token: str = Field(min_length=10)


class LogoutIn(BaseModel):
    refresh_token: str = ""


class ChangePasswordIn(BaseModel):
    old_password: str = ""
    new_password: str = Field(min_length=6, max_length=72)
    # 已绑定手机号的账号必须提供短信验证码；未绑定手机号的历史账号仍用原密码校验
    sms_code: str = ""


class LoginIn(BaseModel):
    """密码登录：identifier 可为邮箱、手机号或用户名；email 字段保留兼容旧客户端。"""

    identifier: str = ""
    email: str = ""
    password: str = Field(min_length=1, max_length=72)


PHONE_PATTERN = r"^1[3-9]\d{9}$"
USERNAME_PATTERN = r"^[\w\u4e00-\u9fa5.-]{2,30}$"


class SmsSendIn(BaseModel):
    phone: str = Field(pattern=PHONE_PATTERN)
    scene: Literal["register", "login", "change_password"] = "login"


class PhoneRegisterIn(BaseModel):
    phone: str = Field(pattern=PHONE_PATTERN)
    code: str = Field(min_length=4, max_length=8)
    username: str = Field(pattern=USERNAME_PATTERN)
    password: str = Field(min_length=6, max_length=72)


class PhoneLoginIn(BaseModel):
    phone: str = Field(pattern=PHONE_PATTERN)
    code: str = Field(min_length=4, max_length=8)


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6, max_length=72)


class UserOut(BaseModel):
    id: int
    email: str | None = None
    username: str | None = None
    phone: str | None = None
    role: str = "user"
    status: str = "active"
    permissions: list[str] = []

    model_config = {"from_attributes": True}


class UserAdminUpdate(BaseModel):
    role: str | None = None
    status: Literal["active", "disabled"] | None = None


class RoleIn(BaseModel):
    code: str = Field(min_length=2, max_length=40)
    name: str = Field(min_length=1, max_length=80)
    description: str = ""
    permissions: list[str] = []


class RoleOut(BaseModel):
    id: int
    code: str
    name: str
    description: str
    builtin: bool
    permissions: list[str] = []


class PermissionOut(BaseModel):
    id: int
    code: str
    name: str
    group_name: str

    model_config = {"from_attributes": True}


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


class AgentStartRequest(BaseModel):
    goal: str = Field(min_length=1, max_length=4000)
    parent_id: int | None = None


class AgentApprovalRequest(BaseModel):
    approved: bool
    second_confirm: str = ""


class ContactOut(BaseModel):
    id: int
    email: EmailStr


class AgentStepOut(BaseModel):
    id: int
    step_index: int
    kind: str
    payload: dict[str, Any]
    created_at: datetime

    model_config = {"from_attributes": True}


class AgentRunOut(BaseModel):
    id: int
    goal: str
    status: str
    result: str
    parent_id: int | None = None
    created_at: datetime
    steps: list[AgentStepOut] = []

    model_config = {"from_attributes": True}


class TaskTemplateIn(BaseModel):
    title: str = ""
    goal: str = Field(min_length=1, max_length=4000)


class TaskTemplateOut(BaseModel):
    id: int
    title: str
    goal: str
    created_at: datetime

    model_config = {"from_attributes": True}


class MemoryIn(BaseModel):
    content: str = Field(min_length=1, max_length=500)


class MemoryOut(BaseModel):
    id: int
    content: str
    created_at: datetime

    model_config = {"from_attributes": True}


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


class EvalCaseOut(BaseModel):
    id: int
    type: str
    question: str
    expect_any: list[str] = []
    source: str = ""
    created_at: datetime

    model_config = {"from_attributes": True}


class TodoOut(BaseModel):
    id: int
    title: str
    status: str
    assignee_id: int | None = None
    assignee_email: str = ""
    due_at: datetime | None = None
    due_notified: bool = False
    created_at: datetime

    model_config = {"from_attributes": True}

    @field_validator("due_at", mode="after")
    @classmethod
    def _as_beijing_due(cls, value: datetime | None) -> datetime | None:
        if value is None or value.tzinfo is not None:
            return value
        return value.replace(tzinfo=timezone(timedelta(hours=8)))


class UsageSummary(BaseModel):
    requests: int
    prompt_tokens: int
    completion_tokens: int
    cost: float
    avg_latency_ms: float


class EvalRunOut(BaseModel):
    id: int
    score: float
    total: int
    passed: int
    details: dict[str, Any]
    created_at: datetime

    model_config = {"from_attributes": True}


class SettingsUpdate(BaseModel):
    llm_api_key: str = ""
    clear_api_key: bool = False
    llm_base_url: str = ""
    llm_model: str = ""
    llm_models: list[str] = []
    llm_model_catalog: list[dict] = []
    llm_timeout_seconds: float | None = None
    llm_input_price_per_million: float | None = None
    llm_cached_input_price_per_million: float | None = None
    llm_output_price_per_million: float | None = None
    llm_cheap_model: str = ""
    llm_cheap_input_price_per_million: float | None = None
    llm_cheap_output_price_per_million: float | None = None
    llm_economy_tasks: list[str] = []
    rag_top_k: int | None = None
    rag_min_score: float | None = None
    rag_hybrid_alpha: float | None = None
    agent_max_steps: int | None = None
    system_prompt: str = ""
    site_name: str = ""
    allow_registration: bool | None = None
    vision_engine: str = ""
    vision_model: str = ""
    baidu_vision_api_key: str = ""
    baidu_vision_secret_key: str = ""
    oss_access_key_id: str = ""
    oss_access_key_secret: str = ""
    oss_bucket: str = ""
    oss_endpoint: str = ""
    oss_prefix: str = ""
    oss_custom_domain: str = ""
    smtp_host: str = ""
    smtp_port: int | None = None
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_security: str = ""
    webhook_url: str = ""
    embedding_provider: str = ""
    embedding_model: str = ""
    embedding_base_url: str = ""
    monthly_budget_yuan: float | None = None
    llm_retry_max: int | None = None
    clear_vision_keys: bool = False
    clear_storage_keys: bool = False


class EmailTestRequest(BaseModel):
    to: str = ""


class WebhookTestRequest(BaseModel):
    text: str = ""


class AutomationOut(BaseModel):
    id: int
    title: str
    task: str = ""
    frequency: str = "weekly"
    time_of_day: str = "09:00"
    weekday: int | None = None
    day_of_month: int | None = None
    weekdays: str = ""
    month_of_year: int | None = None
    holiday_policy: str = "ignore"
    schedule_text: str = ""
    recipients: str = ""
    enabled: bool = True
    next_run_at: datetime | None = None
    last_run_at: datetime | None = None
    last_status: str = ""
    last_result: str = ""

    model_config = {"from_attributes": True}

    @field_validator("next_run_at", "last_run_at", mode="after")
    @classmethod
    def _as_beijing_run(cls, value: datetime | None) -> datetime | None:
        if value is None or value.tzinfo is not None:
            return value
        return value.replace(tzinfo=timezone(timedelta(hours=8)))


class UrlIngestRequest(BaseModel):
    url: str = Field(min_length=4, max_length=2000)
    category: str = Field(default="网页资料", max_length=80)


class ReminderOut(BaseModel):
    id: int
    title: str
    content: str = ""
    to_email: str = ""
    remind_at: datetime
    status: str = "pending"
    channel: str = "email"
    error: str = ""
    sent_at: datetime | None = None

    model_config = {"from_attributes": True}

    @field_validator("remind_at", "sent_at", mode="after")
    @classmethod
    def _as_beijing_time(cls, value: datetime | None) -> datetime | None:
        # 数据库用无时区的北京时间，接口输出带 +08:00 方便前端按本地时间展示
        if value is None or value.tzinfo is not None:
            return value
        return value.replace(tzinfo=timezone(timedelta(hours=8)))


class VisionConfigUpdate(BaseModel):
    """视觉识别服务配置：引擎、视觉模型与百度视觉密钥。"""
    vision_engine: str = ""
    vision_model: str = ""
    baidu_vision_api_key: str = ""
    baidu_vision_secret_key: str = ""
    clear_vision_keys: bool = False


class StorageConfigUpdate(BaseModel):
    """图片存储配置：OSS 凭证、桶与访问域名。"""
    oss_access_key_id: str = ""
    oss_access_key_secret: str = ""
    oss_bucket: str = ""
    oss_endpoint: str = ""
    oss_prefix: str = ""
    oss_custom_domain: str = ""
    clear_storage_keys: bool = False


class AnnouncementIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=4000)
    published: bool = True


class AnnouncementOut(BaseModel):
    id: int
    title: str
    content: str
    published: bool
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


class VisionDetectRequest(BaseModel):
    image_url: str = Field(min_length=1, max_length=1000)
    detect_type: str = "ADVANCED_GENERAL"


class VisionChatRequest(BaseModel):
    chat_id: int | None = None
    question: str = Field(min_length=1, max_length=4000)
    image_url: str = ""
    recognition_context: str = ""
