"""中国法定节假日 / 调休工作日日历。

数据来源（按优先级从低到高合并）：
1. 内置 2026 年国务院办公厅《关于 2026 年部分节假日安排的通知》（离线兜底，含调休上班日）；
2. 可选依赖 ``chinese_calendar``（维护 2004-2027 年官方数据，含节假日名与调休）；
3. 管理员在后台维护的覆盖日期 ``calendar_overrides``（存 system_settings），用于补充未来年份或修正特例。

对外统一提供 ``is_workday`` / ``is_holiday`` / ``describe``，调度器据此实现
「每个工作日」「仅节假日」「跳过节假日」「节假日顺延到工作日」等智能周期。
"""

from __future__ import annotations

import json
import logging
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import SystemSetting

logger = logging.getLogger(__name__)

OVERRIDES_KEY = "calendar_overrides"

# 2026 年国务院办公厅通知：https://politics.people.com.cn/n1/2025/1104/c1001-40596715.html
BUILTIN_2026_RANGES: list[tuple[str, str, str]] = [
    ("2026-01-01", "2026-01-03", "元旦"),
    ("2026-02-15", "2026-02-23", "春节"),
    ("2026-04-04", "2026-04-06", "清明节"),
    ("2026-05-01", "2026-05-05", "劳动节"),
    ("2026-06-19", "2026-06-21", "端午节"),
    ("2026-09-25", "2026-09-27", "中秋节"),
    ("2026-10-01", "2026-10-07", "国庆节"),
]
BUILTIN_2026_MAKEUP_WORKDAYS = [
    "2026-01-04",
    "2026-02-14",
    "2026-02-28",
    "2026-05-09",
    "2026-09-20",
    "2026-10-10",
]

HOLIDAY_NAME_EN: dict[str, str] = {
    "New Year's Day": "元旦",
    "Spring Festival": "春节",
    "Tomb-sweeping Day": "清明节",
    "Labour Day": "劳动节",
    "Dragon Boat Festival": "端午节",
    "National Day": "国庆节",
    "Mid-autumn Festival": "中秋节",
    "Anti-Fascist 70th Anniversary Day": "抗战胜利纪念日",
}


def _parse_date(value: str | date | datetime) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value).strip()[:10])
    except (ValueError, TypeError):
        return None


def _date_range(start: str, end: str) -> list[date]:
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    return [first + timedelta(days=offset) for offset in range((last - first).days + 1)]


class HolidayCalendar:
    """合并后的节假日日历（不可变快照）。"""

    def __init__(self, overrides: dict | None = None) -> None:
        raw = overrides if isinstance(overrides, dict) else {}
        self.overrides: dict[str, list[str]] = {
            "holidays": sorted({d for d in (_normalize_list(raw.get("holidays")))}),
            "workdays": sorted({d for d in (_normalize_list(raw.get("workdays")))}),
        }
        self.holidays: dict[date, str] = {}
        self.makeup_workdays: dict[date, str] = {}

        for start, end, name in BUILTIN_2026_RANGES:
            for day in _date_range(start, end):
                self.holidays[day] = name
        for value in BUILTIN_2026_MAKEUP_WORKDAYS:
            day = date.fromisoformat(value)
            self.makeup_workdays[day] = _nearest_holiday_name(day, BUILTIN_2026_RANGES)

        # 库数据补充内置数据未覆盖的年份（直接读官方日期表，避免把普通周末误判为法定节假日）
        try:
            import chinese_calendar.constants as constants

            for day, name in constants.holidays.items():
                self.holidays[day] = HOLIDAY_NAME_EN.get(str(name or ""), str(name or "")) or "法定节假日"
            for day, name in constants.workdays.items():
                self.makeup_workdays[day] = HOLIDAY_NAME_EN.get(str(name or ""), str(name or "")) or "调休上班"
            years = sorted({d.year for d in self.holidays} | {d.year for d in self.makeup_workdays})
            self.library_coverage = f"{years[0]}-{years[-1]}" if years else ""
        except Exception:  # noqa: BLE001 - 可选依赖缺失不能影响启动
            self.library_coverage = ""

        # 管理员覆盖优先级最高
        for value in self.overrides["holidays"]:
            day = date.fromisoformat(value)
            self.holidays[day] = "自定义放假日"
            self.makeup_workdays.pop(day, None)
        for value in self.overrides["workdays"]:
            day = date.fromisoformat(value)
            self.makeup_workdays[day] = "自定义调休上班"
            self.holidays.pop(day, None)

    @property
    def sources(self) -> list[str]:
        items = ["内置 2026 年国务院节假日安排"]
        if self.library_coverage:
            items.append(f"chinese_calendar 官方数据（{self.library_coverage} 年）")
        else:
            items.append("chinese_calendar 未安装（仅使用内置与自定义数据）")
        if self.overrides["holidays"] or self.overrides["workdays"]:
            items.append("后台自定义覆盖日期")
        return items

    def is_holiday(self, day: date | str | datetime) -> bool:
        parsed = _parse_date(day)
        return parsed in self.holidays if parsed else False

    def is_workday(self, day: date | str | datetime) -> bool:
        parsed = _parse_date(day)
        if parsed is None:
            return False
        if parsed in self.makeup_workdays:
            return True
        if parsed in self.holidays:
            return False
        return parsed.weekday() < 5

    def holiday_name(self, day: date | str | datetime) -> str:
        parsed = _parse_date(day)
        return self.holidays.get(parsed, "") if parsed else ""

    def detail(self, day: date | str | datetime) -> dict:
        parsed = _parse_date(day)
        if parsed is None:
            return {"date": "", "type": "unknown", "label": ""}
        if parsed in self.holidays:
            name = self.holidays[parsed]
            return {"date": parsed.isoformat(), "type": "holiday", "label": f"{name}（放假）" if name else "放假日"}
        if parsed in self.makeup_workdays:
            name = self.makeup_workdays[parsed]
            return {"date": parsed.isoformat(), "type": "makeup_workday", "label": f"{name}（调休上班）" if name else "调休上班"}
        return {"date": parsed.isoformat(), "type": "weekend" if parsed.weekday() >= 5 else "workday",
                "label": "周末" if parsed.weekday() >= 5 else "工作日"}

    def describe(self, day: date | str | datetime) -> str:
        return self.detail(day)["label"]

    def next_workday(self, day: date, limit: int = 20) -> date:
        cursor = day
        for _ in range(limit):
            if self.is_workday(cursor):
                return cursor
            cursor += timedelta(days=1)
        return day

    def coverage(self) -> dict:
        years = sorted({d.year for d in self.holidays} | {d.year for d in self.makeup_workdays})
        return {"min_year": years[0] if years else None, "max_year": years[-1] if years else None}

    def upcoming(self, start: date | None = None, days: int = 400) -> dict:
        """返回从 start 起一段时间内的节假日与调休上班日，供后台展示。"""
        first = start or date.today()
        last = first + timedelta(days=days)
        holidays = [
            {"date": day.isoformat(), "name": name, "weekday": WEEKDAY_LABELS[day.weekday()]}
            for day, name in sorted(self.holidays.items())
            if first <= day <= last
        ]
        makeup = [
            {"date": day.isoformat(), "name": name, "weekday": WEEKDAY_LABELS[day.weekday()]}
            for day, name in sorted(self.makeup_workdays.items())
            if first <= day <= last
        ]
        # 按节假日名聚合为连续区间，方便阅读
        groups: list[dict] = []
        for row in holidays:
            current = date.fromisoformat(row["date"])
            if groups and groups[-1]["name"] == row["name"] and date.fromisoformat(groups[-1]["end"]) + timedelta(days=1) == current:
                groups[-1]["end"] = row["date"]
                groups[-1]["days"] += 1
            else:
                groups.append({"name": row["name"], "start": row["date"], "end": row["date"], "days": 1})
        return {"holidays": holidays, "groups": groups, "makeup_workdays": makeup}


WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]


def _normalize_list(raw) -> list[str]:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            raw = [piece.strip() for piece in raw.replace("，", ",").split(",")]
    result: list[str] = []
    if isinstance(raw, list):
        for item in raw:
            parsed = _parse_date(str(item))
            if parsed and parsed.isoformat() not in result:
                result.append(parsed.isoformat())
    return result


def _nearest_holiday_name(day: date, ranges: list[tuple[str, str, str]]) -> str:
    for start, end, name in ranges:
        first, last = date.fromisoformat(start), date.fromisoformat(end)
        if first - timedelta(days=10) <= day <= last + timedelta(days=10):
            return name
    return ""


_calendar = HolidayCalendar()


def get_calendar() -> HolidayCalendar:
    return _calendar


def set_calendar_overrides(overrides: dict | None = None) -> HolidayCalendar:
    global _calendar
    _calendar = HolidayCalendar(overrides)
    return _calendar


async def load_calendar_overrides(db: AsyncSession) -> HolidayCalendar:
    """启动时从 system_settings 装载后台自定义日期。"""
    row = (await db.execute(select(SystemSetting).where(SystemSetting.key == OVERRIDES_KEY))).scalar_one_or_none()
    raw: dict = {}
    if row and row.value:
        try:
            data = json.loads(row.value)
            if isinstance(data, dict):
                raw = data
        except (ValueError, TypeError):
            logger.warning("节假日自定义覆盖配置无法解析，已忽略")
    return set_calendar_overrides(raw)


async def save_calendar_overrides(db: AsyncSession, overrides: dict) -> HolidayCalendar:
    value = json.dumps(
        {
            "holidays": _normalize_list(overrides.get("holidays")),
            "workdays": _normalize_list(overrides.get("workdays")),
        },
        ensure_ascii=False,
    )
    row = (await db.execute(select(SystemSetting).where(SystemSetting.key == OVERRIDES_KEY))).scalar_one_or_none()
    if row is None:
        db.add(SystemSetting(key=OVERRIDES_KEY, value=value))
    else:
        row.value = value
    await db.commit()
    return set_calendar_overrides(json.loads(value))


def calendar_status(today: date | None = None) -> dict:
    """官方日历覆盖情况与过期提醒（覆盖不足 90 天时提示管理员更新）。"""
    cal = get_calendar()
    today = today or date.today()
    known = set(cal.holidays) | set(cal.makeup_workdays)
    if not known:
        return {"last_date": "", "expiry_year": today.year, "remaining_days": 0, "warning": "节假日数据不可用，请在后台补充覆盖日期"}
    last = max(known)
    remaining = (last - today).days
    warning = ""
    if remaining <= 90:
        warning = (
            f"官方节假日数据仅覆盖到 {last.isoformat()}（剩余 {max(remaining, 0)} 天），"
            "请及时更新 chinese-calendar 依赖或在后台「周期任务与节假日 → 日历」补录未来年份的放假与调休日期。"
        )
    return {
        "last_date": last.isoformat(),
        "expiry_year": last.year,
        "remaining_days": remaining,
        "warning": warning,
    }
