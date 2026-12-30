"""智能周期调度与中国法定节假日日历的单元测试。"""

from datetime import date, datetime

from app.services.automations import (
    compute_next_run,
    compute_upcoming,
    describe_schedule,
    normalize_weekdays,
    parse_weekdays,
    schedule_error,
    schedule_options,
    automation_to_dict,
)
from app.services.calendar_cn import HolidayCalendar


def test_calendar_official_2026_and_makeup_workdays():
    cal = HolidayCalendar()
    assert cal.is_holiday(date(2026, 1, 1)) and cal.holiday_name(date(2026, 1, 1)) == "元旦"
    assert cal.is_holiday(date(2026, 2, 16)) and cal.holiday_name(date(2026, 2, 16)) == "春节"
    assert cal.is_holiday(date(2026, 10, 1))
    assert not cal.is_workday(date(2026, 10, 1))
    # 调休上班的周末算工作日
    for value in ["2026-01-04", "2026-02-14", "2026-02-28", "2026-05-09", "2026-09-20", "2026-10-10"]:
        day = date.fromisoformat(value)
        assert cal.is_workday(day) and day.weekday() >= 5
        assert cal.detail(day)["type"] == "makeup_workday"
    # 普通周末不是法定节假日
    assert not cal.is_holiday(date(2026, 1, 10)) and not cal.is_workday(date(2026, 1, 10))
    assert cal.describe(date(2026, 1, 10)) == "周末"
    assert cal.is_workday(date(2026, 12, 30))
    groups = cal.upcoming(date(2026, 1, 1), 365)["groups"]
    assert any(row["name"] == "春节" and row["days"] == 9 for row in groups)
    assert any(row["name"] == "国庆节" and row["days"] == 7 for row in groups)


def test_calendar_overrides_take_priority():
    cal = HolidayCalendar({"holidays": ["2026-12-30"], "workdays": ["2026-10-01"]})
    assert cal.is_holiday(date(2026, 12, 30)) and not cal.is_workday(date(2026, 12, 30))
    assert cal.is_workday(date(2026, 10, 1)) and not cal.is_holiday(date(2026, 10, 1))
    assert cal.overrides == {"holidays": ["2026-12-30"], "workdays": ["2026-10-01"]}


def test_workday_schedule_skips_holidays_and_includes_makeup_days():
    cal = HolidayCalendar()
    after = datetime(2026, 9, 30, 20, 0)
    runs = compute_upcoming(
        5, after=after, frequency="workday", time_of_day="19:00",
        weekday=None, day_of_month=None, cal=cal,
    )
    assert [moment.strftime("%Y-%m-%d") for moment in runs] == [
        "2026-10-08", "2026-10-09", "2026-10-10", "2026-10-12", "2026-10-13",
    ]  # 10/1-10/7 国庆跳过；10/10 调休上班照常执行；10/11 周日跳过


def test_holiday_and_holiday_policies():
    cal = HolidayCalendar()
    after = datetime(2026, 9, 30, 10, 0)
    assert compute_next_run("holiday", "09:00", None, None, after, cal=cal) == datetime(2026, 10, 1, 9, 0)
    assert compute_next_run("daily", "09:00", None, None, after, holiday_policy="skip_holiday", cal=cal) == datetime(2026, 10, 8, 9, 0)
    assert compute_next_run("daily", "09:00", None, None, after, holiday_policy="only_holiday", cal=cal) == datetime(2026, 10, 1, 9, 0)
    # 每月 1 号遇国庆连休顺延到 10/8
    assert compute_next_run("monthly", "09:00", None, 1, after, holiday_policy="shift_workday", cal=cal) == datetime(2026, 10, 8, 9, 0)


def test_weekly_multiple_days_and_yearly_leap_year():
    cal = HolidayCalendar()
    after = datetime(2026, 12, 30, 10, 0)  # 周三
    assert compute_next_run("weekly", "19:00", None, None, after, weekdays=[0, 2, 4], cal=cal) == datetime(2026, 12, 30, 19, 0)
    assert compute_next_run("weekly", "19:00", None, None, datetime(2026, 12, 30, 20, 0), weekdays=[0, 2, 4], cal=cal) == datetime(2027, 1, 1, 19, 0)
    assert compute_next_run("yearly", "09:00", None, 29, after, month_of_year=2, cal=cal) == datetime(2027, 2, 28, 9, 0)
    assert compute_next_run("monthly", "08:30", None, 31, after, cal=cal) == datetime(2026, 12, 31, 8, 30)
    assert normalize_weekdays([4, 0, 1, 1, 9]) == "0,1,4"
    assert parse_weekdays("0, 2,4") == [0, 2, 4]


def test_schedule_validation_and_descriptions():
    assert schedule_error("hourly", "09:00", None, None)
    assert schedule_error("yearly", "09:00", None, 1)
    assert schedule_error("monthly", "09:00", None, None)
    assert schedule_error("weekly", "09:00", None, None)
    assert schedule_error("daily", "09:00", None, None, holiday_policy="bad")
    assert schedule_error("workday", "19:00", None, None) == ""
    assert "每个工作日" in describe_schedule("workday", "19:00", None, None)
    assert "仅法定节假日" in describe_schedule("holiday", "09:00", None, None)
    assert "周一、周三" in describe_schedule("weekly", "09:00", None, None, weekdays="0,2")
    assert "每年 2 月 29 日" in describe_schedule("yearly", "09:00", None, 29, month_of_year=2)
    assert "跳过法定节假日" in describe_schedule("daily", "09:00", None, None, holiday_policy="skip_holiday")
    options = schedule_options()
    assert {item["value"] for item in options["frequencies"]} == {"daily", "weekly", "monthly", "yearly", "workday", "holiday"}


def test_automation_to_dict_exposes_schedule_text():
    class Stub:
        id, user_id, title, task = 1, 2, "日报", "汇总"
        frequency, time_of_day = "workday", "19:00"
        weekday, day_of_month = None, None
        weekdays, month_of_year, holiday_policy = "", None, "ignore"
        recipients, enabled = "a@example.com", True
        next_run_at, last_run_at, created_at = datetime(2026, 12, 30, 19, 0), None, datetime(2026, 12, 30, 10, 0)
        last_status, last_result = "", ""

    payload = automation_to_dict(Stub(), "a@example.com")
    assert payload["schedule_text"].startswith("每个工作日 19:00")
    assert payload["next_run_at"] == "2026-12-30T19:00:00+08:00"
    assert payload["next_run_text"] == "2026-12-30 19:00"
