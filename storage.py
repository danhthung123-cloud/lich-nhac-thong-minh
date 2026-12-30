"""
Persistent local JSON storage for Lịch Nhắc Thông Minh.
Handles atomic writes, backups, schema normalization, and notification payload extraction
(strictly Feature 1: Weekly Timetable and Feature 3: Deadlines ONLY).
"""

from __future__ import annotations

import copy
import datetime as dt
import json
import os
import secrets
import shutil
import threading
import uuid
from pathlib import Path
from typing import Any, Dict, List

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DATA_FILE = DATA_DIR / "app_data.json"
BACKUP_FILE = DATA_DIR / "app_data.backup.json"

_LOCK = threading.RLock()


def now_iso() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def default_month_key() -> str:
    today = dt.date.today()
    return f"{today.year:04d}-{today.month:02d}"


def build_default_data() -> Dict[str, Any]:
    """Create initial clean data structure with helpful starter examples."""
    today = dt.date.today()
    next_month_date = (today.replace(day=1) + dt.timedelta(days=32)).replace(day=1)
    sample_dl_1 = (today + dt.timedelta(days=3)).strftime("%Y-%m-%d")
    sample_dl_2 = next_month_date.replace(day=min(10, 28)).strftime("%Y-%m-%d")
    mkey = default_month_key()

    return {
        "version": 1,
        "updatedAt": now_iso(),
        # Feature 1: Weekly Timetable (NOTIFICATIONS ENABLED)
        "timetable": [
            {
                "id": new_id("tt"),
                "title": "Lập kế hoạch & kiểm tra công việc sáng",
                "days": [1, 2, 3, 4, 5],  # 1=Thứ 2 .. 6=Thứ 7, 7=Chủ Nhật
                "startTime": "08:00",
                "endTime": "08:30",
                "remindBefore": 0,
                "note": "Rà soát danh sách ưu tiên trong ngày",
                "color": "#4f46e5",
                "enabled": True,
                "createdAt": now_iso(),
            },
            {
                "id": new_id("tt"),
                "title": "Học tập / Làm việc tập trung sâu",
                "days": [1, 2, 3, 4, 5, 6],
                "startTime": "09:00",
                "endTime": "11:30",
                "remindBefore": 5,
                "note": "Tắt thông báo xao nhãng, hoàn thành mục tiêu chính",
                "color": "#0891b2",
                "enabled": True,
                "createdAt": now_iso(),
            },
            {
                "id": new_id("tt"),
                "title": "Tập thể dục / Đọc sách thư giãn",
                "days": [1, 2, 3, 4, 5, 6, 7],
                "startTime": "17:30",
                "endTime": "18:30",
                "remindBefore": 0,
                "note": "Duy trì sức khỏe mỗi ngày",
                "color": "#059669",
                "enabled": True,
                "createdAt": now_iso(),
            },
        ],
        # Feature 2: Monthly Daily Checklists (TRACKING & PIE CHART ONLY — NO NOTIFICATIONS)
        "monthlyChecklists": {
            mkey: {
                "tasks": [
                    {"id": new_id("tk"), "name": "Uống đủ 2 lít nước", "color": "#0284c7"},
                    {"id": new_id("tk"), "name": "Đọc sách 20 phút", "color": "#7c3aed"},
                    {"id": new_id("tk"), "name": "Tập thể dục 30 phút", "color": "#059669"},
                    {"id": new_id("tk"), "name": "Ôn tập kiến thức / ngoại ngữ", "color": "#d97706"},
                ],
                # checks[taskId] = ["01", "02", ...] (2-digit day strings)
                "checks": {},
            }
        },
        # Feature 3: Upcoming Deadlines (NOTIFICATIONS ENABLED)
        "deadlines": [
            {
                "id": new_id("dl"),
                "title": "Nộp báo cáo tiến độ tháng",
                "dueDate": sample_dl_1,
                "dueTime": "17:00",
                "priority": "high",  # high | medium | low
                "note": "Kiểm tra số liệu trước khi gửi",
                "reminders": [1440, 180, 30, 0],  # minutes before dueDateTime
                "enabled": True,
                "completed": False,
                "createdAt": now_iso(),
            },
            {
                "id": new_id("dl"),
                "title": "Hoàn tất kế hoạch tháng tới",
                "dueDate": sample_dl_2,
                "dueTime": "09:00",
                "priority": "medium",
                "note": "Tổng hợp mục tiêu và lịch trình tháng mới",
                "reminders": [4320, 1440, 60, 0],
                "enabled": True,
                "completed": False,
                "createdAt": now_iso(),
            },
        ],
        # Cloud 24/7 Notification Settings
        "settings": {
            "timezone": "Asia/Ho_Chi_Minh",
            "autoSync": True,
            "cloud": {
                "webAppUrl": "",
                "syncSecret": secrets.token_urlsafe(18),
                "lastSyncAt": "",
                "lastSyncStatus": "",
                "lastSyncMessage": "",
            },
            "gmail": {
                "enabled": True,
                "recipientEmail": "",
            },
            "zalo": {
                "enabled": False,
                "botToken": "",
                "chatId": "",
                "apiBaseUrl": "https://bot-api.zaloplatforms.com",
            },
            "webhook": {
                "enabled": False,
                "url": "",
            },
        },
    }


def _deep_merge_defaults(data: Dict[str, Any], defaults: Dict[str, Any]) -> Dict[str, Any]:
    result = copy.deepcopy(defaults)
    for k, v in data.items():
        if isinstance(v, dict) and isinstance(result.get(k), dict) and k != "monthlyChecklists":
            result[k] = _deep_merge_defaults(v, result[k])
        else:
            result[k] = v
    return result


