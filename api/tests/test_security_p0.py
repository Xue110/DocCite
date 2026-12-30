import asyncio
import json
from types import SimpleNamespace

import jwt
import pytest
from fastapi import Request

from app.core.config import get_settings
from app.main import handle_unexpected_error
from app.core.security import create_access_token, get_secret_key
from app.services import rate_limit
from app.services.documents import MAX_UPLOAD_BYTES, UploadTooLargeError, extract_text, read_upload_limit
from app.services.ssrf import SSRFError, is_public_ip, resolve_public_host, validate_url_shape


def test_secret_key_rejects_weak_default():
    key = get_secret_key()
    assert len(key) >= 32
    assert key not in {
        "dev-only-change-me-please-use-32bytes+",
        "please-change-this",
    }
    token = create_access_token(1)
    payload = jwt.decode(token, key, algorithms=["HS256"])
    assert payload["sub"] == "1"
    assert payload["type"] == "access"
    with pytest.raises(jwt.InvalidSignatureError):
        jwt.decode(token, "dev-only-change-me-please-use-32bytes+", algorithms=["HS256"])


def test_rate_limit_and_login_lockout():
    rate_limit.reset_all()
    assert rate_limit.check_rate_limit("register", "203.0.113.9", 2, 60)
    assert rate_limit.check_rate_limit("register", "203.0.113.9", 2, 60)
    assert not rate_limit.check_rate_limit("register", "203.0.113.9", 2, 60)

    for _ in range(4):
        assert rate_limit.record_failed_login("someone@example.com", "203.0.113.10") == 0
    assert rate_limit.record_failed_login("someone@example.com", "203.0.113.10") > 0
    assert rate_limit.remaining_lockout("someone@example.com", "203.0.113.10") > 0
    rate_limit.clear_login_failures("someone@example.com", "203.0.113.10")
    assert rate_limit.remaining_lockout("someone@example.com", "203.0.113.10") == 0


def test_upload_size_limits():
    with pytest.raises(UploadTooLargeError):
        extract_text("big.txt", b"a" * (MAX_UPLOAD_BYTES + 1))

    class _File:
        def __init__(self, size: int):
            self.size = size

        async def read(self, _chunk: int = 0) -> bytes:
            step = min(256 * 1024, self.size)
            self.size -= step
            return b"x" * step

    with pytest.raises(UploadTooLargeError):
        asyncio.run(read_upload_limit(_File(MAX_UPLOAD_BYTES + 1024)))


def test_ssrf_shape_checks():
    assert validate_url_shape("https://example.com/page")[1] == "example.com"
    for bad in (
        "file:///etc/passwd",
        "http://localhost/",
        "http://127.0.0.1/",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::ffff:127.0.0.1]/",
        "http://2130706433/",
        "https://example.com:8080/",
        "http://intranet.local/",
    ):
        with pytest.raises(SSRFError):
            validate_url_shape(bad)

    assert not is_public_ip(__import__("ipaddress").ip_address("127.0.0.1"))
    assert not is_public_ip(__import__("ipaddress").ip_address("10.0.0.1"))
    assert not is_public_ip(__import__("ipaddress").ip_address("169.254.169.254"))
    assert is_public_ip(__import__("ipaddress").ip_address("93.184.216.34"))


def test_dns_resolution_rejects_loopback():
    with pytest.raises(SSRFError):
        asyncio.run(resolve_public_host("localhost"))


def test_unexpected_error_returns_readable_reason_and_request_id():
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/boom",
        "headers": [],
        "query_string": b"",
        "scheme": "http",
        "server": ("testserver", 80),
        "state": {"request_id": "abc123def456"},
    }
    request = Request(scope)
    try:
        raise TypeError("got multiple values for keyword argument 'owner_email'")
    except TypeError as exc:
        response = asyncio.run(handle_unexpected_error(request, exc))
    body = json.loads(response.body)
    assert response.status_code == 500
    assert response.headers["X-Request-ID"] == "abc123def456"
    assert body["request_id"] == "abc123def456"
    # 响应只给一句话结论（如「服务端处理数据类型不匹配」），明细、位置与建议留在服务端日志
    assert body["detail"] == "服务端处理数据类型不匹配"
    assert "Traceback" not in body["detail"]
    assert "出错位置" not in body["detail"]
    assert body["error_type"] == "TypeError"
    # 完整明细写入 state.log_info，供中间件落库/写日志文件
    log_info = request.state.log_info
    assert "TypeError" in log_info["detail"]
    assert "got multiple values for keyword argument 'owner_email'" in log_info["detail"]
    assert log_info["location"]
    assert log_info["hint"]
    assert "Traceback" in log_info["stack"]


def test_validation_error_returns_concise_summary_only():
    from pydantic import BaseModel, ValidationError

    class ContactOut(BaseModel):
        email: str

    with pytest.raises(ValidationError) as caught:
        ContactOut(email=None)  # type: ignore[arg-type]
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/agent/contacts",
        "headers": [],
        "query_string": b"",
        "scheme": "http",
        "server": ("testserver", 80),
        "state": {"request_id": "a12bae8153bf"},
    }
    request = Request(scope)
    response = asyncio.run(handle_unexpected_error(request, caught.value))
    body = json.loads(response.body)
    assert response.status_code == 500
    assert body["detail"] == "数据格式校验失败"
    assert body["error_type"] == "ValidationError"
    assert body["request_id"] == "a12bae8153bf"
    assert "ValidationError" in request.state.log_info["detail"]
    assert "email" in request.state.log_info["detail"]
