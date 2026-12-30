"""agent 相关请求/响应模型。"""

from datetime import datetime, timedelta, timezone
from typing import Any

from pydantic import BaseModel, EmailStr, Field, field_validator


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
