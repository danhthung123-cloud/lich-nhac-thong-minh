"""
Cloud Sync & Notification helper client.
Communicates with the user's 24/7 Google Apps Script Web App and Zalo Bot API.
"""

from __future__ import annotations

import json
from typing import Any, Dict, List, Tuple

import requests

from storage import DataStore, now_iso

DEFAULT_TIMEOUT = 25


def _parse_gas_response(resp: requests.Response) -> Tuple[bool, Dict[str, Any], str]:
    """Parse response from Google Apps Script Web App with clear Vietnamese diagnostics."""
    content_type = (resp.headers.get("Content-Type") or "").lower()
    text = resp.text or ""

    if resp.status_code >= 400:
        if resp.status_code == 401 or resp.status_code == 403:
            return (
                False,
                {},
                "Không có quyền truy cập Web App. Hãy vào Google Apps Script -> Deploy -> Manage deployments và chọn 'Who has access: Anyone (Bất kỳ ai)'.",
            )
        if resp.status_code == 404:
            return (
                False,
                {},
                "Không tìm thấy đường dẫn Web App (404). Hãy kiểm tra lại URL kết thúc bằng /exec.",
            )
        return False, {}, f"Máy chủ Google trả về lỗi HTTP {resp.status_code}."

    if "text/html" in content_type or text.lstrip().startswith("<!DOCTYPE") or text.lstrip().startswith("<html"):
        if "accounts.google.com" in resp.url or "Sign in" in text or "ServiceLogin" in text:
            return (
                False,
                {},
                "Google yêu cầu đăng nhập do quyền truy cập Web App chưa mở. Hãy triển khai lại và chọn 'Who has access: Anyone (Bất kỳ ai)'.",
            )
        if "Script function not found: doPost" in text:
            return (
                False,
                {},
                "Script chưa có hàm doPost. Hãy sao chép toàn bộ mã Google Apps Script trong ứng dụng và triển khai phiên bản mới (New version).",
            )
        return (
            False,
            {},
            "Google Apps Script trả về trang HTML thay vì JSON. Hãy kiểm tra lại URL (/exec) và đảm bảo đã Deploy dưới dạng Web app (Anyone).",
        )

    try:
        parsed = resp.json()
        if not isinstance(parsed, dict):
            return False, {}, "Phản hồi từ Cloud không đúng định dạng JSON."
    except Exception:
        return False, {}, f"Không thể đọc phản hồi JSON từ Cloud: {text[:180]}"

    if parsed.get("ok"):
        return True, parsed, str(parsed.get("message") or "Thành công")
    return False, parsed, str(parsed.get("error") or parsed.get("message") or "Lỗi không xác định từ Cloud")


def _validate_webapp_url(url: str) -> Tuple[bool, str]:
    clean = (url or "").strip()
    if not clean:
        return False, "Chưa nhập đường dẫn Google Apps Script Web App URL."
    if not clean.startswith("https://"):
        return False, "Web App URL phải bắt đầu bằng https://"
    if "/edit" in clean and "/exec" not in clean:
        return (
            False,
            "Bạn đang dán link trình soạn thảo (/edit). Hãy bấm Deploy -> New deployment -> Web app rồi dán link kết thúc bằng /exec.",
        )
    return True, clean


def sync_to_cloud(store: DataStore) -> Dict[str, Any]:
    """Push Feature 1 (Timetable), Feature 3 (Deadlines), and notification channels to GAS."""
    data = store.load()
    cloud_cfg = data.get("settings", {}).get("cloud", {})
    valid, url_or_err = _validate_webapp_url(cloud_cfg.get("webAppUrl", ""))

    if not valid:
        _record_sync_status(store, "error", url_or_err)
        return {"ok": False, "error": url_or_err}

    payload = store.build_cloud_sync_payload(data)

    try:
        resp = requests.post(
            url_or_err,
            json=payload,
            timeout=DEFAULT_TIMEOUT,
            allow_redirects=True,
        )
        ok, parsed, msg = _parse_gas_response(resp)
        if ok:
            summary = (
                f"Đã đồng bộ {len(payload['timetable'])} lịch tuần & "
                f"{len(payload['deadlines'])} deadline lên Cloud 24/7."
            )
            _record_sync_status(store, "ok", summary)
            return {"ok": True, "message": summary, "cloud": parsed}
        _record_sync_status(store, "error", msg)
        return {"ok": False, "error": msg, "cloud": parsed}
    except requests.exceptions.Timeout:
        err = "Quá thời gian kết nối tới Google Apps Script. Vui lòng thử lại."
        _record_sync_status(store, "error", err)
        return {"ok": False, "error": err}
    except requests.exceptions.RequestException as exc:
        err = f"Lỗi kết nối mạng khi đồng bộ Cloud: {exc}"
        _record_sync_status(store, "error", err)
        return {"ok": False, "error": err}


