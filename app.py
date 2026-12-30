"""
Lịch Nhắc Thông Minh — Desktop App Entry Point & Local API Server.
Launches a native standalone Windows app window (via Edge/Chrome --app mode)
backed by a local Python HTTP server and 24/7 Google Apps Script Cloud sync.
"""

from __future__ import annotations

import argparse
import calendar
import datetime as dt
import json
import mimetypes
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional

from cloud_client import (
    check_cloud_status,
    send_cloud_test,
    sync_to_cloud,
    zalo_get_chat_ids,
    zalo_send_direct_test,
)
from storage import BASE_DIR, DataStore, new_id, now_iso

WEB_DIR = BASE_DIR / "web"
CLOUD_SCRIPT_PATH = BASE_DIR / "cloud" / "google_apps_script.gs"
BROWSER_PROFILE_DIR = BASE_DIR / "runtime_profile"

STORE = DataStore()
_AUTO_SYNC_LOCK = threading.Lock()
_AUTO_SYNC_PENDING = False


def _trigger_auto_sync_async() -> None:
    """Debounced background cloud sync after Feature 1, Feature 3, or Settings edits."""
    data = STORE.load()
    settings = data.get("settings", {})
    if not settings.get("autoSync", True):
        return
    if not (settings.get("cloud", {}).get("webAppUrl") or "").strip():
        return

    global _AUTO_SYNC_PENDING
    with _AUTO_SYNC_LOCK:
        if _AUTO_SYNC_PENDING:
            return
        _AUTO_SYNC_PENDING = True

    def _worker() -> None:
        global _AUTO_SYNC_PENDING
        time.sleep(0.8)
        with _AUTO_SYNC_LOCK:
            _AUTO_SYNC_PENDING = False
        try:
            sync_to_cloud(STORE)
        except Exception:
            pass

    threading.Thread(target=_worker, daemon=True).start()


def _valid_hhmm(value: str) -> bool:
    if not value:
        return False
    return bool(re.match(r"^([01]\d|2[0-3]):[0-5]\d$", value.strip()))


def _valid_date(value: str) -> bool:
    try:
        dt.date.fromisoformat(value.strip())
        return True
    except Exception:
        return False


def _valid_month_key(value: str) -> bool:
    if not re.match(r"^\d{4}-(0[1-9]|1[0-2])$", value or ""):
        return False
    return True


def _ensure_month_bucket(data: Dict[str, Any], month_key: str) -> Dict[str, Any]:
    mc = data.setdefault("monthlyChecklists", {})
    if month_key not in mc or not isinstance(mc[month_key], dict):
        mc[month_key] = {"tasks": [], "checks": {}}
    bucket = mc[month_key]
    bucket.setdefault("tasks", [])
    bucket.setdefault("checks", {})
    return bucket


def _prev_month_key(month_key: str) -> str:
    year, month = map(int, month_key.split("-"))
    if month == 1:
        return f"{year - 1:04d}-12"
    return f"{year:04d}-{month - 1:02d}"


