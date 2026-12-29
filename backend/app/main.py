import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.bootstrap import prepare_schema, start_database
from app.config import get_settings
from app.routers import admin, agent, auth, chat, evals, knowledge, sse, vision
from app.services.automations import automation_worker
from app.services.llm import LLMError
from app.services.reminders import reminder_worker

logger = logging.getLogger("doccite")


@asynccontextmanager
async def lifespan(_: FastAPI):
    start_database()
    await prepare_schema()
    stop_event = asyncio.Event()
    worker = asyncio.create_task(reminder_worker(stop_event))
    scheduler = asyncio.create_task(automation_worker(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        worker.cancel()
        scheduler.cancel()
        await asyncio.gather(worker, scheduler, return_exceptions=True)


settings = get_settings()
app = FastAPI(title=settings.app_name, lifespan=lifespan)


@app.exception_handler(LLMError)
async def handle_llm_error(_: Request, exc: LLMError) -> JSONResponse:
    """模型调用失败（超时/上游报错）统一返回 JSON，前端直接展示真实原因。"""
    return JSONResponse(status_code=exc.status_code, content={"detail": str(exc)})


@app.exception_handler(Exception)
async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    """兜底：未处理异常也返回可读明细，避免前端只看到“请求失败 (500)”。"""
    logger.exception("未处理异常 %s %s", request.method, request.url.path)
    detail = f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__
    return JSONResponse(
        status_code=500,
        content={"detail": f"服务器内部错误（{request.method} {request.url.path}）：{detail}"},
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


@app.get("/api/health")
async def health() -> dict:
    return {"ok": True, "service": settings.app_name}
