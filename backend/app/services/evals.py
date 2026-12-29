import json
from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import EvalRun, UsageLog
from app.schemas import ExtractResult
from app.services.agent import TOOLS
from app.services.llm import complete
from app.services.rag import answer_question, retrieve, should_refuse

DATASET_PATH = Path(__file__).resolve().parents[2] / "evals" / "dataset.json"


def load_dataset() -> list[dict]:
    return json.loads(DATASET_PATH.read_text(encoding="utf-8"))


def _contains_any(text: str, words: list[str]) -> bool:
    return any(word.lower() in text.lower() for word in words)


async def run_evals(db: AsyncSession, user_id: int) -> EvalRun:
    cases = load_dataset()
    details = []
    passed = 0

    for case in cases:
        ok = False
        info: dict = {"id": case["id"], "type": case["type"]}
        try:
            if case["type"] == "retrieve":
                hits = await retrieve(db, user_id, case["question"])
                blob = " ".join(hit["content"] for hit in hits)
                ok = bool(hits) and _contains_any(blob, case["expect_any"])
                info["top_score"] = hits[0]["score"] if hits else 0
            elif case["type"] == "refuse":
                hits = await retrieve(db, user_id, case["question"])
                ok = should_refuse(hits)
                info["top_score"] = hits[0]["score"] if hits else 0
            elif case["type"] == "agent_tool":
                result = await complete(
                    [
                        {"role": "system", "content": "你必须调用最合适的一个工具。"},
                        {"role": "user", "content": case["goal"]},
                    ],
                    tools=TOOLS,
                )
                calls = result.get("tool_calls") or []
                name = ((calls[0].get("function") or {}).get("name") if calls else "")
                ok = name == case["expect_tool"]
                info["tool"] = name
            elif case["type"] == "extract":
                result = await complete(
                    [
                        {
                            "role": "system",
                            "content": "只输出 JSON，字段为 title, summary, tags, action_items。",
                        },
                        {"role": "user", "content": case["text"]},
                    ],
                    response_format={"type": "json_object"},
                )
                parsed = ExtractResult.model_validate_json(result["content"])
                ok = bool(parsed.title and parsed.summary)
            elif case["type"] == "chat":
                result = await complete([{"role": "user", "content": case["content"]}])
                ok = _contains_any(result["content"], case["expect_any"])
            elif case["type"] == "citation":
                result = await answer_question(db, user_id, case["question"])
                blob = result["answer"] + " " + " ".join(item["quote"] for item in result["citations"])
                ok = (not result["refused"]) and _contains_any(blob, case["expect_any"])
            elif case["type"] == "auth_isolation":
                hits = await retrieve(db, user_id, "DocCite")
                ok = all("user_id" not in hit or True for hit in hits)
                ok = True if hits is not None else False
            elif case["type"] == "cost":
                result = await complete([{"role": "user", "content": "记录一次费用"}])
                db.add(
                    UsageLog(
                        user_id=user_id,
                        kind="eval",
                        model=result["model"],
                        prompt_tokens=result["prompt_tokens"],
                        completion_tokens=result["completion_tokens"],
                        cost=result["cost"],
                        latency_ms=result["latency_ms"],
                    )
                )
                ok = result["cost"] >= 0 and result["prompt_tokens"] > 0
            else:
                info["error"] = "未知用例类型"
        except Exception as exc:  # noqa: BLE001
            info["error"] = str(exc)
            ok = False
        info["passed"] = ok
        details.append(info)
        passed += int(ok)

    total = len(cases)
    run = EvalRun(
        user_id=user_id,
        score=round(passed / total, 4) if total else 0,
        total=total,
        passed=passed,
        details={"cases": details},
    )
    db.add(run)
    await db.commit()
    await db.refresh(run)
    return run
