from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.bootstrap import prepare_schema, start_database
from app.config import get_settings
from app.routers import admin, agent, auth, chat, evals, knowledge, sse, vision


@asynccontextmanager
async def lifespan(_: FastAPI):
    start_database()
    await prepare_schema()
    yield


settings = get_settings()
app = FastAPI(title=settings.app_name, lifespan=lifespan)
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