def _record_sync_status(store: DataStore, status: str, message: str) -> None:
    def _mutate(d: Dict[str, Any]) -> None:
        cloud = d.setdefault("settings", {}).setdefault("cloud", {})
        cloud["lastSyncAt"] = now_iso()
        cloud["lastSyncStatus"] = status
        cloud["lastSyncMessage"] = message

    store.update(_mutate)


def check_cloud_status(store: DataStore) -> Dict[str, Any]:
    """Query Google Apps Script health, trigger state, and remaining Gmail quota."""
    data = store.load()
    cloud_cfg = data.get("settings", {}).get("cloud", {})
    valid, url_or_err = _validate_webapp_url(cloud_cfg.get("webAppUrl", ""))
    if not valid:
        return {"ok": False, "error": url_or_err}

    payload = {
        "action": "status",
        "secret": cloud_cfg.get("syncSecret", ""),
    }
    try:
        resp = requests.post(url_or_err, json=payload, timeout=DEFAULT_TIMEOUT, allow_redirects=True)
        ok, parsed, msg = _parse_gas_response(resp)
        if ok:
            return {"ok": True, "message": msg, "cloud": parsed}
        return {"ok": False, "error": msg, "cloud": parsed}
    except requests.exceptions.RequestException as exc:
        return {"ok": False, "error": f"Không kết nối được tới Cloud: {exc}"}


def send_cloud_test(store: DataStore) -> Dict[str, Any]:
    """Trigger a test Gmail + Zalo notification directly from Google Apps Script 24/7 Cloud."""
    data = store.load()
    cloud_cfg = data.get("settings", {}).get("cloud", {})
    valid, url_or_err = _validate_webapp_url(cloud_cfg.get("webAppUrl", ""))
    if not valid:
        return {"ok": False, "error": url_or_err}

    sync_payload = store.build_cloud_sync_payload(data)
    payload = {
        "action": "test",
        "secret": cloud_cfg.get("syncSecret", ""),
        "timezone": sync_payload["timezone"],
        "channels": sync_payload["channels"],
    }
    try:
        resp = requests.post(url_or_err, json=payload, timeout=DEFAULT_TIMEOUT, allow_redirects=True)
        ok, parsed, msg = _parse_gas_response(resp)
        if ok:
            return {"ok": True, "message": msg, "cloud": parsed}
        return {"ok": False, "error": msg, "cloud": parsed}
    except requests.exceptions.RequestException as exc:
        return {"ok": False, "error": f"Lỗi khi gửi kiểm tra từ Cloud: {exc}"}


import re


def normalize_zalo_token(raw_token: str) -> str:
    """Clean whitespace, accidental 'bot' prefix, or pasted endpoint URL around a Zalo Bot Token."""
    token = (raw_token or "").strip()
    if not token:
        return ""
    # If user pasted full URL like https://bot-api.zaloplatforms.com/bot123:abc/sendMessage
    m_url = re.search(r"/bot([A-Za-z0-9_:-]+)(?:/|$)", token)
    if m_url:
        token = m_url.group(1)
    # If user copied "bot123456:abcdef" instead of "123456:abcdef"
    if re.match(r"^bot\d+:", token, flags=re.IGNORECASE):
        token = token[3:]
    return token.strip()


def _extract_zalo_chats_from_result(result_obj: Any) -> List[Dict[str, str]]:
    """
    Zalo Bot API getUpdates may return a single update dict OR a list of update dicts.
    Handle all common response shapes defensively.
    """
    items = result_obj if isinstance(result_obj, list) else ([result_obj] if isinstance(result_obj, dict) else [])
    seen = set()
    chats: List[Dict[str, str]] = []

    for item in items:
        if not isinstance(item, dict):
            continue
        msg = item.get("message") if isinstance(item.get("message"), dict) else item
        chat = msg.get("chat") if isinstance(msg.get("chat"), dict) else (item.get("chat") if isinstance(item.get("chat"), dict) else {})
        sender = (
            msg.get("from") if isinstance(msg.get("from"), dict)
            else (msg.get("sender") if isinstance(msg.get("sender"), dict)
                  else (item.get("from") if isinstance(item.get("from"), dict)
                        else (item.get("sender") if isinstance(item.get("sender"), dict) else {})))
        )

        chat_id = (
            chat.get("id")
            or msg.get("chat_id")
            or sender.get("id")
            or item.get("chat_id")
            or item.get("user_id")
            or msg.get("user_id")
            or ""
        )
        chat_id = str(chat_id).strip()
        if not chat_id or chat_id in seen:
            continue
        seen.add(chat_id)

        name = (
            sender.get("display_name")
            or sender.get("name")
            or sender.get("first_name")
            or chat.get("title")
            or chat.get("name")
            or "Người dùng Zalo"
        )
        text = str(msg.get("text") or item.get("text") or "").strip()
        chats.append({"chatId": chat_id, "name": str(name), "lastText": text})

    return chats


