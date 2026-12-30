"""手机号验证码：阿里云号码认证服务（dypnsapi）SendSmsVerifyCode / CheckSmsVerifyCode。

接口与毕设「智能视觉助手」项目一致：号码认证短信认证，验证码由阿里云生成与校验，
默认模板参数需包含 ``##code##``。本地开发/测试可通过 ``SMS_STUB_ENABLED=true``
进入桩模式（固定验证码 ``SMS_STUB_CODE``，默认 123456），不会真实发送短信。

阿里云 RPC 风格签名：
  StringToSign = POST & percentEncode("/") & percentEncode(canonicalizedQuery)
  Signature    = Base64(HMAC-SHA1(AccessKeySecret + "&", StringToSign))
"""

from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import logging
import secrets
from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import SmsCode
from app.services.http_client import get_http_client

logger = logging.getLogger("doccite.sms")

SCENES = {"register": "注册", "login": "登录", "change_password": "修改密码"}
SCENE_LABELS = SCENES
API_VERSION = "2017-05-25"
MAX_VERIFY_ATTEMPTS = 5


class SmsError(Exception):
    """可直接展示给用户的短信错误。"""


def _settings():
    return get_settings()


def sms_provider() -> str:
    """返回当前短信通道：stub（本地桩） / pnvs（阿里云号码认证） / 未配置。"""
    settings = _settings()
    if settings.sms_stub_enabled:
        return "stub"
    if (
        settings.sms_access_key_id
        and settings.sms_access_key_secret
        and settings.sms_sign_name
        and settings.sms_template_code
    ):
        return "pnvs"
    return ""


def is_configured() -> bool:
    return bool(sms_provider())


def _pe(value: object) -> str:
    return quote(str(value), safe="~")


def sign_rpc_params(params: dict[str, str], access_key_secret: str, method: str = "POST") -> str:
    """按阿里云 RPC 签名规则计算 Signature（独立函数便于单测）。"""
    canonical = "&".join(f"{_pe(k)}={_pe(v)}" for k, v in sorted(params.items()))
    string_to_sign = f"{method}&{_pe('/')}&{_pe(canonical)}"
    digest = hmac.new(
        (access_key_secret + "&").encode("utf-8"),
        string_to_sign.encode("utf-8"),
        hashlib.sha1,
    ).digest()
    return base64.b64encode(digest).decode("ascii")


def _humanize_error(code: str, message: str) -> str:
    text = (message or "").lower()
    code_text = (code or "").upper()
    if "FREQUENCY" in code_text or "frequency" in text or "freq" in text:
        return "发送过于频繁，同一手机号需间隔约 1 分钟才能再次获取验证码，请稍后再试"
    if "LIMIT" in code_text or "limit" in text or "day" in text:
        return "触发短信发送频率限制或当日额度已用完，请稍后再试或联系管理员"
    if "INVALID_PHONE" in code_text or "phone" in text and "invalid" in text:
        return "手机号格式不正确"
    if "TEMPLATE" in code_text:
        return f"短信模板配置有误：{message or code}"
    if "SIGN" in code_text:
        return f"短信签名配置有误：{message or code}"
    return f"短信发送失败：{message or code or '未知错误'}"


