"""统一的时间上下文：给各条问答链路的 system prompt 注入当前北京时间。

模型本身不知道当前日期，若不注入时间会回答「无法获取实时时间」；
这里在服务端取本地时钟（UTC+8），并明确告诉模型可以直接据此回答。
"""

from datetime import datetime
from zoneinfo import ZoneInfo

BEIJING_TZ = ZoneInfo("Asia/Shanghai")
_WEEKDAYS = "一二三四五六日"


def beijing_now() -> datetime:
    return datetime.now(BEIJING_TZ)


def current_time_context(now: datetime | None = None) -> str:
    current = (now or beijing_now()).astimezone(BEIJING_TZ)
    return (
        f"当前北京时间：{current.strftime('%Y-%m-%d %H:%M:%S')}"
        f"（UTC+8，星期{_WEEKDAYS[current.weekday()]}）。"
        "用户问今天日期、现在几点、星期几等时间问题时，直接依据这个时间简洁回答，"
        "不要声称无法获取实时时间，也不要让用户去查看设备时钟；"
        "「今天 / 明天 / 下周几 / 几小时后」等相对时间都以此为准换算。"
    )


def with_current_time(system_prompt: str, now: datetime | None = None) -> str:
    return f"{system_prompt}\n\n{current_time_context(now)}"
