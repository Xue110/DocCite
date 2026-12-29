import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.services import notify
from app.services.reminders import BEIJING_TZ, parse_remind_at, reminder_due_error


def _runtime(**overrides):
    base = {
        "smtp_host": "smtp.example.com",
        "smtp_port": 465,
        "smtp_username": "bot@example.com",
        "smtp_password": "secret",
        "smtp_from": "bot@example.com",
        "smtp_security": "ssl",
    }
    base.update(overrides)
    return SimpleNamespace(**base)


def test_email_validation_and_configured():
    assert notify.is_valid_email("user@example.com")
    assert not notify.is_valid_email("not-an-email")
    assert not notify.is_valid_email("a@b")
    assert notify.email_configured() in (True, False)


def test_send_email_builds_message(monkeypatch):
    captured = {}
    monkeypatch.setattr(notify, "get_runtime", lambda: _runtime())

    def fake_deliver(message, runtime):
        captured["to"] = message["To"]
        captured["from"] = message["From"]
        captured["subject"] = message["Subject"]
        captured["body"] = message.get_content()

    monkeypatch.setattr(notify, "_deliver", fake_deliver)
    result = asyncio.run(notify.send_email("user@example.com", "周报提醒", "请提交本周周报"))
    assert result == {"to": "user@example.com", "subject": "周报提醒"}
    assert captured["to"] == "user@example.com"
    assert captured["from"] == "bot@example.com"
    assert captured["subject"] == "周报提醒"
    assert "请提交本周周报" in captured["body"]


def test_send_email_requires_config_and_valid_fields(monkeypatch):
    monkeypatch.setattr(notify, "get_runtime", lambda: _runtime(smtp_host=""))
    with pytest.raises(notify.NotifyError):
        asyncio.run(notify.send_email("user@example.com", "主题", "正文"))

    monkeypatch.setattr(notify, "get_runtime", lambda: _runtime())
    with pytest.raises(notify.NotifyError):
        asyncio.run(notify.send_email("bad-email", "主题", "正文"))
    with pytest.raises(notify.NotifyError):
        asyncio.run(notify.send_email("user@example.com", "", "正文"))
    with pytest.raises(notify.NotifyError):
        asyncio.run(notify.send_email("user@example.com", "主题", ""))


def test_parse_remind_at_handles_zones_and_rejects_past():
    aware = parse_remind_at("2026-12-30T09:00:00+08:00")
    assert aware is not None and aware.utcoffset().total_seconds() == 8 * 3600
    naive = parse_remind_at("2026-12-30T09:00:00")
    assert naive is not None and naive.tzinfo == BEIJING_TZ
    utc = parse_remind_at("2026-12-30T01:00:00Z")
    assert utc is not None and utc.tzinfo is timezone.utc
    assert parse_remind_at("明天早上") is None
    assert reminder_due_error(None)
    assert reminder_due_error(aware, now=datetime(2027, 1, 1, tzinfo=BEIJING_TZ))
    assert not reminder_due_error(aware, now=datetime(2026, 12, 29, 12, 0, tzinfo=BEIJING_TZ))


def test_agent_registers_notification_tools():
    from app.services.agent import TOOL_REGISTRY

    assert TOOL_REGISTRY["send_email"].risk == "write"
    assert TOOL_REGISTRY["create_reminder"].risk == "write"
    assert TOOL_REGISTRY["list_reminders"].risk == "read"
    assert TOOL_REGISTRY["cancel_reminder"].risk == "write"
