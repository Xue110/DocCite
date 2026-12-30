"""auth 相关请求/响应模型。"""

from typing import Literal

from pydantic import BaseModel, EmailStr, Field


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

class SsoExchangeIn(BaseModel):
    """用一次性票据换取登录态（前台 ↔ 后台身份切换）。"""

    code: str = Field(min_length=10, max_length=128)


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6, max_length=72)

class UserOut(BaseModel):
    id: int
    email: str | None = None
    username: str | None = None
    phone: str | None = None
    role: str = "user"
    roles: list[str] = []
    status: str = "active"
    permissions: list[str] = []

    model_config = {"from_attributes": True}

class AdminUserCreate(BaseModel):
    """后台新增用户：可同时指定多个角色，默认体验人员。"""

    email: EmailStr
    password: str = Field(min_length=6, max_length=72)
    username: str = ""
    roles: list[str] = []

class UserAdminUpdate(BaseModel):
    """后台修改用户：角色可多选，账号信息（用户名 / 邮箱 / 手机号）与密码均可修改。"""

    role: str | None = None
    roles: list[str] | None = None
    status: Literal["active", "disabled"] | None = None
    username: str | None = None
    email: EmailStr | None = None
    phone: str | None = None
    password: str | None = Field(default=None, min_length=6, max_length=72)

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