def _sanitize_timetable_payload(body: Dict[str, Any], existing: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    title = str(body.get("title", existing.get("title", "") if existing else "")).strip()
    if not title:
        raise ValueError("Vui lòng nhập tên công việc.")

    start_time = str(body.get("startTime", existing.get("startTime", "") if existing else "")).strip()
    if not _valid_hhmm(start_time):
        raise ValueError("Giờ bắt đầu không hợp lệ (định dạng HH:MM, ví dụ 08:30).")

    end_time = str(body.get("endTime", existing.get("endTime", "") if existing else "")).strip()
    if end_time and not _valid_hhmm(end_time):
        raise ValueError("Giờ kết thúc không hợp lệ (định dạng HH:MM).")

    raw_days = body.get("days", existing.get("days", []) if existing else [])
    days = sorted({int(d) for d in raw_days if str(d).isdigit() and 1 <= int(d) <= 7})
    if not days:
        raise ValueError("Vui lòng chọn ít nhất một ngày trong tuần (T2–CN).")

    remind_before = int(body.get("remindBefore", existing.get("remindBefore", 0) if existing else 0) or 0)
    if remind_before < 0 or remind_before > 1440:
        raise ValueError("Thời gian nhắc trước phải nằm trong khoảng 0–1440 phút.")

    note = str(body.get("note", existing.get("note", "") if existing else "")).strip()
    color = str(body.get("color", existing.get("color", "#4f46e5") if existing else "#4f46e5")).strip() or "#4f46e5"
    enabled = bool(body.get("enabled", existing.get("enabled", True) if existing else True))

    return {
        "id": existing["id"] if existing else new_id("tt"),
        "title": title,
        "days": days,
        "startTime": start_time,
        "endTime": end_time,
        "remindBefore": remind_before,
        "note": note,
        "color": color,
        "enabled": enabled,
        "createdAt": existing.get("createdAt", now_iso()) if existing else now_iso(),
    }


def _sanitize_deadline_payload(body: Dict[str, Any], existing: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    title = str(body.get("title", existing.get("title", "") if existing else "")).strip()
    if not title:
        raise ValueError("Vui lòng nhập tên deadline.")

    due_date = str(body.get("dueDate", existing.get("dueDate", "") if existing else "")).strip()
    if not _valid_date(due_date):
        raise ValueError("Ngày deadline không hợp lệ (YYYY-MM-DD).")

    due_time = str(body.get("dueTime", existing.get("dueTime", "09:00") if existing else "09:00")).strip()
    if not _valid_hhmm(due_time):
        raise ValueError("Giờ deadline không hợp lệ (HH:MM).")

    priority = str(body.get("priority", existing.get("priority", "medium") if existing else "medium")).strip().lower()
    if priority not in {"high", "medium", "low"}:
        priority = "medium"

    raw_rem = body.get("reminders", existing.get("reminders", [1440, 60, 0]) if existing else [1440, 60, 0])
    if not isinstance(raw_rem, list):
        raw_rem = [0]
    reminders = sorted({max(0, min(43200, int(x))) for x in raw_rem if str(x).lstrip("-").isdigit()}, reverse=True)
    if not reminders:
        reminders = [0]

    note = str(body.get("note", existing.get("note", "") if existing else "")).strip()
    enabled = bool(body.get("enabled", existing.get("enabled", True) if existing else True))
    completed = bool(body.get("completed", existing.get("completed", False) if existing else False))

    return {
        "id": existing["id"] if existing else new_id("dl"),
        "title": title,
        "dueDate": due_date,
        "dueTime": due_time,
        "priority": priority,
        "note": note,
        "reminders": reminders,
        "enabled": enabled,
        "completed": completed,
        "createdAt": existing.get("createdAt", now_iso()) if existing else now_iso(),
    }


class AppRequestHandler(BaseHTTPRequestHandler):
    server_version = "LichNhacThongMinh/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep console clean unless verbose env var is set
        if os.environ.get("LNT_VERBOSE"):
            super().log_message(format, *args)

    def _send_json(self, payload: Dict[str, Any], status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        if not raw:
            return {}
        parsed = json.loads(raw.decode("utf-8"))
        if not isinstance(parsed, dict):
            raise ValueError("Payload JSON phải là một object.")
        return parsed

    def _serve_static(self, rel_path: str) -> None:
        clean = rel_path.lstrip("/") or "index.html"
        target = (WEB_DIR / clean).resolve()
        if not str(target).startswith(str(WEB_DIR.resolve())) or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Not Found")
            return
        mime, _ = mimetypes.guess_type(str(target))
        if target.suffix == ".js":
            mime = "application/javascript; charset=utf-8"
        elif target.suffix == ".css":
            mime = "text/css; charset=utf-8"
        elif target.suffix == ".html":
            mime = "text/html; charset=utf-8"
        elif target.suffix == ".svg":
            mime = "image/svg+xml"
        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/state":
            state = STORE.load()
            today = dt.date.today()
            self._send_json({
                "ok": True,
                "data": state,
                "meta": {
                    "today": today.isoformat(),
                    "currentMonth": f"{today.year:04d}-{today.month:02d}",
                    "appVersion": "1.0.0",
                },
            })
            return

        if path == "/api/cloud/script":
            state = STORE.load()
            secret = state.get("settings", {}).get("cloud", {}).get("syncSecret", "")
            if not CLOUD_SCRIPT_PATH.exists():
                self._send_json({"ok": False, "error": "Không tìm thấy tệp mẫu Google Apps Script."}, HTTPStatus.NOT_FOUND)
                return
            script_text = CLOUD_SCRIPT_PATH.read_text(encoding="utf-8")
            script_text = script_text.replace("__SYNC_SECRET__", secret.replace("\\", "\\\\").replace('"', '\\"'))
            self._send_json({"ok": True, "script": script_text, "secret": secret})
            return

        if path == "/api/export":
            state = STORE.load()
            encoded = json.dumps(state, ensure_ascii=False, indent=2).encode("utf-8")
            filename = f"lich-nhac-backup-{dt.date.today().isoformat()}.json"
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)
            return

        if path == "/api/health":
            self._send_json({"ok": True, "time": now_iso()})
            return

        self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Dữ liệu gửi lên không hợp lệ: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        try:
            # --- FEATURE 1: WEEKLY TIMETABLE ---
            if path == "/api/timetable":
                item = _sanitize_timetable_payload(body)

                def _add(d: Dict[str, Any]) -> None:
                    d.setdefault("timetable", []).append(item)

                state = STORE.update(_add)
                _trigger_auto_sync_async()
                self._send_json({"ok": True, "item": item, "data": state}, HTTPStatus.CREATED)
                return

            if path == "/api/timetable/bulk":
                raw_items = body.get("items", [])
                if not isinstance(raw_items, list) or not raw_items:
                    raise ValueError("Danh sách nhập nhanh đang trống.")
                created: List[Dict[str, Any]] = []
                for entry in raw_items:
                    created.append(_sanitize_timetable_payload(entry))

                def _add_many(d: Dict[str, Any]) -> None:
                    d.setdefault("timetable", []).extend(created)

                state = STORE.update(_add_many)
                _trigger_auto_sync_async()
                self._send_json({"ok": True, "added": len(created), "data": state}, HTTPStatus.CREATED)
                return

            # --- FEATURE 2: MONTHLY DAILY CHECKLIST (NO NOTIFICATIONS) ---
            m_add_task = re.match(r"^/api/monthly/([^/]+)/tasks$", path)
            if m_add_task:
                mkey = m_add_task.group(1)
                if not _valid_month_key(mkey):
                    raise ValueError("Mã tháng không hợp lệ (YYYY-MM).")
                name = str(body.get("name", "")).strip()
                if not name:
                    raise ValueError("Vui lòng nhập tên công việc hàng ngày.")
                color = str(body.get("color", "#4f46e5")).strip() or "#4f46e5"
                task = {"id": new_id("tk"), "name": name, "color": color}

                def _add_tk(d: Dict[str, Any]) -> None:
                    bucket = _ensure_month_bucket(d, mkey)
                    bucket["tasks"].append(task)

                state = STORE.update(_add_tk)
                # Intentionally NO cloud notification sync for Feature 2!
                self._send_json({"ok": True, "task": task, "data": state}, HTTPStatus.CREATED)
                return

            m_toggle = re.match(r"^/api/monthly/([^/]+)/toggle$", path)
            if m_toggle:
                mkey = m_toggle.group(1)
                if not _valid_month_key(mkey):
                    raise ValueError("Mã tháng không hợp lệ.")
                task_id = str(body.get("taskId", "")).strip()
                day_num = int(body.get("day", 0))
                year, month = map(int, mkey.split("-"))
                max_day = calendar.monthrange(year, month)[1]
                if not task_id or day_num < 1 or day_num > max_day:
                    raise ValueError("Thông tin công việc hoặc ngày không hợp lệ.")
                day_str = f"{day_num:02d}"
                explicit_checked = body.get("checked")

                def _toggle(d: Dict[str, Any]) -> None:
                    bucket = _ensure_month_bucket(d, mkey)
                    cur = set(bucket["checks"].get(task_id, []))
                    if explicit_checked is None:
                        if day_str in cur:
                            cur.remove(day_str)
                        else:
                            cur.add(day_str)
                    elif explicit_checked:
                        cur.add(day_str)
                    else:
                        cur.discard(day_str)
                    bucket["checks"][task_id] = sorted(cur)

                state = STORE.update(_toggle)
                self._send_json({"ok": True, "data": state})
                return

            m_copy_prev = re.match(r"^/api/monthly/([^/]+)/copy-previous$", path)
            if m_copy_prev:
                mkey = m_copy_prev.group(1)
                if not _valid_month_key(mkey):
                    raise ValueError("Mã tháng không hợp lệ.")
                prev_key = _prev_month_key(mkey)
                copied_count = 0

                def _copy(d: Dict[str, Any]) -> None:
                    nonlocal copied_count
                    prev_bucket = d.get("monthlyChecklists", {}).get(prev_key)
                    if not prev_bucket or not prev_bucket.get("tasks"):
                        # Fallback: find nearest existing month with tasks
                        existing_months = sorted(
                            [k for k, v in d.get("monthlyChecklists", {}).items() if v.get("tasks")],
                            reverse=True,
                        )
                        prev_bucket = d["monthlyChecklists"][existing_months[0]] if existing_months else None
                    if not prev_bucket or not prev_bucket.get("tasks"):
                        raise ValueError("Chưa có tháng nào khác có danh sách công việc để sao chép.")

                    target = _ensure_month_bucket(d, mkey)
                    existing_names = {t["name"].strip().lower() for t in target["tasks"]}
                    for t in prev_bucket["tasks"]:
                        if t["name"].strip().lower() not in existing_names:
                            target["tasks"].append({
                                "id": new_id("tk"),
                                "name": t["name"],
                                "color": t.get("color", "#4f46e5"),
                            })
                            copied_count += 1

                state = STORE.update(_copy)
                self._send_json({"ok": True, "copied": copied_count, "data": state})
                return

            # --- FEATURE 3: DEADLINES ---
            if path == "/api/deadlines":
                dl = _sanitize_deadline_payload(body)

                def _add_dl(d: Dict[str, Any]) -> None:
                    d.setdefault("deadlines", []).append(dl)

                state = STORE.update(_add_dl)
                _trigger_auto_sync_async()
                self._send_json({"ok": True, "item": dl, "data": state}, HTTPStatus.CREATED)
                return

            # --- CLOUD & ZALO ACTIONS ---
            if path == "/api/cloud/sync":
                result = sync_to_cloud(STORE)
                result["data"] = STORE.load()
                self._send_json(result, HTTPStatus.OK if result.get("ok") else HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/cloud/status":
                result = check_cloud_status(STORE)
                self._send_json(result, HTTPStatus.OK if result.get("ok") else HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/cloud/test":
                result = send_cloud_test(STORE)
                self._send_json(result, HTTPStatus.OK if result.get("ok") else HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/cloud/regenerate-secret":
                new_sec = secrets.token_urlsafe(18)

                def _regen(d: Dict[str, Any]) -> None:
                    d.setdefault("settings", {}).setdefault("cloud", {})["syncSecret"] = new_sec

                state = STORE.update(_regen)
                self._send_json({"ok": True, "secret": new_sec, "data": state})
                return

            if path == "/api/zalo/get-chat-id":
                state = STORE.load()
                zalo_cfg = state.get("settings", {}).get("zalo", {})
                token = str(body.get("botToken", zalo_cfg.get("botToken", ""))).strip()
                base_url = str(
                    body.get("apiBaseUrl", zalo_cfg.get("apiBaseUrl", "https://bot-api.zaloplatforms.com"))
                ).strip()
                result = zalo_get_chat_ids(token, base_url)
                self._send_json(result, HTTPStatus.OK if result.get("ok") else HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/zalo/test":
                state = STORE.load()
                zalo_cfg = state.get("settings", {}).get("zalo", {})
                token = str(body.get("botToken", zalo_cfg.get("botToken", ""))).strip()
                chat_id = str(body.get("chatId", zalo_cfg.get("chatId", ""))).strip()
                base_url = str(
                    body.get("apiBaseUrl", zalo_cfg.get("apiBaseUrl", "https://bot-api.zaloplatforms.com"))
                ).strip()
                result = zalo_send_direct_test(token, chat_id, base_url)
                self._send_json(result, HTTPStatus.OK if result.get("ok") else HTTPStatus.BAD_REQUEST)
                return

            # --- BACKUP IMPORT ---
            if path == "/api/import":
                imported = body.get("data")
                if not isinstance(imported, dict):
                    raise ValueError("File sao lưu không hợp lệ.")
                for req_key in ("timetable", "monthlyChecklists", "deadlines"):
                    if req_key not in imported:
                        raise ValueError(f"Thiếu trường '{req_key}' trong file sao lưu.")
                # Preserve existing secret if backup doesn't include settings
                current = STORE.load()
                if "settings" not in imported:
                    imported["settings"] = current["settings"]
                STORE.save(imported)
                state = STORE.load()
                _trigger_auto_sync_async()
                self._send_json({"ok": True, "data": state})
                return

            if path == "/api/heartbeat":
                self._send_json({"ok": True})
                return

            self._send_json({"ok": False, "error": "Endpoint không tồn tại."}, HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_REQUEST)
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Lỗi máy chủ cục bộ: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Dữ liệu không hợp lệ: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        try:
            # Update Timetable Item
            m_tt = re.match(r"^/api/timetable/([^/]+)$", path)
            if m_tt:
                item_id = m_tt.group(1)
                updated_item: Dict[str, Any] = {}

                def _upd(d: Dict[str, Any]) -> None:
                    nonlocal updated_item
                    items = d.get("timetable", [])
                    for idx, it in enumerate(items):
                        if it.get("id") == item_id:
                            updated_item = _sanitize_timetable_payload(body, it)
                            items[idx] = updated_item
                            return
                    raise KeyError("Không tìm thấy mục thời khóa biểu.")

                state = STORE.update(_upd)
                _trigger_auto_sync_async()
                self._send_json({"ok": True, "item": updated_item, "data": state})
                return

            # Update Monthly Task
            m_tk = re.match(r"^/api/monthly/([^/]+)/tasks/([^/]+)$", path)
            if m_tk:
                mkey, task_id = m_tk.group(1), m_tk.group(2)
                if not _valid_month_key(mkey):
                    raise ValueError("Mã tháng không hợp lệ.")
                new_name = str(body.get("name", "")).strip()
                new_color = str(body.get("color", "")).strip()

                def _upd_tk(d: Dict[str, Any]) -> None:
                    bucket = _ensure_month_bucket(d, mkey)
                    for tk in bucket["tasks"]:
                        if tk.get("id") == task_id:
                            if new_name:
                                tk["name"] = new_name
                            if new_color:
                                tk["color"] = new_color
                            return
                    raise KeyError("Không tìm thấy công việc trong tháng này.")

                state = STORE.update(_upd_tk)
                self._send_json({"ok": True, "data": state})
                return

            # Update Deadline
            m_dl = re.match(r"^/api/deadlines/([^/]+)$", path)
            if m_dl:
                dl_id = m_dl.group(1)
                updated_dl: Dict[str, Any] = {}

                def _upd_dl(d: Dict[str, Any]) -> None:
                    nonlocal updated_dl
                    items = d.get("deadlines", [])
                    for idx, it in enumerate(items):
                        if it.get("id") == dl_id:
                            updated_dl = _sanitize_deadline_payload(body, it)
                            items[idx] = updated_dl
                            return
                    raise KeyError("Không tìm thấy deadline.")

                state = STORE.update(_upd_dl)
                _trigger_auto_sync_async()
                self._send_json({"ok": True, "item": updated_dl, "data": state})
                return

            # Update Settings
            if path == "/api/settings":
                def _upd_settings(d: Dict[str, Any]) -> None:
                    s = d.setdefault("settings", {})
                    if "timezone" in body:
                        s["timezone"] = str(body["timezone"]).strip() or "Asia/Ho_Chi_Minh"
                    if "autoSync" in body:
                        s["autoSync"] = bool(body["autoSync"])
                    if isinstance(body.get("cloud"), dict):
                        c = s.setdefault("cloud", {})
                        if "webAppUrl" in body["cloud"]:
                            c["webAppUrl"] = str(body["cloud"]["webAppUrl"]).strip()
                        if "syncSecret" in body["cloud"] and str(body["cloud"]["syncSecret"]).strip():
                            c["syncSecret"] = str(body["cloud"]["syncSecret"]).strip()
                    if isinstance(body.get("gmail"), dict):
                        g = s.setdefault("gmail", {})
                        if "enabled" in body["gmail"]:
                            g["enabled"] = bool(body["gmail"]["enabled"])
                        if "recipientEmail" in body["gmail"]:
                            g["recipientEmail"] = str(body["gmail"]["recipientEmail"]).strip()
                    if isinstance(body.get("zalo"), dict):
                        z = s.setdefault("zalo", {})
                        if "enabled" in body["zalo"]:
                            z["enabled"] = bool(body["zalo"]["enabled"])
                        if "botToken" in body["zalo"]:
                            z["botToken"] = str(body["zalo"]["botToken"]).strip()
                        if "chatId" in body["zalo"]:
                            z["chatId"] = str(body["zalo"]["chatId"]).strip()
                        if "apiBaseUrl" in body["zalo"]:
                            z["apiBaseUrl"] = str(body["zalo"]["apiBaseUrl"]).strip() or "https://bot-api.zaloplatforms.com"
                    if isinstance(body.get("webhook"), dict):
                        w = s.setdefault("webhook", {})
                        if "enabled" in body["webhook"]:
                            w["enabled"] = bool(body["webhook"]["enabled"])
                        if "url" in body["webhook"]:
                            w["url"] = str(body["webhook"]["url"]).strip()

                state = STORE.update(_upd_settings)
                self._send_json({"ok": True, "data": state})
                return

            self._send_json({"ok": False, "error": "Endpoint không tồn tại."}, HTTPStatus.NOT_FOUND)
        except KeyError as exc:
            self._send_json({"ok": False, "error": str(exc).strip("'")}, HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_REQUEST)
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Lỗi cập nhật: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        try:
            m_tt = re.match(r"^/api/timetable/([^/]+)$", path)
            if m_tt:
                item_id = m_tt.group(1)

                def _del_tt(d: Dict[str, Any]) -> None:
                    before = len(d.get("timetable", []))
                    d["timetable"] = [x for x in d.get("timetable", []) if x.get("id") != item_id]
                    if len(d["timetable"]) == before:
                        raise KeyError("Không tìm thấy mục thời khóa biểu.")

                state = STORE.update(_del_tt)
                _trigger_auto_sync_async()
                self._send_json({"ok": True, "data": state})
                return

            m_tk = re.match(r"^/api/monthly/([^/]+)/tasks/([^/]+)$", path)
            if m_tk:
                mkey, task_id = m_tk.group(1), m_tk.group(2)

                def _del_tk(d: Dict[str, Any]) -> None:
                    bucket = _ensure_month_bucket(d, mkey)
                    before = len(bucket["tasks"])
                    bucket["tasks"] = [t for t in bucket["tasks"] if t.get("id") != task_id]
                    bucket["checks"].pop(task_id, None)
                    if len(bucket["tasks"]) == before:
                        raise KeyError("Không tìm thấy công việc cần xóa.")

                state = STORE.update(_del_tk)
                self._send_json({"ok": True, "data": state})
                return

            m_dl = re.match(r"^/api/deadlines/([^/]+)$", path)
            if m_dl:
                dl_id = m_dl.group(1)

                def _del_dl(d: Dict[str, Any]) -> None:
                    before = len(d.get("deadlines", []))
                    d["deadlines"] = [x for x in d.get("deadlines", []) if x.get("id") != dl_id]
                    if len(d["deadlines"]) == before:
                        raise KeyError("Không tìm thấy deadline cần xóa.")

                state = STORE.update(_del_dl)
                _trigger_auto_sync_async()
                self._send_json({"ok": True, "data": state})
                return

            self._send_json({"ok": False, "error": "Endpoint không tồn tại."}, HTTPStatus.NOT_FOUND)
        except KeyError as exc:
            self._send_json({"ok": False, "error": str(exc).strip("'")}, HTTPStatus.NOT_FOUND)
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Lỗi xóa dữ liệu: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)


def _find_free_port(preferred: int = 18765) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(("127.0.0.1", preferred)) != 0:
            return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _find_chromium_browser() -> Optional[str]:
    """Locate Microsoft Edge or Google Chrome for native standalone --app window mode."""
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"),
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    for cmd in ("msedge", "chrome", "google-chrome", "chromium"):
        found = shutil.which(cmd)
        if found:
            return found
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Lịch Nhắc Thông Minh — Desktop App")
    parser.add_argument("--port", type=int, default=0, help="Cổng HTTP cục bộ (0 = tự chọn)")
    parser.add_argument("--no-browser", action="store_true", help="Chỉ chạy server cục bộ, không tự mở cửa sổ")
    args = parser.parse_args()

    port = args.port if args.port > 0 else _find_free_port(18765)
    server = ThreadingHTTPServer(("127.0.0.1", port), AppRequestHandler)
    url = f"http://127.0.0.1:{port}"

    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    if args.no_browser:
        print(f"Lich Nhac Thong Minh dang chay tai: {url}")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            server.shutdown()
            server.server_close()
        return

    browser_exe = _find_chromium_browser()
    if browser_exe:
        BROWSER_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
        cmd = [
            browser_exe,
            f"--app={url}",
            "--window-size=1380,880",
            f"--user-data-dir={BROWSER_PROFILE_DIR}",
            "--no-first-run",
            "--no-default-browser-check",
        ]
        try:
            proc = subprocess.Popen(cmd)
            proc.wait()
        except KeyboardInterrupt:
            pass
        finally:
            server.shutdown()
            server.server_close()
    else:
        webbrowser.open(url)
        print(f"Dang mo trinh duyet mac dinh tai {url}. Nhan Ctrl+C de thoat.")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
