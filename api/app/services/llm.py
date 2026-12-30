from __future__ import annotations

import json
import time
from collections.abc import AsyncIterator
from typing import Any

import httpx

from app.services.http_client import get_http_client
from app.services.runtime import get_runtime


class LLMError(Exception):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    chinese = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = max(len(text) - chinese, 0)
    return max(1, chinese + other // 4)


def estimate_cost(prompt_tokens: int, completion_tokens: int, cached_tokens: int = 0, model: str | None = None) -> float:
    """按当前单价估算一次调用费用（单位：元）。

    prompt_tokens 是包含缓存命中部分的总输入，命中缓存的部分按缓存单价计费。
    命中「便宜模型」时使用便宜模型的单价，否则使用默认模型单价。
    """
    from app.services.runtime import get_runtime, price_for_model

    input_price, cached_price, output_price = price_for_model(model)
    cached = max(0, min(cached_tokens, prompt_tokens))
    uncached = max(0, prompt_tokens - cached)
    return (
        uncached * input_price
        + cached * cached_price
        + completion_tokens * output_price
    ) / 1_000_000


def _cached_tokens(usage: dict[str, Any]) -> int:
    """从不同厂商的 usage 结构里取缓存命中的输入 token 数。"""
    details = usage.get("prompt_tokens_details") or {}
    if not isinstance(details, dict):
        details = {}
    for value in (
        details.get("cached_tokens"),
        usage.get("prompt_cache_hit_tokens"),
        usage.get("cached_tokens"),
        usage.get("cache_read_input_tokens"),
    ):
        try:
            if value:
                return int(value)
        except (TypeError, ValueError):
            continue
    return 0


def using_mock() -> bool:
    return not get_runtime().llm_api_key.strip()


def _is_chat_model(model_id: str) -> bool:
    lowered = model_id.lower()
    blocked = ("embedding", "bge-", "ocr", "image", "svg", "photo-solver")
    return not any(token in lowered for token in blocked)


async def list_models() -> list[str]:
    if using_mock():
        return []
    settings = get_runtime()
    try:
        response = await get_http_client().get(
            f"{settings.llm_base_url.rstrip('/')}/models",
            headers=_headers(),
        )
    except httpx.HTTPError as exc:
        raise LLMError(f"模型列表请求失败：{exc}") from exc
    if response.status_code >= 400:
        raise LLMError(f"模型列表返回 {response.status_code}：{response.text[:300]}", response.status_code)
    ids = [str(item.get("id") or "") for item in (response.json().get("data") or [])]
    return sorted({item for item in ids if item and _is_chat_model(item)})


def _headers() -> dict[str, str]:
    settings = get_runtime()
    return {
        "Authorization": f"Bearer {settings.llm_api_key}",
        "Content-Type": "application/json",
    }


def _mock_reply(messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    last_user = next((m["content"] for m in reversed(messages) if m.get("role") == "user"), "")
    system = next((m["content"] for m in messages if m.get("role") == "system"), "")
    tool_results = [m for m in messages if m.get("role") == "tool"]

    if tools and not tool_results:
        goal = last_user
        if "列出" in goal or "有哪些待办" in goal:
            name = "list_todos"
            args = {}
        elif any(word in goal for word in ("创建待办", "新建待办", "加一条待办")) or (
            "待办" in goal and "创建" in goal
        ):
            name = "create_todo"
            args = {"title": goal[:40] or "跟进知识库问题"}
        elif any(word in goal for word in ("文档", "知识库", "检索", "哪一段", "总结")):
            name = "search_knowledge"
            args = {"query": goal}
        else:
            name = "draft_note"
            args = {"topic": goal[:40], "points": ["背景", "结论", "下一步"]}
        return {
            "content": "",
            "tool_calls": [
                {
                    "id": "call_mock_1",
                    "type": "function",
                    "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)},
                }
            ],
            "prompt_tokens": estimate_tokens(system + last_user),
            "completion_tokens": 24,
            "model": "mock-demo",
        }

    if "只输出 JSON" in system or "JSON Schema" in system:
        payload = {
            "title": (last_user[:18] or "未命名摘要"),
            "summary": last_user[:80] or "没有可摘要的内容",
            "tags": ["演示", "结构化输出"],
            "action_items": ["核对原文", "补充下一步"],
        }
        content = json.dumps(payload, ensure_ascii=False)
    elif "只能根据给定资料回答" in system:
        if "【资料】" in last_user and "（无检索结果）" not in last_user:
            snippet = last_user.split("【资料】", 1)[-1].strip()
            lines = [line.strip() for line in snippet.splitlines() if line.strip() and not line.startswith("[")]
            quote = " ".join(lines)[:500] or "资料片段"
            content = f"根据资料：{quote}。引用已附在回答下方。"
        else:
            content = "知识库里没有足够依据，我不能确定答案。"
    elif tool_results:
        content = "我已经根据工具结果完成这一步。如需写入待办，请先确认高风险操作。"
    else:
        content = f"这是本地演示模型的回复。你刚才说：{last_user[:200]}。配置 LLM_API_KEY 后会改走真实接口。"

    return {
        "content": content,
        "tool_calls": [],
        "prompt_tokens": estimate_tokens(system + last_user),
        "completion_tokens": estimate_tokens(content),
        "model": "mock-demo",
    }


async def complete(
    messages: list[dict[str, Any]],
    *,
    tools: list[dict[str, Any]] | None = None,
    temperature: float = 0.2,
    response_format: dict[str, Any] | None = None,
    model: str | None = None,
    user_id: int | None = None,
) -> dict[str, Any]:
    from app.services.llm_guard import breaker, check_user_budget, retry_transient

    await check_user_budget(user_id)
    if using_mock():
        result = _mock_reply(messages, tools)
        result["latency_ms"] = 40
        result["cached_tokens"] = 0
        result["cost"] = estimate_cost(result["prompt_tokens"], result["completion_tokens"])
        return result

    settings = get_runtime()
    chosen = model or settings.llm_model
    payload: dict[str, Any] = {
        "model": chosen,
        "messages": messages,
        "temperature": temperature,
    }
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"
    if response_format:
        payload["response_format"] = response_format

    started = time.perf_counter()
    url = f"{settings.llm_base_url.rstrip('/')}/chat/completions"
    try:
        response = await retry_transient(
            lambda: get_http_client().post(
                url,
                headers=_headers(),
                json=payload,
                timeout=settings.llm_timeout_seconds,
            )
        )
        breaker.record_success()
    except httpx.TimeoutException as exc:
        breaker.record_failure()
        raise LLMError("模型请求超时，请稍后重试", 504) from exc
    except httpx.HTTPError as exc:
        breaker.record_failure()
        raise LLMError(f"模型请求失败：{exc}") from exc

    if response.status_code >= 400:
        breaker.record_failure()
        raise LLMError(f"模型接口返回 {response.status_code}：{response.text[:300]}", response.status_code)

    data = response.json()
    choice = (data.get("choices") or [{}])[0]
    message = choice.get("message") or {}
    usage = data.get("usage") or {}
    prompt_tokens = int(usage.get("prompt_tokens") or estimate_tokens(json.dumps(messages, ensure_ascii=False)))
    completion_tokens = int(usage.get("completion_tokens") or estimate_tokens(message.get("content") or ""))
    cached_tokens = min(_cached_tokens(usage), prompt_tokens)
    return {
        "content": message.get("content") or "",
        "tool_calls": message.get("tool_calls") or [],
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "cached_tokens": cached_tokens,
        "cost": estimate_cost(prompt_tokens, completion_tokens, cached_tokens, chosen),
        "latency_ms": int((time.perf_counter() - started) * 1000),
        "model": data.get("model") or chosen,
    }


async def stream_complete(
    messages: list[dict[str, Any]], model: str | None = None, *, user_id: int | None = None
) -> AsyncIterator[dict[str, Any]]:
    from app.services.llm_guard import breaker, check_user_budget

    await check_user_budget(user_id)
    breaker.check()
    if using_mock():
        result = _mock_reply(messages)
        text = result["content"]
        for i in range(0, len(text), 8):
            yield {"type": "token", "content": text[i : i + 8]}
        result["latency_ms"] = 80
        result["cached_tokens"] = 0
        result["cost"] = estimate_cost(result["prompt_tokens"], result["completion_tokens"])
        yield {"type": "done", **result}
        return

    settings = get_runtime()
    chosen = model or settings.llm_model
    payload = {
        "model": chosen,
        "messages": messages,
        "temperature": 0.3,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    started = time.perf_counter()
    collected = []
    prompt_tokens = 0
    completion_tokens = 0
    cached_tokens = 0
    model = chosen

    try:
        async with get_http_client().stream(
            "POST",
            f"{settings.llm_base_url.rstrip('/')}/chat/completions",
            headers=_headers(),
            json=payload,
            timeout=settings.llm_timeout_seconds,
        ) as response:
            if response.status_code >= 400:
                body = (await response.aread()).decode("utf-8", errors="ignore")
                raise LLMError(f"模型接口返回 {response.status_code}：{body[:300]}", response.status_code)
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    chunk = json.loads(data)
                except json.JSONDecodeError:
                    continue
                model = chunk.get("model") or model
                usage = chunk.get("usage") or {}
                if usage:
                    prompt_tokens = int(usage.get("prompt_tokens") or prompt_tokens)
                    completion_tokens = int(usage.get("completion_tokens") or completion_tokens)
                    cached_tokens = max(cached_tokens, _cached_tokens(usage))
                delta = ((chunk.get("choices") or [{}])[0].get("delta") or {}).get("content") or ""
                if delta:
                    collected.append(delta)
                    yield {"type": "token", "content": delta}
    except httpx.TimeoutException as exc:
        breaker.record_failure()
        raise LLMError("模型请求超时，请稍后重试", 504) from exc
    except httpx.HTTPError as exc:
        breaker.record_failure()
        raise LLMError(f"模型请求失败：{exc}") from exc
    except LLMError:
        breaker.record_failure()
        raise

    breaker.record_success()

    content = "".join(collected)
    if not prompt_tokens:
        prompt_tokens = estimate_tokens(json.dumps(messages, ensure_ascii=False))
    if not completion_tokens:
        completion_tokens = estimate_tokens(content)
    cached_tokens = min(cached_tokens, prompt_tokens)
    yield {
        "type": "done",
        "content": content,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "cached_tokens": cached_tokens,
        "cost": estimate_cost(prompt_tokens, completion_tokens, cached_tokens, chosen),
        "latency_ms": int((time.perf_counter() - started) * 1000),
        "model": model,
        "tool_calls": [],
    }
