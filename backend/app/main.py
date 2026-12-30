import asyncio
import json
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import db as db_module
from app.bootstrap import prepare_schema, start_database
from app.config import get_settings
from app.routers import admin, agent, auth, automation_admin, category_admin, chat, evals, knowledge, log_admin, sse, vision
from app.services.automations import automation_worker
from app.services.calendar_cn import calendar_status
from app.services.embeddings import embedding_profile
from app.services.http_client import close_http_client
from app.services.llm import LLMError, using_mock
from app.services.logging_setup import setup_logging
from app.services.reminders import reminder_worker
from app.services.runtime import get_runtime, sync_runtime_if_changed
from app.services.system_logs import (
    build_error_detail,
    describe_exception,
    describe_http_error,
    record_system_log,
)

setup_logging()
logger = logging.getLogger("doccite")

_scheduler_stop_event: asyncio.Event | None = None
SLOW_REQUEST_MS = 1500
# 正常会频繁出现的状态（登录过期、探测不存在地址）不写入日志表，避免刷屏
_SKIP_LOG_STATUS = {401, 404}


async def runtime_watcher(stop_event: asyncio.Event) -> None:
    """多进程/多 worker 配置同步：定期检测数据库里的配置版本号并热重载。"""
    while not stop_event.is_set():
        try:
            if db_module.SessionLocal is not None:
                async with db_module.SessionLocal() as db:
                    if await sync_runtime_if_changed(db):
                        logger.info("运行时配置已同步到版本 %s", get_runtime().config_version)
        except Exception:  # noqa: BLE001 - 配置同步失败不应影响服务
            logger.exception("同步运行时配置时出错")
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=5)
        except asyncio.TimeoutError:
            continue


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _scheduler_stop_event
    start_database()
    await prepare_schema()
    stop_event = asyncio.Event()
    _scheduler_stop_event = stop_event
    worker = asyncio.create_task(reminder_worker(stop_event))
    scheduler = asyncio.create_task(automation_worker(stop_event))
    watcher = asyncio.create_task(runtime_watcher(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        _scheduler_stop_event = None
        for task in (worker, scheduler, watcher):
            task.cancel()
        await asyncio.gather(worker, scheduler, watcher, return_exceptions=True)
        await close_http_client()


settings = get_settings()
app = FastAPI(title=settings.app_name, lifespan=lifespan)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return (request.client.host if request.client else "")[:64]


@app.middleware("http")
async def attach_request_id(request: Request, call_next):
    request_id = (request.headers.get("x-request-id") or uuid.uuid4().hex[:12])[:32]
    request.state.request_id = request_id
    request.state.log_info = None
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Response-Time-Ms"] = str(elapsed_ms)
    path = request.url.path
    status_code = response.status_code
    logger.info(
        "http_request request_id=%s method=%s path=%s status=%s latency_ms=%s",
        request_id,
        request.method,
        path,
        status_code,
        elapsed_ms,
    )
    if elapsed_ms >= SLOW_REQUEST_MS:
        logger.warning(
            "slow_request request_id=%s method=%s path=%s latency_ms=%s",
            request_id,
            request.method,
            path,
            elapsed_ms,
        )
    # 记录 5xx（error）与业务 4xx（warning）到系统日志表；401/404 仅在登录接口保留
    level = ""
    if status_code >= 500:
        level = "error"
    elif status_code >= 400:
        if status_code == 401 and path == "/api/auth/login":
            level = "warning"
        elif status_code not in _SKIP_LOG_STATUS:
            level = "warning"
    if level and path.startswith("/api/"):
        try:
            info = getattr(request.state, "log_info", None) or {}
            if not info:
                info = describe_http_error(status_code)
            summary = info.get("summary", f"请求失败（HTTP {status_code}）")
            detail_text = str(info.get("detail") or "")
            if 400 <= status_code < 500 and detail_text:
                if detail_text.startswith(summary):
                    summary = detail_text
                elif summary not in detail_text:
                    summary = f"{summary}：{detail_text}"
            category = info.get("category", "http")
            if category == "http" and path.startswith("/api/auth/"):
                category = "auth"
            if path == "/api/auth/login" and status_code == 401:
                category = "auth"
                summary = f"登录失败：{detail_text or '邮箱或密码不正确'}"
            await record_system_log(
                level=level,
                category=category,
                summary=summary[:400],
                detail=info.get("detail", ""),
                hint=info.get("hint", ""),
                location=info.get("location", ""),
                stack=info.get("stack", ""),
                request_id=request_id,
                method=request.method,
                path=path,
                status_code=status_code,
                latency_ms=elapsed_ms,
                client_ip=_client_ip(request),
            )
        except Exception:  # noqa: BLE001 - 日志记录失败不影响响应
            logger.exception("记录请求日志失败 request_id=%s", request_id)
    return response


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "") or uuid.uuid4().hex[:12]


@app.exception_handler(LLMError)
async def handle_llm_error(request: Request, exc: LLMError) -> JSONResponse:
    """模型调用失败（超时/上游报错/预算超限）统一返回 JSON，前端直接展示真实原因。"""
    rid = _request_id(request)
    detail = str(exc) or "模型调用失败"
    if exc.status_code == 504:
        hint = "模型响应超时：稍后重试；若频繁超时可在后台调大模型超时时间或更换更快的模型"
    elif exc.status_code == 429:
        hint = "模型接口限流或额度不足：稍后重试，并检查模型账号配额"
    elif exc.status_code == 403:
        hint = "本月模型预算已达上限：可在后台调高预算或等待下月重置"
    else:
        hint = "检查后台的模型地址、密钥与网络连通性"
    request.state.log_info = {
        "category": "llm",
        "summary": "模型调用失败",
        "detail": detail[:2000],
        "hint": hint,
        "location": "",
        "stack": "",
    }
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": detail, "request_id": rid},
        headers={"X-Request-ID": rid},
    )