class DataStore:
    def __init__(self, path: Path = DATA_FILE):
        self.path = path
        self.backup_path = path.with_suffix(".backup.json")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._ensure_initialized()

    def _ensure_initialized(self) -> None:
        with _LOCK:
            if not self.path.exists():
                initial = build_default_data()
                self._write_atomic(initial)

    def _write_atomic(self, payload: Dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload["updatedAt"] = now_iso()
        tmp_path = self.path.with_suffix(".tmp.json")
        encoded = json.dumps(payload, ensure_ascii=False, indent=2)
        tmp_path.write_text(encoded, encoding="utf-8")
        if self.path.exists():
            try:
                shutil.copy2(self.path, self.backup_path)
            except OSError:
                pass
        os.replace(tmp_path, self.path)

    def load(self) -> Dict[str, Any]:
        with _LOCK:
            try:
                raw = json.loads(self.path.read_text(encoding="utf-8"))
                if not isinstance(raw, dict):
                    raise ValueError("Invalid root JSON object")
            except Exception:
                if self.backup_path.exists():
                    raw = json.loads(self.backup_path.read_text(encoding="utf-8"))
                else:
                    raw = build_default_data()
                    self._write_atomic(raw)
                    return raw

            defaults = build_default_data()
            # Preserve empty lists/dicts from user data instead of overwriting with starter items
            merged = copy.deepcopy(raw)
            merged.setdefault("version", 1)
            merged.setdefault("timetable", [])
            merged.setdefault("monthlyChecklists", {})
            merged.setdefault("deadlines", [])
            merged["settings"] = _deep_merge_defaults(
                merged.get("settings", {}) if isinstance(merged.get("settings"), dict) else {},
                defaults["settings"],
            )
            if not merged["settings"]["cloud"].get("syncSecret"):
                merged["settings"]["cloud"]["syncSecret"] = secrets.token_urlsafe(18)
                self._write_atomic(merged)
            return merged

    def save(self, data: Dict[str, Any]) -> Dict[str, Any]:
        with _LOCK:
            self._write_atomic(data)
            return data

    def update(self, mutator) -> Dict[str, Any]:
        with _LOCK:
            data = self.load()
            mutator(data)
            self._write_atomic(data)
            return data

    def build_cloud_sync_payload(self, data: Dict[str, Any] | None = None) -> Dict[str, Any]:
        """
        Build the compact payload synced to Google Apps Script 24/7 Cloud.
        IMPORTANT: Strictly includes ONLY Feature 1 (timetable) and Feature 3 (deadlines).
        Feature 2 (monthlyChecklists) is intentionally excluded so it NEVER sends notifications.
        """
        current = data if data is not None else self.load()
        settings = current.get("settings", {})

        timetable_items: List[Dict[str, Any]] = []
        for item in current.get("timetable", []):
            timetable_items.append({
                "id": str(item.get("id", "")),
                "title": str(item.get("title", "")).strip(),
                "days": [int(d) for d in item.get("days", []) if 1 <= int(d) <= 7],
                "startTime": str(item.get("startTime", "")).strip(),
                "endTime": str(item.get("endTime", "")).strip(),
                "remindBefore": max(0, int(item.get("remindBefore", 0) or 0)),
                "note": str(item.get("note", "")).strip(),
                "enabled": bool(item.get("enabled", True)),
            })

        deadline_items: List[Dict[str, Any]] = []
        for dl in current.get("deadlines", []):
            reminders_clean = sorted(
                {max(0, int(r)) for r in dl.get("reminders", [0])},
                reverse=True,
            )
            deadline_items.append({
                "id": str(dl.get("id", "")),
                "title": str(dl.get("title", "")).strip(),
                "dueDate": str(dl.get("dueDate", "")).strip(),
                "dueTime": str(dl.get("dueTime", "09:00")).strip(),
                "priority": str(dl.get("priority", "medium")).strip(),
                "note": str(dl.get("note", "")).strip(),
                "reminders": reminders_clean,
                "enabled": bool(dl.get("enabled", True)),
                "completed": bool(dl.get("completed", False)),
            })

        return {
            "action": "sync",
            "secret": settings.get("cloud", {}).get("syncSecret", ""),
            "timezone": settings.get("timezone", "Asia/Ho_Chi_Minh"),
            "syncedAt": now_iso(),
            "channels": {
                "gmail": {
                    "enabled": bool(settings.get("gmail", {}).get("enabled", True)),
                    "recipientEmail": str(settings.get("gmail", {}).get("recipientEmail", "")).strip(),
                },
                "zalo": {
                    "enabled": bool(settings.get("zalo", {}).get("enabled", False)),
                    "botToken": str(settings.get("zalo", {}).get("botToken", "")).strip(),
                    "chatId": str(settings.get("zalo", {}).get("chatId", "")).strip(),
                    "apiBaseUrl": str(
                        settings.get("zalo", {}).get("apiBaseUrl", "https://bot-api.zaloplatforms.com")
                    ).strip(),
                },
                "webhook": {
                    "enabled": bool(settings.get("webhook", {}).get("enabled", False)),
                    "url": str(settings.get("webhook", {}).get("url", "")).strip(),
                },
            },
            # ONLY Feature 1 & Feature 3 — NEVER Feature 2!
            "timetable": timetable_items,
            "deadlines": deadline_items,
        }
