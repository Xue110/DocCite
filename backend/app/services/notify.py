from __future__ import annotations

import asyncio
import re
import smtplib
import ssl
from email.message import EmailMessage

import httpx

from app.services.runtime import get_runtime
from app.services.ssrf import SSRFError, validate_public_url

EMAIL_RE = re.compile(r"^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$")
MAX_SUBJECT = 200
MAX_BODY = 50000


class NotifyError(Exception):
    """对外发送（目前是邮件）失败的通用异常。"""


def is_valid_email(value: str | None) -> bool:
    return bool(EMAIL_RE.match((value or "").strip()))


def email_configured() -> bool:
    runtime = get_runtime()
    has_sender = bool(runtime.smtp_from.strip() or runtime.smtp_username.strip())
    return bool(runtime.smtp_host.strip() and has_sender)


def _deliver(message: EmailMessage, runtime) -> None:
    host = runtime.smtp_host.strip()
    port = int(runtime.smtp_port)
    security = (runtime.smtp_security or "ssl").lower()
    timeout = 15
    context = ssl.create_default_context()
    if security == "ssl":
        client = smtplib.SMTP_SSL(host, port, timeout=timeout, context=context)
    else:
        client = smtplib.SMTP(host, port, timeout=timeout)
    try:
        client.ehlo()
        if security == "starttls":
            client.starttls(context=context)
            client.ehlo()
        if runtime.smtp_username.strip():
            client.login(runtime.smtp_username.strip(), runtime.smtp_password)
        client.send_message(message)
    finally:
        try:
            client.quit()
        except Exception:  # noqa: BLE001 - 关闭连接失败不影响发送结果
            pass


async def send_email(to: str, subject: str, body: str) -> dict:
    runtime = get_runtime()
    if not email_configured():
        raise NotifyError("邮件服务尚未配置，请联系管理员在后台填写 SMTP 配置")
    recipient = (to or "").strip()
    if not is_valid_email(recipient):
        raise NotifyError("收件人邮箱格式不正确")
    clean_subject = " ".join((subject or "").split())
    if not clean_subject:
        raise NotifyError("邮件主题不能为空")
    if len(clean_subject) > MAX_SUBJECT:
        raise NotifyError(f"邮件主题过长，最多 {MAX_SUBJECT} 字")
    content = (body or "").strip()
    if not content:
        raise NotifyError("邮件正文不能为空")
    if len(content) > MAX_BODY:
        raise NotifyError(f"邮件正文过长，最多 {MAX_BODY} 字")

    message = EmailMessage()
    message["Subject"] = clean_subject
    message["From"] = runtime.smtp_from.strip() or runtime.smtp_username.strip()
    message["To"] = recipient
    message.set_content(content, subtype="plain", charset="utf-8")

    try:
        await asyncio.to_thread(_deliver, message, runtime)
    except NotifyError:
        raise
    except Exception as exc:  # noqa: BLE001 - 把底层 SMTP 错误转成友好提示
        raise NotifyError(f"邮件发送失败：{str(exc)[:160]}") from exc
    return {"to": recipient, "subject": clean_subject}


def webhook_configured() -> bool:
    from app.services.runtime import get_runtime

    return bool((get_runtime().webhook_url or "").strip())


async def send_webhook(text: str) -> dict:
    """向企业微信 / 钉钉群机器人发送文本消息（通用 text 格式）。"""
    from app.services.runtime import get_runtime

    url = (get_runtime().webhook_url or "").strip()
    if not url:
        raise NotifyError("群机器人 Webhook 尚未配置，请联系管理员在后台填写")
    try:
        await validate_public_url(url)
    except SSRFError as exc:
        raise NotifyError(f"群机器人 Webhook 地址不安全：{exc}") from exc
    except ValueError as exc:
        raise NotifyError("群机器人 Webhook 地址格式不正确") from exc
    content = (text or "").strip()
    if not content:
        raise NotifyError("推送内容不能为空")
    if len(content) > 1800:
        content = f"{content[:1780]}\n…（内容过长已截断）"
    payload = {"msgtype": "text", "text": {"content": content}}
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=False) as client:
            response = await client.post(url, json=payload)
    except httpx.HTTPError as exc:
        raise NotifyError(f"群机器人推送失败：{str(exc)[:160]}") from exc
    if response.status_code >= 400:
        raise NotifyError(f"群机器人推送失败：HTTP {response.status_code} {response.text[:120]}")
    try:
        data = response.json()
    except Exception:  # noqa: BLE001 - 部分通用 webhook 返回纯文本
        data = {}
    if isinstance(data, dict) and data.get("errcode") not in (None, 0):
        raise NotifyError(f"群机器人推送失败：{data.get('errmsg') or data.get('errcode')}")
    return {"ok": True}
