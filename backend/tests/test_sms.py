"""手机号验证码服务测试：阿里云 RPC 签名与本地桩（stub）校验流程。"""

from __future__ import annotations

import base64
import hashlib
import hmac
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Base
from app.services import sms


def test_rpc_signature_matches_reference():
    params = {
        "Action": "SendSmsVerifyCode",
        "Version": "2017-05-25",
        "AccessKeyId": "test-ak",
        "Timestamp": "2026-12-30T00:00:00Z",
        "PhoneNumber": "13800138000",
        "SignName": "测试签名",
    }
    canonical = "&".join(
        f"{sms._pe(k)}={sms._pe(v)}" for k, v in sorted(params.items())
    )
    string_to_sign = "POST&%2F&" + sms._pe(canonical)
    expected = base64.b64encode(
        hmac.new(b"test-secret&", string_to_sign.encode(), hashlib.sha1).digest()
    ).decode()
    assert sms.sign_rpc_params(params, "test-secret") == expected


@pytest_asyncio.fixture
async def memory_db():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_stub_sms_send_and_verify(memory_db, monkeypatch):
    settings = SimpleNamespace(
        sms_enabled=True,
        sms_stub_enabled=True,
        sms_stub_code="123456",
        sms_valid_seconds=300,
        sms_interval_seconds=60,
        sms_country_code="86",
        sms_access_key_id="",
        sms_access_key_secret="",
        sms_sign_name="",
        sms_template_code="",
        sms_template_param="",
        sms_scheme_name="",
        sms_code_length=6,
        sms_duplicate_policy=1,
        sms_endpoint="",
    )
    monkeypatch.setattr(sms, "_settings", lambda: settings)
    assert sms.sms_provider() == "stub"

    async with memory_db() as db:
        result = await sms.issue_sms_code(db, "13800138000", "login", "127.0.0.1")
        assert result["stub"] is True
        assert result["dev_code"] == "123456"

        # 冷却期内不能重复发送
        assert await sms.recent_send_seconds(db, "13800138000") > 0

        ok, _ = await sms.verify_sms_code(db, "13800138000", "login", "000000")
        assert ok is False
        ok, _ = await sms.verify_sms_code(db, "13800138000", "login", "123456")
        assert ok is True
        # 已验证的验证码不能重复使用
        ok, _ = await sms.verify_sms_code(db, "13800138000", "login", "123456")
        assert ok is False
        # 场景隔离：注册场景不能使用登录场景的验证码
        ok, _ = await sms.verify_sms_code(db, "13800138000", "register", "123456")
        assert ok is False


@pytest.mark.asyncio
async def test_unconfigured_sms_reports_clear_error(memory_db, monkeypatch):
    settings = SimpleNamespace(
        sms_enabled=True,
        sms_stub_enabled=False,
        sms_access_key_id="",
        sms_access_key_secret="",
        sms_sign_name="",
        sms_template_code="",
        sms_interval_seconds=60,
        sms_valid_seconds=300,
    )
    monkeypatch.setattr(sms, "_settings", lambda: settings)
    assert sms.is_configured() is False
    async with memory_db() as db:
        with pytest.raises(sms.SmsError) as exc:
            await sms.issue_sms_code(db, "13800138000", "login")
        assert "未配置" in str(exc.value)
