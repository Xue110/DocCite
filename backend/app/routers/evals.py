from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import Announcement, EvalRun, UsageLog, User
from app.schemas import AnnouncementOut, EvalRunOut, UsageSummary
from app.security import get_current_user
from app.services.evals import run_evals
from app.services.llm import using_mock
from app.services.runtime import get_runtime

router = APIRouter(prefix="/api", tags=["evals"])


@router.get("/meta")
async def meta() -> dict:
    return {
        "mock_llm": using_mock(),
        "product": get_runtime().site_name,
        "model": "mock-demo" if using_mock() else get_runtime().llm_model,
        "models": ["mock-demo"] if using_mock() else (get_runtime().llm_models or [get_runtime().llm_model]),
        "stages": ["前台问答", "共享知识库", "后台配置", "评测与审计"],
    }


@router.get("/announcements", response_model=list[AnnouncementOut])
async def announcements(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    result = await db.execute(
        select(Announcement).where(Announcement.published.is_(True)).order_by(Announcement.id.desc())
    )
    return list(result.scalars())


@router.get("/usage", response_model=UsageSummary)
async def usage(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> UsageSummary:
    result = await db.execute(
        select(
            func.count(UsageLog.id),
            func.coalesce(func.sum(UsageLog.prompt_tokens), 0),
            func.coalesce(func.sum(UsageLog.completion_tokens), 0),
            func.coalesce(func.sum(UsageLog.cost), 0),
            func.coalesce(func.avg(UsageLog.latency_ms), 0),
        ).where(UsageLog.user_id == user.id)
    )
    requests, prompt_tokens, completion_tokens, cost, avg_latency = result.one()
    return UsageSummary(
        requests=int(requests or 0),
        prompt_tokens=int(prompt_tokens or 0),
        completion_tokens=int(completion_tokens or 0),
        cost=float(cost or 0),
        avg_latency_ms=float(avg_latency or 0),
    )


@router.post("/evals/run", response_model=EvalRunOut)
async def start_eval(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> EvalRun:
    return await run_evals(db, user.id)


@router.get("/evals/latest", response_model=EvalRunOut | None)
async def latest_eval(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(EvalRun).where(EvalRun.user_id == user.id).order_by(EvalRun.id.desc()).limit(1)
    )
    return result.scalar_one_or_none()
