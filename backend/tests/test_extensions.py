from datetime import datetime

import pytest

from app.services.agent import TOOL_REGISTRY
from app.services.automations import compute_next_run, describe_schedule, parse_recipients, schedule_error
from app.services.ingest import extract_web_text
from app.services.notify import NotifyError
from app.services.notify import send_webhook


def test_compute_next_run_daily_rolls_forward():
    after = datetime(2026, 12, 29, 10, 30)
    assert compute_next_run("daily", "09:00", None, None, after) == datetime(2026, 12, 30, 9, 0)


def test_compute_next_run_daily_same_day():
    after = datetime(2026, 12, 29, 8, 0)
    assert compute_next_run("daily", "09:00", None, None, after) == datetime(2026, 12, 29, 9, 0)


def test_compute_next_run_weekly():
    # 2026-12-29 是周二，下一个周一 09:00 应为 2027-01-04
    after = datetime(2026, 12, 29, 10, 0)
    assert compute_next_run("weekly", "09:00", 0, None, after) == datetime(2027, 1, 4, 9, 0)


def test_compute_next_run_monthly_clamps_day():
    after = datetime(2026, 12, 29, 10, 0)
    assert compute_next_run("monthly", "08:30", None, 31, after) == datetime(2026, 12, 31, 8, 30)
    after2 = datetime(2027, 2, 1, 0, 0)
    assert compute_next_run("monthly", "08:30", None, 31, after2) == datetime(2027, 2, 28, 8, 30)


def test_schedule_validation_and_describe():
    assert schedule_error("weekly", "09:00", None, None)
    assert schedule_error("monthly", "09:00", None, None)
    assert schedule_error("hourly", "09:00", None, None)
    assert schedule_error("weekly", "25:00", 1, None)
    assert schedule_error("weekly", "09:00", 2, None) == ""
    assert describe_schedule("weekly", "09:00", 0, None) == "每周一 09:00"
    assert describe_schedule("daily", "8:05", None, None) == "每天 08:05"


def test_parse_recipients_dedupes():
    assert parse_recipients("a@x.com, b@x.com；a@x.com") == ["a@x.com", "b@x.com"]


def test_extract_web_text_strips_scripts_and_keeps_blocks():
    html = "<html><head><title>测试 页面</title><style>x{}</style></head><body><script>var a=1</script><h1>标题</h1><p>第一段</p><p>第二段</p></body></html>"
    title, text = extract_web_text(html)
    assert title == "测试 页面"
    assert "var a" not in text and "x{}" not in text
    assert "标题" in text and "第一段" in text and "第二段" in text


def test_agent_tools_extended():
    for name in ("create_automation", "list_automations", "cancel_automation"):
        assert name in TOOL_REGISTRY
    assert TOOL_REGISTRY["create_automation"].risk == "write"
    props = TOOL_REGISTRY["create_todo"].parameters["properties"]
    assert "assignee" in props and "due_at" in props
    assert "channel" in TOOL_REGISTRY["create_reminder"].parameters["properties"]
    assert TOOL_REGISTRY["create_automation"].parameters["required"] == ["title", "task", "frequency", "time"]


@pytest.mark.asyncio
async def test_webhook_requires_configuration():
    with pytest.raises(NotifyError):
        await send_webhook("hello")


def test_task_model_routing_and_cheap_price(monkeypatch):
    import json

    from app.services import runtime as rt
    from app.services.llm import estimate_cost

    old = rt._runtime
    try:
        rt._runtime = rt.apply_runtime(
            {
                "llm_model": "strong-x",
                "llm_models": json.dumps(["strong-x", "cheap-y"]),
                "llm_timeout_seconds": "30",
                "llm_cheap_model": "cheap-y",
                "llm_economy_tasks": json.dumps(["extract"]),
                "llm_input_price_per_million": "10",
                "llm_output_price_per_million": "20",
                "llm_cached_input_price_per_million": "0.1",
                "llm_cheap_input_price_per_million": "1",
                "llm_cheap_output_price_per_million": "2",
            }
        )
        assert rt.task_model("extract") == "cheap-y"
        assert rt.task_model("agent") == "strong-x"
        # 显式指定模型优先
        assert rt.task_model("extract", "strong-x") == "strong-x"
        assert abs(estimate_cost(1_000_000, 0, 0, "cheap-y") - 1.0) < 1e-9
        assert abs(estimate_cost(1_000_000, 0, 0, "strong-x") - 10.0) < 1e-9
        assert abs(estimate_cost(1_000_000, 0, 1_000_000, "strong-x") - 0.1) < 1e-9
    finally:
        rt._runtime = old


