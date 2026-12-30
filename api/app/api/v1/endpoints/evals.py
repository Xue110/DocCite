from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import Announcement, EvalCase, EvalRun, UsageLog, User
from app.schemas import AnnouncementOut, EvalCaseOut, EvalRunOut, UsageSummary
from app.core.security import get_current_user, require_permission
from app.services.evals import generate_eval_cases, run_evals
from app.services.llm import LLMError, using_mock
from app.services.runtime import get_runtime

router = APIRouter(prefix="/api", tags=["evals"])


@router.get("/meta")
async def meta() -> dict:
    from app.services.embeddings import embedding_profile

    runtime = get_runtime()
    return {
        "mock_llm": using_mock(),
        "product": runtime.site_name,
        "model": "mock-demo" if using_mock() else runtime.llm_model,
        "models": ["mock-demo"] if using_mock() else (runtime.llm_models or [runtime.llm_model]),
        "allow_registration": runtime.allow_registration,
        "embedding_profile": embedding_profile(runtime),
        "monthly_budget_yuan": runtime.monthly_budget_yuan,
        "config_version": runtime.config_version,
        "stages": ["前台问答", "共享知识库", "后台配置", "评测与审计"],
    }


@router.get("/announcements", response_model=list[AnnouncementOut])
async def announcements(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    result = await db.execute(
        select(Announcement).where(Announcement.published.is_(True)).order_by(Announcement.id.desc())
    )
    return list(result.scalars())


@router.get("/usage", response_model=UsageSummary)
async def usage(user: User = Depends(require_permission("evals.view")), db: AsyncSession = Depends(get_db)) -> UsageSummary:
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
async def start_eval(user: User = Depends(require_permission("evals.view")), db: AsyncSession = Depends(get_db)) -> EvalRun:
    return await run_evals(db, user.id)


@router.get("/evals/latest", response_model=EvalRunOut | None)
async def latest_eval(user: User = Depends(require_permission("evals.view")), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(EvalRun).where(EvalRun.user_id == user.id).order_by(EvalRun.id.desc()).limit(1)
    )
    return result.scalar_one_or_none()


@router.get("/evals/cases", response_model=list[EvalCaseOut])
async def list_generated_cases(user: User = Depends(require_permission("evals.view")), db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(EvalCase).where(EvalCase.user_id == user.id).order_by(EvalCase.id.desc()))
    return list(result.scalars())


@router.post("/evals/cases/generate", response_model=list[EvalCaseOut])
async def create_generated_cases(user: User = Depends(require_permission("evals.view")), db: AsyncSession = Depends(get_db)):
    try:
        created = await generate_eval_cases(db, user.id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LLMError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return created


@router.delete("/evals/cases/{case_id}")
async def delete_generated_case(
    case_id: int, user: User = Depends(require_permission("evals.view")), db: AsyncSession = Depends(get_db)
) -> dict:
    result = await db.execute(select(EvalCase).where(EvalCase.id == case_id, EvalCase.user_id == user.id))
    item = result.scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="用例不存在")
    await db.execute(delete(EvalCase).where(EvalCase.id == case_id))
    await db.commit()
    return {"ok": True}
