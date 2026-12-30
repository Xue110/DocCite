"""知识库标准分类与各分类示例文档的一致性校验。"""

from app.services.document_catalog import CATEGORIES, CATEGORY_NAMES, SAMPLE_DOCUMENTS


def test_every_standard_category_has_sample_document():
    covered = {category for _, category, _ in SAMPLE_DOCUMENTS}
    assert CATEGORY_NAMES - covered == set(), f"这些分类没有示例文档：{CATEGORY_NAMES - covered}"
    assert len(CATEGORIES) == 10


def test_sample_documents_are_useful_and_unique():
    filenames = [name for name, _, _ in SAMPLE_DOCUMENTS]
    assert len(filenames) == len(set(filenames)), "示例文档文件名不能重复"
    for filename, category, content in SAMPLE_DOCUMENTS:
        assert filename.endswith(".md")
        assert category in CATEGORY_NAMES
        assert len(content) >= 200, f"{filename} 内容过短，无法用于检索演示"
        assert content.startswith("# "), f"{filename} 需要以标题开头"


def test_category_metadata_is_complete():
    for item in CATEGORIES:
        assert item["name"] and item["description"] and item["icon"] and item["tone"]
    assert len({item["name"] for item in CATEGORIES}) == len(CATEGORIES)