async def _rpc_call(action: str, biz_params: dict[str, str]) -> dict:
    settings = _settings()
    if sms_provider() != "pnvs":
        raise SmsError("短信服务未配置，请联系管理员配置阿里云号码认证参数")
    now = datetime.now(timezone.utc)
    params: dict[str, str] = {
        "Action": action,
        "Version": API_VERSION,
        "Format": "JSON",
        "RegionId": "cn-hangzhou",
        "AccessKeyId": settings.sms_access_key_id.strip(),
        "SignatureMethod": "HMAC-SHA1",
        "SignatureVersion": "1.0",
        "SignatureNonce": secrets.token_hex(16),
        "Timestamp": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    params.update({key: str(value) for key, value in biz_params.items() if value not in (None, "")})
    params["Signature"] = sign_rpc_params(params, settings.sms_access_key_secret.strip())

    client = get_http_client()
    try:
        response = await client.post(
            settings.sms_endpoint,
            data=params,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            timeout=15.0,
        )
    except Exception as exc:  # noqa: BLE001 - 网络异常统一转成可读错误
        logger.warning("阿里云短信请求异常 action=%s: %s", action, exc)
        raise SmsError("短信服务暂时不可用，请稍后重试") from exc
    try:
        data = response.json()
    except Exception as exc:  # noqa: BLE001
        logger.warning("阿里云短信响应非 JSON action=%s status=%s", action, response.status_code)
        raise SmsError(f"短信服务返回异常（HTTP {response.status_code}）") from exc
    logger.info("阿里云短信响应 action=%s status=%s code=%s", action, response.status_code, data.get("Code"))
    return data


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _hash_code(phone: str, scene: str, code: str) -> str:
    return hashlib.sha256(f"{phone}:{scene}:{code}".encode("utf-8")).hexdigest()


async def _latest_code(db: AsyncSession, phone: str, scene: str) -> SmsCode | None:
    result = await db.execute(
        select(SmsCode).where(SmsCode.phone == phone, SmsCode.scene == scene).order_by(SmsCode.id.desc()).limit(1)
    )
    return result.scalar_one_or_none()


async def recent_send_seconds(db: AsyncSession, phone: str) -> int:
    """返回距离上次发送还需等待的秒数，0 表示可以发送。"""
    result = await db.execute(select(SmsCode).where(SmsCode.phone == phone).order_by(SmsCode.id.desc()).limit(1))
    row = result.scalar_one_or_none()
    if row is None:
        return 0
    interval = max(10, int(_settings().sms_interval_seconds))
    elapsed = (_utcnow() - _as_utc(row.created_at)).total_seconds()
    return max(0, int(interval - elapsed) + 1)


async def issue_sms_code(db: AsyncSession, phone: str, scene: str, client_ip: str = "") -> dict:
    """发送验证码并写入发送记录；桩模式返回 dev_code 便于本地调试。"""
    settings = _settings()
    provider = sms_provider()
    if not settings.sms_enabled:
        raise SmsError("管理员已关闭短信验证码功能")
    if not provider:
        raise SmsError("短信服务未配置：请在服务端 .env 中填写 SMS_ACCESS_KEY_ID / SMS_ACCESS_KEY_SECRET / SMS_SIGN_NAME / SMS_TEMPLATE_CODE")

    valid_seconds = max(60, int(settings.sms_valid_seconds))
    dev_code: str | None = None
    code_hash = ""
    if provider == "stub":
        dev_code = settings.sms_stub_code.strip() or "123456"
        code_hash = _hash_code(phone, scene, dev_code)
        logger.warning("短信桩模式：未真实发送，手机号 %s 场景 %s 的验证码为 %s", phone, scene, dev_code)
    else:
        data = await _rpc_call(
            "SendSmsVerifyCode",
            {
                "PhoneNumber": phone,
                "SignName": settings.sms_sign_name.strip(),
                "TemplateCode": settings.sms_template_code.strip(),
                "TemplateParam": settings.sms_template_param.strip() or '{"code":"##code##","min":"5"}',
                "CodeLength": str(settings.sms_code_length),
                "ValidTime": str(valid_seconds),
                "CodeType": "1",
                "DuplicatePolicy": str(settings.sms_duplicate_policy),
                "Interval": str(settings.sms_interval_seconds),
                "ReturnVerifyCode": "false",
                "CountryCode": settings.sms_country_code.strip(),
                "SchemeName": settings.sms_scheme_name.strip(),
            },
        )
        if not data.get("Success") or str(data.get("Code") or "").upper() != "OK":
            raise SmsError(_humanize_error(str(data.get("Code") or ""), str(data.get("Message") or "")))

    now = _utcnow()
    db.add(
        SmsCode(
            phone=phone,
            scene=scene,
            code_hash=code_hash,
            used=False,
            attempts=0,
            client_ip=client_ip,
            expires_at=now + timedelta(seconds=valid_seconds),
            created_at=now,
        )
    )
    await db.commit()
    return {
        "ok": True,
        "scene": scene,
        "stub": provider == "stub",
        "dev_code": dev_code,
        "interval_seconds": int(settings.sms_interval_seconds),
        "expires_in": valid_seconds,
    }


async def verify_sms_code(db: AsyncSession, phone: str, scene: str, code: str) -> tuple[bool, str]:
    """校验并消费验证码。返回 (是否通过, 错误说明)。"""
    settings = _settings()
    provider = sms_provider()
    if not provider:
        return False, "短信服务未配置，请联系管理员"
    code = (code or "").strip()
    if not code:
        return False, "请输入短信验证码"
    row = await _latest_code(db, phone, scene)
    now = _utcnow()
    if row is None or row.used or _as_utc(row.expires_at) < now:
        return False, "验证码已失效，请重新获取"
    if row.attempts >= MAX_VERIFY_ATTEMPTS:
        return False, "验证码错误次数过多，请重新获取"
    if row.code_hash and _hash_code(phone, scene, code) == row.code_hash:
        row.used = True
        await db.commit()
        return True, ""
    if provider == "stub":
        row.attempts += 1
        await db.commit()
        return False, "验证码不正确，请检查后重试"
    # 阿里云号码认证：由云端校验并核销
    try:
        data = await _rpc_call(
            "CheckSmsVerifyCode",
            {
                "PhoneNumber": phone,
                "VerifyCode": code,
                "CaseAuthPolicy": "1",
                "CountryCode": settings.sms_country_code.strip(),
                "SchemeName": settings.sms_scheme_name.strip(),
            },
        )
    except SmsError as exc:
        return False, str(exc)
    model = data.get("Model") or {}
    passed = bool(data.get("Success")) and str(model.get("VerifyResult") or "").upper() == "PASS"
    if passed:
        row.used = True
        await db.commit()
        return True, ""
    row.attempts += 1
    await db.commit()
    return False, "验证码不正确或已过期，请检查后重试"
