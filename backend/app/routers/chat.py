import json
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import get_db
from app.models import Conversation, Message, UsageLog, User, VisionEvent
from app.schemas import (
    ChatRequest,
    ConversationBranch,
    ConversationCreate,
    ConversationOut,
    ConversationUpdate,
    ExtractRequest,
    ExtractResult,
    MessageOut,
)
from app.security import get_current_user
from app.services.llm import LLMError, complete, stream_complete
from app.services.rag import retrieve, should_refuse
from app.services.runtime import get_runtime, task_model
from app.services.vision import build_vision_messages, image_uri_for_model, resolve_chat_model

router = APIRouter(prefix="/api", tags=["chat"])

IMAGE_MARKER = re.compile(r"\n*!\[上传图片\]\([^)]*\)")


def _strip_image_marker(content: str) -> str:
    return IMAGE_MARKER.sub("", content).strip()


async def _get_conversation(db: AsyncSession, user_id: int, conversation_id: int) -> Conversation:
    result = await db.execute(
        select(Conversation)
        .options(selectinload(Conversation.messages))
        .where(Conversation.id == conversation_id, Conversation.user_id == user_id)
    )
    conversation = result.scalar_one_or_none()
    if conversation is None:
        raise HTTPException(status_code=404, detail="对话不存在")
    return conversation


