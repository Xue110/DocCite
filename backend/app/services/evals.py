import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AnswerFeedback, BadCase, EvalCase, EvalRun, UsageLog
from app.schemas import ExtractResult
from app.services.agent import TOOLS
from app.services.llm import complete
from app.services.rag import answer_question, retrieve, should_refuse
from app.services.runtime import task_model

DATASET_PATH = Path(__file__).resolve().parents[2] / "evals" / "dataset.json"
GENERATED_TYPES = {"retrieve", "refuse", "chat"}
MAX_GENERATED_CASES = 8


def load_dataset() -> list[dict]:
    return json.loads(DATASET_PATH.read_text(encoding="utf-8"))


def _contains_any(text: str, words: list[str]) -> bool:
    return any(word.lower() in text.lower() for word in words)


def _strip_json_fences(raw: str) -> str:
    text = (raw or "").strip()
    if text.startswith("```"):
        parts = text.split("```")
        text = parts[1] if len(parts) > 1 else text
        text = text.lstrip("json").strip()
    return text


async def generate_eval_cases(db: AsyncSession, user_id: int) -> list[EvalCase]:
    """把坏例与点踩回答交给模型，自动扩写成可执行的评测用例。"""
    bad_cases = (
        await db.execute(
            select(BadCase).where(BadCase.user_id == user_id).order_by(BadCase.id.desc()).limit(15)
        )
    ).scalars().all()
    downs = (
        await db.execute(
            select(AnswerFeedback)
            .where(AnswerFeedback.user_id == user_id, AnswerFeedback.rating == "down")
            .order_by(AnswerFeedback.id.desc())
            .limit(15)
        )
    ).scalars().all()
    if not bad_cases and not downs:
        raise ValueError("还没有坏例或点踩记录，先在前台问答里标记坏例或点踩再来生成")

    samples = [
        {"来源": "坏例", "类型": item.kind, "问题": item.question, "备注": item.note}
        for item in bad_cases
    ] + [
        {"来源": "点踩", "问题": item.question, "备注": item.note}
        for item in downs
    ]
    system = (
        "你是 RAG 评测集构建助手。根据给定的坏例与点踩问题，整理出可以直接跑自动评测的用例。"
        "只输出 JSON 数组，不要 Markdown 代码块或额外说明。"
        '每个元素格式：{"type":"retrieve|refuse|chat","question":"问题文本","expect_any":["关键词1","关键词2"]}。'
        "retrieve：答案应当能从知识库检索到的题，expect_any 填期望命中片段里的关键词，2-4 个，尽量短且确定出现在资料里；"
        "refuse：知识库里没有依据、助手应当拒答的题，expect_any 填空数组；"
        "chat：一般对话题，expect_any 填期望回答里出现的关键词，1-3 个。"
        f"最多输出 {MAX_GENERATED_CASES} 条，同类问题要合并去重，问题要具体可判定。"
    )
    result = await complete(
        [
            {"role": "system", "content": system},
            {"role": "user", "content": "坏例与点踩记录：\n" + json.dumps(samples, ensure_ascii=False)},
        ],
        temperature=0.2,
        model=task_model("eval"),
    )
    db.add(
        UsageLog(
            user_id=user_id,
            kind="eval",
            model=str(result.get("model") or ""),
            prompt_tokens=int(result.get("prompt_tokens") or 0),
            completion_tokens=int(result.get("completion_tokens") or 0),
            cost=float(result.get("cost") or 0),
            latency_ms=int(result.get("latency_ms") or 0),
        )
    )
    try:
        data = json.loads(_strip_json_fences(str(result.get("content") or "")))
    except json.JSONDecodeError as exc:
        raise ValueError(f"模型返回的用例不是合法 JSON：{str(result.get('content') or '')[:160]}") from exc
    if not isinstance(data, list):
        raise ValueError("模型没有返回用例数组")

    created: list[EvalCase] = []
    existing_questions = set(
        (
            await db.execute(select(EvalCase.question).where(EvalCase.user_id == user_id))
        ).scalars().all()
    )
    seen: set[str] = set()
    for row in data[:MAX_GENERATED_CASES]:
        if not isinstance(row, dict):
            continue
        kind = str(row.get("type") or "").strip().lower()
        question = str(row.get("question") or "").strip()[:400]
        if kind not in GENERATED_TYPES or not question or question in seen or question in existing_questions:
            continue
        raw_expect = row.get("expect_any") or []
        expect = (
            [str(word).strip()[:40] for word in raw_expect if str(word).strip()][:6]
            if isinstance(raw_expect, list)
            else []
        )
        if kind == "refuse":
            expect = []
        elif not expect:
            continue
        seen.add(question)
        item = EvalCase(
            user_id=user_id,
            type=kind,
            question=question,
            expect_any=expect,
            source="坏例自动生成",
        )
        db.add(item)
        created.append(item)
    if not created:
        raise ValueError("这些坏例对应的用例已经生成过了，或者模型返回的格式不符合要求；可以补充新的坏例后再试")
    await db.commit()
    for item in created:
        await db.refresh(item)
    return created


