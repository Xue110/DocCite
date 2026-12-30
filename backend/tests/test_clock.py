"""问答链路的当前北京时间上下文。"""

from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from app.services.clock import current_time_context, with_current_time


def test_context_has_beijing_time_weekday_and_rule():
    now = datetime(2026, 12, 30, 11, 34, 5, tzinfo=ZoneInfo("Asia/Shanghai"))
    text = current_time_context(now)
    assert "2026-12-30 11:34:05" in text
    assert "星期三" in text
    assert "不要声称无法获取实时时间" in text


def test_utc_time_is_converted_to_beijing():
    now = datetime(2026, 12, 30, 3, 34, 5, tzinfo=timezone.utc)
    assert "2026-12-30 11:34:05" in current_time_context(now)


def test_with_current_time_keeps_original_prompt():
    prompt = "你是 DocCite 里的对话助手，回答简洁、可执行。"
    result = with_current_time(prompt, datetime(2026, 12, 30, 9, 0, tzinfo=ZoneInfo("Asia/Shanghai")))
    assert result.startswith(prompt)
    assert "当前北京时间" in result
