from app.services.documents import chunk_text, extract_text
from app.services.embeddings import embed_text, keyword_score
from app.services.llm import estimate_cost, estimate_tokens


def test_chunk_text_keeps_overlap_and_content():
    text = "第一段内容。" * 40 + "\n\n" + "第二段讲拒答和引用。"
    chunks = chunk_text(text, size=80, overlap=10)
    assert chunks
    assert any("拒答" in chunk for chunk in chunks)


def test_extract_markdown_and_reject_unknown_type():
    assert "手册" in extract_text("手册.md", "知识工作台手册".encode("utf-8"))
    try:
        extract_text("a.exe", b"abc")
        raise AssertionError("should reject")
    except ValueError:
        pass


def test_embedding_and_keyword_score():
    vec = embed_text("检索不到时应该拒答")
    assert len(vec) == 384
    assert keyword_score("拒答 引用", "检索不到时应该拒答，而不是编造") > 0


def test_token_and_cost_estimate():
    tokens = estimate_tokens("你好 world")
    assert tokens > 0
    assert estimate_cost(1000, 1000) > 0


def test_cost_discounts_cached_tokens():
    from app.services.runtime import get_runtime

    runtime = get_runtime()
    full = estimate_cost(1_000_000, 0, 0)
    cached = estimate_cost(1_000_000, 0, 1_000_000)
    assert cached < full
    assert abs(cached - runtime.llm_cached_input_price_per_million) < 1e-6
    # 缓存命中数不会超过总输入，越界按总输入截断
    assert estimate_cost(100, 0, 999) == estimate_cost(100, 0, 100)


def test_agent_registers_document_tools():
    from app.services.agent import TOOL_REGISTRY

    assert TOOL_REGISTRY["get_document"].risk == "read"
    create = TOOL_REGISTRY["create_document"]
    assert create.risk == "write"
    assert set(create.parameters["required"]) == {"filename", "content"}