@router.get("/conversations", response_model=list[ConversationOut])
async def list_conversations(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[Conversation]:
    result = await db.execute(
        select(Conversation).where(Conversation.user_id == user.id).order_by(Conversation.id.desc())
    )
    return list(result.scalars())


@router.post("/conversations", response_model=ConversationOut)
async def create_conversation(
    payload: ConversationCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Conversation:
    conversation = Conversation(user_id=user.id, title=payload.title[:200] or "新对话")
    db.add(conversation)
    await db.commit()
    await db.refresh(conversation)
    return conversation


@router.post("/conversations/{conversation_id}/branch", response_model=ConversationOut)
async def branch_conversation(
    conversation_id: int,
    payload: ConversationBranch,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Conversation:
    source = await _get_conversation(db, user.id, conversation_id)
    history = sorted(source.messages, key=lambda item: item.id)
    if payload.message_id is not None:
        if not any(item.id == payload.message_id for item in history):
            raise HTTPException(status_code=404, detail="消息不属于该对话")
        history = [item for item in history if item.id <= payload.message_id]

    title = (payload.title or "").strip() or f"分支 · {source.title}"
    branch = Conversation(user_id=user.id, title=title[:200])
    db.add(branch)
    await db.flush()
    for item in history:
        db.add(
            Message(
                conversation_id=branch.id,
                role=item.role,
                content=item.content,
                prompt_tokens=item.prompt_tokens,
                completion_tokens=item.completion_tokens,
                cost=item.cost,
            )
        )
    await db.commit()
    await db.refresh(branch)
    return branch


@router.patch("/conversations/{conversation_id}", response_model=ConversationOut)
async def rename_conversation(
    conversation_id: int,
    payload: ConversationUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Conversation:
    conversation = await _get_conversation(db, user.id, conversation_id)
    conversation.title = payload.title.strip()[:200] or conversation.title
    await db.commit()
    await db.refresh(conversation)
    return conversation


@router.delete("/conversations/{conversation_id}")
async def delete_conversation(
    conversation_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    conversation = await _get_conversation(db, user.id, conversation_id)
    await db.delete(conversation)
    await db.commit()
    return {"ok": True}


@router.get("/conversations/{conversation_id}/messages", response_model=list[MessageOut])
async def list_messages(
    conversation_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[MessageOut]:
    conversation = await _get_conversation(db, user.id, conversation_id)
    rows = sorted(conversation.messages, key=lambda item: item.id)
    logs_result = await db.execute(
        select(UsageLog)
        .where(UsageLog.user_id == user.id, UsageLog.kind.in_(["chat", "rag"]))
        .order_by(UsageLog.id)
    )
    logs = list(logs_result.scalars())
    items: list[MessageOut] = []
    used_logs: set[int] = set()
    for row in rows:
        out = MessageOut.model_validate(row)
        if row.role == "assistant" and row.created_at is not None:
            best = None
            best_gap = 15.0
            for log in logs:
                if log.id in used_logs or log.created_at is None:
                    continue
                try:
                    gap = abs((row.created_at - log.created_at).total_seconds())
                except TypeError:
                    continue
                if gap < best_gap:
                    best_gap = gap
                    best = log
            if best is not None:
                used_logs.add(best.id)
                out.latency_ms = best.latency_ms
        items.append(out)
    return items


@router.post("/chat/stream")
async def chat_stream(
    payload: ChatRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    image_url = payload.image_url.strip()
    recognition_context = payload.recognition_context.strip()
    stored_content = payload.content
    if image_url and not payload.retry:
        stored_content = f"{payload.content}\n\n![上传图片]({image_url})"
    if payload.conversation_id:
        conversation = await _get_conversation(db, user.id, payload.conversation_id)
    else:
        conversation = Conversation(user_id=user.id, title=payload.content[:24] or "新对话")
        db.add(conversation)
        await db.flush()

    if payload.retry:
        history = sorted(conversation.messages, key=lambda item: item.id)
        if history and history[-1].role == "assistant":
            await db.delete(history[-1])
            await db.flush()
            conversation = await _get_conversation(db, user.id, conversation.id)
    else:
        db.add(Message(conversation_id=conversation.id, role="user", content=stored_content))
        await db.flush()
        conversation = await _get_conversation(db, user.id, conversation.id)

    history = [
        {"role": item.role, "content": _strip_image_marker(item.content)}
        for item in sorted(conversation.messages, key=lambda msg: msg.id)
        if item.role in {"user", "assistant"}
    ]
    chosen_model = task_model("chat", payload.model)
    citations: list[dict] = []
    refused = False
    vision_data_uri = ""
    if image_url:
        chat_model, image_supported = await resolve_chat_model()
        if image_supported:
            try:
                vision_data_uri = await image_uri_for_model(image_url)
            except Exception as exc:  # noqa: BLE001
                raise HTTPException(status_code=502, detail="图片读取失败，请重新上传图片") from exc
        elif not recognition_context:
            raise HTTPException(
                status_code=400,
                detail="当前暂无可用图片问答服务，请先点击「识别图片」获得识别结果后再提问",
            )
        chosen_model = chat_model
    if image_url or recognition_context:
        messages = build_vision_messages(payload.content, recognition_context, history[:-1], vision_data_uri)
    elif payload.mode == "knowledge":
        hits = await retrieve(db, user.id, payload.content, document_id=payload.document_id)
        if should_refuse(hits):
            refused = True
            messages = []
        else:
            context_lines = []
            for hit in hits:
                context_lines.append(
                    f"[{hit['filename']} #段落{hit['chunk_index'] + 1} | score={hit['score']}]\n{hit['content']}"
                )
                citations.append(
                    {
                        "chunk_id": hit["chunk_id"],
                        "document_id": hit["document_id"],
                        "filename": hit["filename"],
                        "chunk_index": hit["chunk_index"],
                        "quote": hit["content"][:180],
                        "score": hit["score"],
                    }
                )
            messages = [
                {
                    "role": "system",
                    "content": (
                        "你是知识库助手。只能根据给定资料回答。"
                        "如果资料不足，明确说不知道。回答时点明来自哪份文件的哪一段。"
                        "请使用 Markdown 组织回答。"
                    ),
                },
                *history[:-1],
                {
                    "role": "user",
                    "content": f"问题：{payload.content}\n\n【资料】\n" + "\n\n".join(context_lines),
                },
            ]
    else:
        messages = [{"role": "system", "content": get_runtime().system_prompt}] + history
    conversation_id = conversation.id
    usage_kind = "vision_chat" if (image_url or recognition_context) else ("rag" if payload.mode == "knowledge" else "chat")
    vision_engine = "vision" if vision_data_uri else ("context" if recognition_context else "")
    await db.commit()

    async def events():
        collected: list[str] = []
        try:
            if refused:
                text = "知识库里没有足够依据，我不能确定答案。"
                yield f"data: {json.dumps({'type': 'token', 'content': text}, ensure_ascii=False)}\n\n"
                from app.db import SessionLocal

                assert SessionLocal is not None
                async with SessionLocal() as session:
                    session.add(Message(conversation_id=conversation_id, role="assistant", content=text))
                    session.add(
                        UsageLog(
                            user_id=user.id,
                            kind=usage_kind,
                            model="retriever",
                            prompt_tokens=0,
                            completion_tokens=0,
                            cost=0,
                            latency_ms=0,
                        )
                    )
                    await session.commit()
                done = {
                    "type": "done",
                    "conversation_id": conversation_id,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "cost": 0,
                    "latency_ms": 0,
                    "model": "retriever",
                    "citations": [],
                    "refused": True,
                }
                yield f"data: {json.dumps(done, ensure_ascii=False)}\n\n"
                return
            async for event in stream_complete(messages, model=chosen_model):
                if event["type"] == "token":
                    collected.append(event["content"])
                    yield f"data: {json.dumps({'type': 'token', 'content': event['content']}, ensure_ascii=False)}\n\n"
                elif event["type"] == "done":
                    from app.db import SessionLocal

                    assert SessionLocal is not None
                    async with SessionLocal() as session:
                        session.add(
                            Message(
                                conversation_id=conversation_id,
                                role="assistant",
                                content=event["content"] or "".join(collected),
                                prompt_tokens=event["prompt_tokens"],
                                completion_tokens=event["completion_tokens"],
                                cost=event["cost"],
                            )
                        )
                        session.add(
                            UsageLog(
                                user_id=user.id,
                                kind=usage_kind,
                                model=event["model"],
                                prompt_tokens=event["prompt_tokens"],
                                completion_tokens=event["completion_tokens"],
                                cost=event["cost"],
                                latency_ms=event["latency_ms"],
                            )
                        )
                        if vision_engine:
                            session.add(
                                VisionEvent(
                                    user_id=user.id,
                                    kind="vision_chat",
                                    engine=vision_engine,
                                    model=event["model"],
                                    status="ok",
                                    latency_ms=event["latency_ms"],
                                    detail="图文问答" if vision_data_uri else "识别上下文问答",
                                )
                            )
                        await session.commit()
                    done = {
                        "type": "done",
                        "conversation_id": conversation_id,
                        "prompt_tokens": event["prompt_tokens"],
                        "completion_tokens": event["completion_tokens"],
                        "cost": event["cost"],
                        "latency_ms": event["latency_ms"],
                        "model": event["model"],
                        "citations": citations,
                        "refused": False,
                    }
                    yield f"data: {json.dumps(done, ensure_ascii=False)}\n\n"
        except LLMError as exc:
            if vision_engine:
                from app.db import SessionLocal as _SessionFactory

                if _SessionFactory is not None:
                    async with _SessionFactory() as session:
                        session.add(
                            VisionEvent(
                                user_id=user.id,
                                kind="vision_chat",
                                engine=vision_engine,
                                model=chosen_model,
                                status="error",
                                detail=str(exc)[:1000],
                            )
                        )
                        await session.commit()
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")


@router.post("/chat/extract", response_model=ExtractResult)
async def extract_structured(
    payload: ExtractRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ExtractResult:
    messages = [
        {
            "role": "system",
            "content": (
                "只输出 JSON，字段必须符合 schema："
                '{"title": string, "summary": string, "tags": string[], "action_items": string[]}'
            ),
        },
        {"role": "user", "content": payload.text},
    ]
    try:
        result = await complete(messages, response_format={"type": "json_object"}, model=task_model("extract"))
        parsed = ExtractResult.model_validate_json(result["content"])
    except LLMError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"结构化输出校验失败：{exc}") from exc

    db.add(
        UsageLog(
            user_id=user.id,
            kind="extract",
            model=result["model"],
            prompt_tokens=result["prompt_tokens"],
            completion_tokens=result["completion_tokens"],
            cost=result["cost"],
            latency_ms=result["latency_ms"],
        )
    )
    await db.commit()
    return parsed