def _zalo_post(url: str, payload: Dict[str, Any] | None = None, timeout: float = 15.0) -> Tuple[int, Dict[str, Any], str]:
    resp = requests.post(url, json=payload if payload is not None else {}, timeout=timeout)
    raw_text = resp.text or ""
    try:
        body = resp.json()
        if not isinstance(body, dict):
            body = {"raw": body}
    except Exception:
        body = {}
    return resp.status_code, body, raw_text


def zalo_get_chat_ids(bot_token: str, api_base_url: str = "https://bot-api.zaloplatforms.com") -> Dict[str, Any]:
    """
    Discover Zalo chat_id reliably using:
    1) Token normalization + getMe check (verifies token & finds working base URL)
    2) deleteWebhook (clears any webhook that would block getUpdates)
    3) Live long-polling getUpdates (timeout=25s) so user can send 'Hi' while app listens
    """
    token = normalize_zalo_token(bot_token)
    if not token:
        return {"ok": False, "error": "Vui lòng dán Zalo Bot Token trước khi bấm lấy Chat ID."}

    primary_base = (api_base_url or "https://bot-api.zaloplatforms.com").strip().rstrip("/")
    alt_base = (
        "https://bot-api.zapps.me"
        if "zaloplatforms.com" in primary_base
        else "https://bot-api.zaloplatforms.com"
    )

    # Step 1: Verify Bot Token via getMe (and auto-fallback endpoint if needed)
    active_base = primary_base
    bot_name = ""
    try:
        code, me_body, me_raw = _zalo_post(f"{primary_base}/bot{token}/getMe", {}, timeout=12)
        if not (code == 200 and me_body.get("ok")):
            alt_code, alt_body, _ = _zalo_post(f"{alt_base}/bot{token}/getMe", {}, timeout=12)
            if alt_code == 200 and alt_body.get("ok"):
                active_base = alt_base
                code, me_body = alt_code, alt_body
        if code == 200 and me_body.get("ok"):
            res_me = me_body.get("result") if isinstance(me_body.get("result"), dict) else {}
            bot_name = str(res_me.get("account_name") or res_me.get("name") or res_me.get("display_name") or "")
        elif code in (401, 403, 404) or (me_body and me_body.get("ok") is False):
            desc = me_body.get("description") or me_body.get("message") or me_raw[:200] or f"HTTP {code}"
            return {
                "ok": False,
                "error": f"Bot Token không hợp lệ hoặc chưa kích hoạt (getMe lỗi {code}: {desc}). Hãy kiểm tra lại Bot Token từ Zalo Bot Manager (định dạng kiểu 123456:abcdef...).",
                "raw": me_body or me_raw[:300],
            }
    except requests.exceptions.RequestException as exc:
        return {"ok": False, "error": f"Không thể kết nối tới máy chủ Zalo Bot API ({primary_base}): {exc}"}

    # Step 2: Best-effort deleteWebhook so polling getUpdates is not blocked
    try:
        _zalo_post(f"{active_base}/bot{token}/deleteWebhook", {}, timeout=8)
    except Exception:
        pass

    # Step 3: Live long-polling getUpdates (wait up to 25 seconds for incoming message)
    updates_url = f"{active_base}/bot{token}/getUpdates"
    poll_sec = 25
    try:
        code, body, raw_text = _zalo_post(updates_url, {"timeout": poll_sec}, timeout=poll_sec + 10)

        # Fallback if server expects string timeout ("25") or empty payload on 400
        if code == 400 or (body.get("error_code") == 400):
            code, body, raw_text = _zalo_post(updates_url, {"timeout": str(poll_sec)}, timeout=poll_sec + 10)
        if code == 405:
            r_get = requests.get(updates_url, params={"timeout": poll_sec}, timeout=poll_sec + 10)
            code, raw_text = r_get.status_code, r_get.text or ""
            try:
                body = r_get.json() if isinstance(r_get.json(), dict) else {}
            except Exception:
                body = {}

        # Handle 408 timeout explicitly (no message arrived within 25s)
        if code == 408 or body.get("error_code") == 408:
            bot_hint = f" ({bot_name})" if bot_name else ""
            return {
                "ok": False,
                "error": (
                    f"Đã kết nối thành công tới Bot{bot_hint}, nhưng hết {poll_sec} giây chờ mà chưa thấy tin nhắn mới. "
                    "Hãy bấm lại nút '🔍 Lấy Chat ID', rồi NGAY LẬP TỨC mở Zalo nhắn chữ 'Hi' cho Bot trong lúc đang đếm ngược!"
                ),
                "botName": bot_name,
                "apiBaseUrl": active_base,
                "raw": body,
            }

        if not body and raw_text:
            return {
                "ok": False,
                "error": f"Zalo Bot API trả về dữ liệu không phải JSON (HTTP {code}): {raw_text[:200]}",
                "raw": raw_text[:300],
            }

        if body.get("ok") is False and "result" not in body:
            err_code = body.get("error_code") or code
            desc = body.get("description") or body.get("message") or json.dumps(body, ensure_ascii=False)
            return {
                "ok": False,
                "error": f"Zalo getUpdates báo lỗi ({err_code}): {desc}",
                "botName": bot_name,
                "apiBaseUrl": active_base,
                "raw": body,
            }

        chats = _extract_zalo_chats_from_result(body.get("result"))
        if not chats:
            bot_hint = f" ({bot_name})" if bot_name else ""
            return {
                "ok": False,
                "error": (
                    f"Đã gọi được Bot{bot_hint} nhưng chưa thấy tin nhắn mới (hoặc cấu trúc phản hồi khác). "
                    "Hãy bấm lại '🔍 Lấy Chat ID' rồi nhắn ngay 1 tin 'Hi' trên Zalo trong lúc đang chờ!"
                ),
                "botName": bot_name,
                "apiBaseUrl": active_base,
                "raw": body,
            }

        return {
            "ok": True,
            "chats": chats,
            "botName": bot_name,
            "apiBaseUrl": active_base,
            "normalizedToken": token,
        }
    except requests.exceptions.Timeout:
        bot_hint = f" ({bot_name})" if bot_name else ""
        return {
            "ok": False,
            "error": (
                f"Đã kết nối được Bot{bot_hint} nhưng hết thời gian chờ ({poll_sec}s) mà chưa nhận thấy tin nhắn mới. "
                "Hãy bấm '🔍 Lấy Chat ID' trước, sau đó mở Zalo nhắn 'Hi' cho Bot ngay lúc đang chờ!"
            ),
            "botName": bot_name,
            "apiBaseUrl": active_base,
        }
    except requests.exceptions.RequestException as exc:
        return {"ok": False, "error": f"Không thể kết nối Zalo Bot API: {exc}"}


