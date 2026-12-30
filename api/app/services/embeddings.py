"""文本向量化：支持真实 Embedding 服务与本地可复现降级。

本地模式使用字符/词元 n-gram 的 TF 加权哈希向量（兼容历史索引维度）；
配置了 embedding_model 且存在 API Key 时走 OpenAI 兼容的 /embeddings 接口，
失败自动降级，保证检索链路始终可用。
"""

from __future__ import annotations

import hashlib
import logging
import math
import re

import httpx
import numpy as np

from app.core.config import get_settings
from app.services.http_client import get_http_client

logger = logging.getLogger(__name__)

TOKEN_RE = re.compile(r"[\u4e00-\u9fff]|[A-Za-z0-9_]+")
LOCAL_PROFILE = "local:hash-v1"
REMOTE_BATCH_SIZE = 32


def tokenize(text: str) -> list[str]:
    return [token.lower() for token in TOKEN_RE.findall(text)]


def embed_text(text: str) -> list[float]:
    """本地可复现的哈希向量（n-gram + 词频加权），用于无外部 embedding 服务时的降级。"""
    dim = get_settings().embedding_dim
    vec = np.zeros(dim, dtype=np.float32)
    tokens = tokenize(text)
    if not tokens:
        return vec.tolist()

    grams = tokens + ["".join(pair) for pair in zip(tokens, tokens[1:])]
    counts: dict[bytes, float] = {}
    for gram in grams:
        digest = hashlib.sha256(gram.encode("utf-8")).digest()
        counts[digest] = counts.get(digest, 0.0) + 1.0
    for digest, freq in counts.items():
        index = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if digest[4] % 2 == 0 else -1.0
        vec[index] += sign * (1.0 + math.log(freq))
    norm = float(np.linalg.norm(vec))
    if norm > 0:
        vec /= norm
    return vec.tolist()


def embedding_profile(config=None) -> str:
    """当前向量配置的唯一标识：切换 provider/模型后据此触发索引重建。"""
    cfg = config
    if cfg is None:
        from app.services.runtime import get_runtime

        cfg = get_runtime()
    provider = str(getattr(cfg, "embedding_provider", "local") or "local").strip().lower()
    model = str(getattr(cfg, "embedding_model", "") or "").strip()
    api_key = str(getattr(cfg, "llm_api_key", "") or "").strip()
    if provider == "local" or not model or not api_key:
        return LOCAL_PROFILE
    return f"{provider}:{model}"


def remote_embedding_enabled(config=None) -> bool:
    return embedding_profile(config) != LOCAL_PROFILE


async def _remote_embed_batch(texts: list[str], config) -> list[list[float]]:
    base_url = (
        str(getattr(config, "embedding_base_url", "") or "").strip()
        or str(getattr(config, "llm_base_url", "") or "").strip()
    ).rstrip("/")
    model = str(getattr(config, "embedding_model", "") or "").strip()
    headers = {
        "Authorization": f"Bearer {config.llm_api_key}",
        "Content-Type": "application/json",
    }
    response = await get_http_client().post(
        f"{base_url}/embeddings",
        headers=headers,
        json={"model": model, "input": texts},
    )
    if response.status_code >= 400:
        raise RuntimeError(f"Embedding 接口返回 {response.status_code}：{response.text[:200]}")
    data = response.json().get("data") or []
    by_index = {int(item.get("index", idx)): item.get("embedding") or [] for idx, item in enumerate(data)}
    vectors = [by_index.get(idx) for idx in range(len(texts))]
    if any(not vec for vec in vectors):
        raise RuntimeError("Embedding 接口返回的向量数量与输入不匹配")
    return vectors


async def embed_texts_async(texts: list[str], config=None) -> tuple[list[list[float]], str]:
    """批量生成向量，返回 (向量列表, 使用的 profile)。真实服务失败时降级本地。"""
    profile = embedding_profile(config)
    if profile == LOCAL_PROFILE or not texts:
        return [embed_text(text) for text in texts], profile
    cfg = config
    if cfg is None:
        from app.services.runtime import get_runtime

        cfg = get_runtime()
    try:
        vectors: list[list[float]] = []
        for start in range(0, len(texts), REMOTE_BATCH_SIZE):
            batch = texts[start : start + REMOTE_BATCH_SIZE]
            vectors.extend(await _remote_embed_batch(batch, cfg))
        return vectors, profile
    except (httpx.HTTPError, RuntimeError, ValueError, KeyError) as exc:
        logger.warning("远程 embedding 失败，已降级到本地向量：%s", exc)
        return [embed_text(text) for text in texts], LOCAL_PROFILE


def cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    va = np.asarray(a, dtype=np.float32)
    vb = np.asarray(b, dtype=np.float32)
    denom = float(np.linalg.norm(va) * np.linalg.norm(vb))
    if denom == 0:
        return 0.0
    return float(np.dot(va, vb) / denom)


def batch_cosine(query: list[float], vectors: list[list[float]]) -> np.ndarray:
    """批量计算余弦相似度，返回与 vectors 等长的 numpy 数组。"""
    if not query or not vectors:
        return np.zeros(len(vectors), dtype=np.float32)
    q = np.asarray(query, dtype=np.float32)
    q_norm = float(np.linalg.norm(q))
    if q_norm == 0:
        return np.zeros(len(vectors), dtype=np.float32)
    dim = len(q)
    matrix = np.zeros((len(vectors), dim), dtype=np.float32)
    for idx, vec in enumerate(vectors):
        if isinstance(vec, (list, tuple)) and len(vec) == dim:
            matrix[idx] = vec
    norms = np.linalg.norm(matrix, axis=1)
    valid = norms > 0
    scores = np.zeros(len(vectors), dtype=np.float32)
    if np.any(valid):
        scores[valid] = (matrix[valid] @ q) / (norms[valid] * q_norm)
    return scores


def keyword_score(query: str, content: str) -> float:
    q_tokens = set(tokenize(query))
    if not q_tokens:
        return 0.0
    c_tokens = set(tokenize(content))
    overlap = len(q_tokens & c_tokens)
    return overlap / len(q_tokens)
