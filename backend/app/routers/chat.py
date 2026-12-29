import json

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import get_db
from app.models import Conversation, Message, UsageLog, User
from app.schemas import (
    ChatRequest,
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
from app.services.runtime import get_runtime, resolve_model

router = APIRouter(prefix="/api", tags=["chat"])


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
) -> list[Message]:
    conversation = await _get_conversation(db, user.id, conversation_id)
    return sorted(conversation.messages, key=lambda item: item.id)


@router.post("/chat/stream")
async def chat_stream(
    payload: ChatRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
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
        db.add(Message(conversation_id=conversation.id, role="user", content=payload.content))
        await db.flush()
        conversation = await _get_conversation(db, user.id, conversation.id)

    history = [
        {"role": item.role, "content": item.content}
        for item in sorted(conversation.messages, key=lambda msg: msg.id)
        if item.role in {"user", "assistant"}
    ]
    chosen_model = resolve_model(payload.model)
    citations: list[dict] = []
    refused = False
    if payload.mode == "knowledge":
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
    usage_kind = "rag" if payload.mode == "knowledge" else "chat"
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
        result = await complete(messages, response_format={"type": "json_object"})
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