def zalo_send_direct_test(
    bot_token: str,
    chat_id: str,
    api_base_url: str = "https://bot-api.zaloplatforms.com",
) -> Dict[str, Any]:
    """Send an immediate test message directly to Zalo Bot API to verify Token + Chat ID."""
    token = normalize_zalo_token(bot_token)
    cid = str(chat_id or "").strip()
    if not token or not cid:
        return {"ok": False, "error": "Cần nhập đủ Zalo Bot Token và Chat ID để gửi thử."}

    base = (api_base_url or "https://bot-api.zaloplatforms.com").strip().rstrip("/")
    url = f"{base}/bot{token}/sendMessage"
    payload = {
        "chat_id": cid,
        "text": (
            "✅ [Lịch Nhắc Thông Minh]\n"
            "Kết nối Zalo Bot thành công! Từ giờ bạn sẽ nhận được thông báo Thời khóa biểu (Chức năng 1) "
            "và Deadline (Chức năng 3) ngay trên Zalo điện thoại."
        ),
    }

    try:
        resp = requests.post(url, json=payload, timeout=15)
        try:
            body = resp.json()
        except Exception:
            return {"ok": False, "error": f"Phản hồi không phải JSON (HTTP {resp.status_code}): {(resp.text or '')[:180]}"}
        if resp.ok and body.get("ok", True):
            return {"ok": True, "message": "Đã gửi tin nhắn kiểm tra tới Zalo thành công!", "raw": body}
        desc = body.get("description") or body.get("message") or json.dumps(body, ensure_ascii=False)
        return {"ok": False, "error": f"Zalo từ chối gửi tin: {desc}", "raw": body}
    except requests.exceptions.RequestException as exc:
        return {"ok": False, "error": f"Lỗi mạng khi gọi Zalo Bot API: {exc}"}