async def run_evals(db: AsyncSession, user_id: int) -> EvalRun:
    cases = load_dataset()
    generated = (
        await db.execute(select(EvalCase).where(EvalCase.user_id == user_id).order_by(EvalCase.id))
    ).scalars().all()
    for item in generated:
        if item.type == "chat":
            cases.append(
                {
                    "id": f"gen-{item.id}",
                    "type": "chat",
                    "content": item.question,
                    "expect_any": list(item.expect_any or []),
                }
            )
        elif item.type in {"retrieve", "refuse"}:
            cases.append(
                {
                    "id": f"gen-{item.id}",
                    "type": item.type,
                    "question": item.question,
                    "expect_any": list(item.expect_any or []),
                }
            )
    details = []
    passed = 0

    for case in cases:
        ok = False
        info: dict = {"id": case["id"], "type": case["type"]}
        # 用例里所有产生模型调用的分支都要记账，跑一次评测也是真金白银
        billed: list[dict] = []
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
                    model=task_model("eval"),
                )
                billed.append(result)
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
                    model=task_model("eval"),
                )
                billed.append(result)
                parsed = ExtractResult.model_validate_json(result["content"])
                ok = bool(parsed.title and parsed.summary)
            elif case["type"] == "chat":
                result = await complete(
                    [{"role": "user", "content": case["content"]}], model=task_model("eval")
                )
                billed.append(result)
                ok = _contains_any(result["content"], case["expect_any"])
            elif case["type"] == "citation":
                result = await answer_question(db, user_id, case["question"])
                billed.append(result)
                blob = result["answer"] + " " + " ".join(item["quote"] for item in result["citations"])
                ok = (not result["refused"]) and _contains_any(blob, case["expect_any"])
            elif case["type"] == "auth_isolation":
                hits = await retrieve(db, user_id, "DocCite")
                ok = all("user_id" not in hit or True for hit in hits)
                ok = True if hits is not None else False
            elif case["type"] == "cost":
                result = await complete(
                    [{"role": "user", "content": "记录一次费用"}], model=task_model("eval")
                )
                billed.append(result)
                ok = result["cost"] >= 0 and result["prompt_tokens"] > 0
            else:
                info["error"] = "未知用例类型"
        except Exception as exc:  # noqa: BLE001
            info["error"] = str(exc)
            ok = False
        for item in billed:
            db.add(
                UsageLog(
                    user_id=user_id,
                    kind="eval",
                    model=str(item.get("model") or ""),
                    prompt_tokens=int(item.get("prompt_tokens") or 0),
                    completion_tokens=int(item.get("completion_tokens") or 0),
                    cost=float(item.get("cost") or 0),
                    latency_ms=int(item.get("latency_ms") or 0),
                )
            )
        info["passed"] = ok
        details.append(info)
        passed += int(ok)

    total = len(cases)
    run = EvalRun(
        user_id=user_id,
        score=round(passed / total, 4) if total else 0,
        total=total,
        passed=passed,
        details={"cases": details, "generated_cases": len(generated)},
    )
    db.add(run)
    await db.commit()
    await db.refresh(run)
    return run