def test_economy_tasks_parse_only_known_keys():
    from app.services.runtime import parse_task_list

    assert parse_task_list('["extract","unknown","rag"]', []) == ["extract", "rag"]
    assert parse_task_list("", ["eval"]) == []
    assert parse_task_list(None, ["eval"]) == ["eval"]


def test_agent_messages_include_memories_and_parent_context():
    from app.models import AgentRun
    from app.services.agent import build_messages

    parent = AgentRun(goal="整理本周文档", result="已生成三条待办")
    messages = build_messages("把第一条待办改成已完成", user_email="u@example.com", memories=["写邮件保持简洁"], parent=parent)
    assert [item["role"] for item in messages] == ["system", "user", "assistant", "user"]
    assert "写邮件保持简洁" in messages[0]["content"]
    assert "整理本周文档" in messages[1]["content"]
    assert "已生成三条待办" in messages[2]["content"]
    assert "把第一条待办改成已完成" in messages[3]["content"]
    plain = build_messages("列一下待办", user_email="u@example.com")
    assert [item["role"] for item in plain] == ["system", "user"]
    assert "请始终遵守" not in plain[0]["content"]


def test_tools_flags_for_memory_and_sensitive_actions():
    assert TOOL_REGISTRY["remember_preference"].risk == "write"
    for name in ("send_email", "delete_document", "delete_todo"):
        assert TOOL_REGISTRY[name].sensitive is True
    assert TOOL_REGISTRY["create_todo"].sensitive is False


def test_strip_json_fences():
    from app.services.evals import _strip_json_fences

    assert _strip_json_fences('```json\n[{"a":1}]\n```') == '[{"a":1}]'
    assert _strip_json_fences('[1,2]') == '[1,2]'


def test_agent_action_log_mapping():
    from app.services.agent_audit import SYSTEM_ACTIONS, build_log, compact_detail, describe_step

    call = describe_step("tool_call", {
        "id": "c1", "name": "create_todo", "label": "创建待办", "risk": "write",
        "arguments": {"title": "写周报"},
    })
    assert (call["action"], call["category"], call["status"], call["risk"]) == ("create_todo", "tool", "requested", "write")
    assert call["detail"]["arguments"] == {"title": "写周报"}

    result = describe_step("tool_result", {
        "id": "c1", "name": "create_todo", "label": "创建待办", "risk": "write",
        "ok": True, "approved": True, "result": {"id": 7},
    })
    assert result["status"] == "executed" and result["detail"]["approved"] is True
    assert describe_step("tool_result", {"name": "x", "ok": False})["status"] == "error"

    pending = describe_step("approval_required", {"calls": [
        {"name": "send_email", "label": "发送邮件", "risk": "write", "arguments": {}},
        {"name": "delete_document", "label": "删除文档", "risk": "destructive", "arguments": {}},
    ]})
    assert pending["action"] == "approval_required" and pending["status"] == "pending"
    assert pending["category"] == "approval" and pending["risk"] == "destructive"
    assert describe_step("approval_result", {"approved": False})["status"] == "rejected"
    assert describe_step("assistant", {"content": "完成", "status": "stopped"})["action"] == "run_stopped"
    assert describe_step("assistant", {"content": "完成"})["status"] == "completed"

    log = build_log(user_id=3, run_id=12, goal="整理文档", info=call, step_id=9)
    assert (log.user_id, log.run_id, log.step_id, log.action, log.action_label) == (3, 12, 9, "create_todo", "创建待办")
    assert compact_detail({"text": "x" * 3000})["truncated"] is True
    assert "run_failed" in SYSTEM_ACTIONS and "approval_approved" in SYSTEM_ACTIONS