@app.exception_handler(RequestValidationError)
async def handle_validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    """请求参数校验失败：把字段级原因翻成中文可读明细并记录警告日志。"""
    rid = _request_id(request)
    parts: list[str] = []
    for error in exc.errors()[:6]:
        loc = [str(part) for part in error.get("loc", ()) if part not in ("body", "query", "path")]
        field = ".".join(loc) or "请求体"
        message = error.get("msg") or "格式不正确"
        if message == "Field required":
            message = "缺少必填字段"
        parts.append(f"{field}：{message}")
    detail = "请求参数校验失败：" + "；".join(parts)
    request.state.log_info = {
        "category": "validation",
        "summary": "请求参数校验失败",
        "detail": detail[:2000],
        "hint": "按错误明细检查字段类型、必填项与格式",
        "location": "",
        "stack": "",
    }
    return JSONResponse(
        status_code=422,
        content={"detail": detail, "request_id": rid},
        headers={"X-Request-ID": rid},
    )


@app.exception_handler(StarletteHTTPException)
async def handle_http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    """业务异常（400/403/404/409/413/429 等）保留原始明细并带上排查编号。"""
    rid = _request_id(request)
    raw_detail = exc.detail
    if isinstance(raw_detail, (dict, list)):
        text_detail = json.dumps(raw_detail, ensure_ascii=False)
        body_detail = raw_detail
    else:
        text_detail = str(raw_detail or "")
        body_detail = raw_detail
    info = describe_http_error(exc.status_code, text_detail)
    request.state.log_info = info
    headers = dict(exc.headers or {})
    headers["X-Request-ID"] = rid
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": body_detail, "request_id": rid},
        headers=headers,
    )


@app.exception_handler(Exception)
async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    """未预期异常：响应给出可读原因、出错位置与处理建议；完整堆栈写入日志文件与系统日志表。"""
    rid = _request_id(request)
    info = describe_exception(exc)
    request.state.log_info = {**info, "summary": info["summary"]}
    logger.exception("未处理异常 [%s] %s %s", rid, request.method, request.url.path)
    expose = os.environ.get("DOCCITE_EXPOSE_TRACEBACK") == "1"
    message = info["detail"] if expose else build_error_detail(info, rid)
    return JSONResponse(
        status_code=500,
        content={"detail": message, "request_id": rid, "error_type": type(exc).__name__},
        headers={"X-Request-ID": rid},
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=[item.strip() for item in settings.cors_origins.split(",") if item.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(sse.router)
app.include_router(chat.router)
app.include_router(vision.router)
app.include_router(knowledge.router)
app.include_router(agent.router)
app.include_router(evals.router)
app.include_router(admin.router)
app.include_router(automation_admin.router)
app.include_router(category_admin.router)
app.include_router(log_admin.router)


@app.get("/api/health")
async def health() -> JSONResponse:
    """依赖检查：数据库、调度器、模型、向量与节假日配置。"""
    checks: dict = {}
    healthy = True
    try:
        if db_module.SessionLocal is None:
            raise RuntimeError("数据库引擎未初始化")
        async with db_module.SessionLocal() as db:
            await db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception as exc:  # noqa: BLE001
        checks["database"] = f"error: {type(exc).__name__}"
        healthy = False
    checks["scheduler"] = "running" if _scheduler_stop_event and not _scheduler_stop_event.is_set() else "stopped"
    checks["llm"] = "mock" if using_mock() else "configured"
    checks["embedding"] = embedding_profile()
    checks["calendar"] = calendar_status()
    checks["config_version"] = get_runtime().config_version
    return JSONResponse(
        status_code=200 if healthy else 503,
        content={"ok": healthy, "service": settings.app_name, "checks": checks},
    )
