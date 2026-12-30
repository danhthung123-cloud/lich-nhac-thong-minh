/**
 * ============================================================================
 * LỊCH NHẮC THÔNG MINH — CLOUD 24/7 (GOOGLE APPS SCRIPT)
 * ============================================================================
 * - Chạy ngầm 24/7 trên máy chủ Google (tắt máy tính vẫn tự động thông báo).
 * - Gửi thông báo qua Gmail (về điện thoại) và Zalo Bot API.
 * - CHỈ gửi thông báo cho:
 *     + Chức năng 1: Thời khóa biểu hàng tuần (khi tới mốc thời gian mới)
 *     + Chức năng 3: Nhắc hẹn các mốc Deadline
 * - KHÔNG gửi thông báo cho Chức năng 2 (Checklist hàng ngày theo tháng).
 *
 * HƯỚNG DẪN NHANH:
 *   1. Vào https://script.google.com -> Dự án mới (New project)
 *   2. Xóa code mặc định, dán toàn bộ file này vào và bấm Lưu (Ctrl+S)
 *   3. Chọn hàm "caiDatTuDong" trên thanh công cụ -> bấm Run (Chạy) -> Cấp quyền
 *   4. Bấm Deploy -> New deployment -> chọn Web app:
 *        - Execute as: Me (Tôi)
 *        - Who has access: Anyone (Bất kỳ ai)
 *      -> Bấm Deploy -> Copy đường dẫn Web app URL (/exec)
 *   5. Dán URL đó vào mục "Cài đặt Cloud 24/7" trong App máy tính và bấm Đồng bộ!
 * ============================================================================
 */

var SYNC_SECRET = "__SYNC_SECRET__";
var DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";
var TRIGGER_HANDLER = "kiemTraVaGuiThongBao";

var PROP_CHUNK_COUNT = "LNT_DATA_CHUNKS";
var PROP_CHUNK_PREFIX = "LNT_DATA_";
var PROP_SENT_LOG = "LNT_SENT_LOG";
var PROP_LAST_RUN = "LNT_LAST_RUN";
var CHUNK_SIZE = 7000;

/**
 * BƯỚC 1: Chạy hàm này ĐÚNG 1 LẦN trong Google Apps Script để bật lịch kiểm tra mỗi 1 phút 24/7.
 */
function caiDatTuDong() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === TRIGGER_HANDLER) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger(TRIGGER_HANDLER)
    .timeBased()
    .everyMinutes(1)
    .create();

  // Kiểm tra quyền MailApp & UrlFetchApp sẵn ngay lúc cài đặt
  var quota = MailApp.getRemainingDailyQuota();
  Logger.log("Đã kích hoạt lịch tự động 24/7 (mỗi 1 phút). Hạn mức Gmail hôm nay còn: " + quota);
}

/**
 * Tắt tự động chạy ngầm (chỉ dùng nếu bạn muốn tạm dừng toàn bộ thông báo).
 */
function tamDungTuDong() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === TRIGGER_HANDLER) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  Logger.log("Đã tắt toàn bộ trigger tự động.");
}

/**
 * Hiển thị trạng thái khi mở đường dẫn Web App bằng trình duyệt.
 */
function doGet(e) {
  var state = loadState_();
  return jsonResponse_({
    ok: true,
    service: "Lịch Nhắc Thông Minh — Cloud 24/7",
    triggerActive: hasActiveTrigger_(),
    lastRunAt: PropertiesService.getScriptProperties().getProperty(PROP_LAST_RUN) || "",
    syncedAt: state.syncedAt || "",
    timetableCount: (state.timetable || []).length,
    deadlineCount: (state.deadlines || []).length,
    gmailRemainingQuota: MailApp.getRemainingDailyQuota(),
  });
}

/**
 * Nhận dữ liệu đồng bộ từ App trên máy tính (action: sync | status | test).
 */
function doPost(e) {
  try {
    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : "{}";
    var body = JSON.parse(rawBody);
    var providedSecret = String(body.secret || "").trim();

    if (SYNC_SECRET && SYNC_SECRET !== "__SYNC_SECRET__" && providedSecret !== SYNC_SECRET) {
      return jsonResponse_({
        ok: false,
        error: "Mã bảo mật đồng bộ (Sync Secret) không khớp. Hãy sao chép lại mã script mới nhất từ App hoặc kiểm tra lại Sync Secret.",
      });
    }

    var action = String(body.action || "sync").toLowerCase();

    if (action === "status") {
      var cur = loadState_();
      return jsonResponse_({
        ok: true,
        message: "Kết nối Cloud 24/7 ổn định.",
        triggerActive: hasActiveTrigger_(),
        lastRunAt: PropertiesService.getScriptProperties().getProperty(PROP_LAST_RUN) || "",
        syncedAt: cur.syncedAt || "",
        timetableCount: (cur.timetable || []).length,
        deadlineCount: (cur.deadlines || []).length,
        gmailRemainingQuota: MailApp.getRemainingDailyQuota(),
        ownerEmail: getDefaultEmail_(),
      });
    }

    if (action === "test") {
      var curState = loadState_();
      var channels = body.channels || curState.channels || {};
      var tz = body.timezone || curState.timezone || DEFAULT_TIMEZONE;
      var nowStr = Utilities.formatDate(new Date(), tz, "HH:mm:ss dd/MM/yyyy");
      var subject = "✅ [Kiểm tra 24/7] Lịch Nhắc Thông Minh đã kết nối thành công!";
      var textMsg =
        "✅ [LỊCH NHẮC THÔNG MINH — CLOUD 24/7]\n" +
        "Kết nối thành công lúc " + nowStr + "!\n" +
        "Kể cả khi bạn tắt máy tính, hệ thống vẫn sẽ tự động nhắc:\n" +
        "• Chức năng 1: Thời khóa biểu hàng tuần\n" +
        "• Chức năng 3: Các mốc Deadline sắp tới\n" +
        "(Chức năng 2 — Checklist tháng chỉ để theo dõi, không gửi thông báo.)";
      var htmlMsg = buildHtmlEmail_(
        "Kiểm tra kết nối Cloud 24/7 thành công",
        "Hệ thống đám mây của bạn đã sẵn sàng hoạt động 24/7 ngay cả khi tắt máy tính.",
        [
          { label: "Thời gian kiểm tra", value: nowStr + " (" + tz + ")" },
          { label: "Phạm vi thông báo", value: "Chức năng 1 (Thời khóa biểu) & Chức năng 3 (Deadline)" },
          { label: "Trigger 1 phút", value: hasActiveTrigger_() ? "Đang hoạt động ✅" : "Chưa bật ⚠️ (Hãy chạy hàm caiDatTuDong)" },
        ],
        "#059669"
      );

      var delivery = dispatchAllChannels_(channels, subject, textMsg, htmlMsg, "test");
      return jsonResponse_({
        ok: delivery.anySuccess,
        message: delivery.summary,
        delivery: delivery,
        triggerActive: hasActiveTrigger_(),
        gmailRemainingQuota: MailApp.getRemainingDailyQuota(),
      });
    }

    if (action === "sync") {
      // Chỉ lưu Chức năng 1 (timetable) và Chức năng 3 (deadlines)
      var toSave = {
        timezone: String(body.timezone || DEFAULT_TIMEZONE),
        syncedAt: String(body.syncedAt || new Date().toISOString()),
        channels: body.channels || {},
        timetable: Array.isArray(body.timetable) ? body.timetable : [],
        deadlines: Array.isArray(body.deadlines) ? body.deadlines : [],
      };
      saveState_(toSave);

      return jsonResponse_({
        ok: true,
        message: "Đồng bộ Cloud 24/7 thành công.",
        triggerActive: hasActiveTrigger_(),
        timetableCount: toSave.timetable.length,
        deadlineCount: toSave.deadlines.length,
        gmailRemainingQuota: MailApp.getRemainingDailyQuota(),
      });
    }

    return jsonResponse_({ ok: false, error: "Hành động không được hỗ trợ: " + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: "Lỗi xử lý trên Google Apps Script: " + err.message });
  }
}

/**
 * HÀM CHẠY TỰ ĐỘNG MỖI 1 PHÚT (24/7)
 * Kiểm tra Chức năng 1 (Thời khóa biểu) & Chức năng 3 (Deadline) và gửi Gmail + Zalo.
 */
function kiemTraVaGuiThongBao() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return;
  }

  try {
    var state = loadState_();
    var tz = state.timezone || DEFAULT_TIMEZONE;
    var now = new Date();
    var nowMs = now.getTime();
    var channels = state.channels || {};

    PropertiesService.getScriptProperties().setProperty(
      PROP_LAST_RUN,
      Utilities.formatDate(now, tz, "yyyy-MM-dd HH:mm:ss")
    );

    var sentLog = loadSentLog_(nowMs);
    var logDirty = false;

    // ------------------------------------------------------------------------
    // 1. KIỂM TRA CHỨC NĂNG 1: THỜI KHÓA BIỂU HÀNG TUẦN
    // ------------------------------------------------------------------------
    var timetable = Array.isArray(state.timetable) ? state.timetable : [];
    var dayOffsets = [-1, 0, 1]; // Xử lý chuẩn cả trường hợp nhắc trước vắt qua 00:00

    for (var i = 0; i < timetable.length; i++) {
      var item = timetable[i];
      if (!item || item.enabled === false) continue;
      if (!item.startTime || !Array.isArray(item.days) || item.days.length === 0) continue;

      var remindBefore = Math.max(0, parseInt(item.remindBefore, 10) || 0);

      for (var dIdx = 0; dIdx < dayOffsets.length; dIdx++) {
        var refDate = new Date(nowMs + dayOffsets[dIdx] * 86400000);
        var dateStr = Utilities.formatDate(refDate, tz, "yyyy-MM-dd");
        var isoDow = isoDayOfWeekFromDateStr_(dateStr); // 1=T2 .. 7=CN

        if (item.days.indexOf(isoDow) === -1) continue;

        var startMs = parseLocalDateTimeMs_(dateStr, item.startTime, tz);
        if (isNaN(startMs)) continue;

        var fireMs = startMs - remindBefore * 60000;
        var diffMs = nowMs - fireMs;

        // Cửa sổ an toàn 5 phút để không bỏ lỡ nếu trigger Google trễ nhẹ 1-2 phút
        if (diffMs >= 0 && diffMs <= 5 * 60 * 1000) {
          var key = "tt:" + item.id + ":" + dateStr + ":" + item.startTime + ":r" + remindBefore;
          if (!sentLog[key]) {
            var timeRange = item.endTime ? item.startTime + " - " + item.endTime : item.startTime;
            var dayLabel = vietnameseDayName_(isoDow) + " (" + formatDateVN_(dateStr) + ")";
            var badgeText =
              remindBefore > 0
                ? "Sắp tới (còn " + formatMinutesVN_(remindBefore) + ")"
                : "Đến mốc thời gian mới";

            var subject = "⏰ [Thời khóa biểu] " + item.startTime + " — " + item.title;
            var textMsg =
              "⏰ [THỜI KHÓA BIỂU — " + badgeText.toUpperCase() + "]\n" +
              "📌 Công việc: " + item.title + "\n" +
              "🕒 Khung giờ: " + timeRange + " • " + dayLabel +
              (item.note ? "\n📝 Ghi chú: " + item.note : "");

            var rows = [
              { label: "Công việc", value: item.title },
              { label: "Thời gian", value: timeRange + " — " + dayLabel },
              { label: "Trạng thái", value: badgeText },
            ];
            if (item.note) rows.push({ label: "Ghi chú", value: item.note });

            var htmlMsg = buildHtmlEmail_("⏰ " + badgeText, item.title, rows, "#4f46e5");
            dispatchAllChannels_(channels, subject, textMsg, htmlMsg, "timetable");

            sentLog[key] = nowMs;
            logDirty = true;
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // 2. KIỂM TRA CHỨC NĂNG 3: NHẮC HẸN DEADLINE
    // ------------------------------------------------------------------------
    var deadlines = Array.isArray(state.deadlines) ? state.deadlines : [];

    for (var j = 0; j < deadlines.length; j++) {
      var dl = deadlines[j];
      if (!dl || dl.enabled === false || dl.completed === true) continue;
      if (!dl.dueDate || !dl.dueTime) continue;

      var dueMs = parseLocalDateTimeMs_(dl.dueDate, dl.dueTime, tz);
      if (isNaN(dueMs)) continue;

      var reminders = Array.isArray(dl.reminders) && dl.reminders.length > 0 ? dl.reminders : [0];
      for (var r = 0; r < reminders.length; r++) {
        var offsetMin = Math.max(0, parseInt(reminders[r], 10) || 0);
        var dlFireMs = dueMs - offsetMin * 60000;
        var dlDiffMs = nowMs - dlFireMs;

        // Cửa sổ an toàn 10 phút cho Deadline
        if (dlDiffMs >= 0 && dlDiffMs <= 10 * 60 * 1000) {
          var dlKey = "dl:" + dl.id + ":" + dl.dueDate + "_" + dl.dueTime + ":r" + offsetMin;
          if (!sentLog[dlKey]) {
            var remainLabel = offsetMin === 0 ? "ĐẾN HẠN NGAY BÂY GIỜ!" : "Còn " + formatMinutesVN_(offsetMin);
            var priorityLabel = priorityLabelVN_(dl.priority);
            var dueStrVN = dl.dueTime + " ngày " + formatDateVN_(dl.dueDate);

            var dlSubject = "🚨 [Deadline - " + remainLabel + "] " + dl.title;
            var dlText =
              "🚨 [NHẮC HẸN DEADLINE — " + remainLabel.toUpperCase() + "]\n" +
              "📌 Hạng mục: " + dl.title + "\n" +
              "📅 Hạn chót: " + dueStrVN + "\n" +
              "⚡ Mức ưu tiên: " + priorityLabel +
              (dl.note ? "\n📝 Ghi chú: " + dl.note : "");

            var dlRows = [
              { label: "Deadline", value: dl.title },
              { label: "Hạn chót", value: dueStrVN },
              { label: "Mốc nhắc", value: remainLabel },
              { label: "Ưu tiên", value: priorityLabel },
            ];
            if (dl.note) dlRows.push({ label: "Ghi chú", value: dl.note });

            var accent = dl.priority === "high" || offsetMin <= 60 ? "#dc2626" : "#d97706";
            var dlHtml = buildHtmlEmail_("🚨 Nhắc hẹn Deadline (" + remainLabel + ")", dl.title, dlRows, accent);
            dispatchAllChannels_(channels, dlSubject, dlText, dlHtml, "deadline");

            sentLog[dlKey] = nowMs;
            logDirty = true;
          }
        }
      }
    }

    if (logDirty) {
      saveSentLog_(sentLog);
    }
  } finally {
    lock.releaseLock();
  }
}

/**
 * Gửi thông báo đồng thời qua các kênh đã bật (Gmail, Zalo Bot API, Webhook tùy chọn).
 */
function dispatchAllChannels_(channels, subject, textMsg, htmlMsg, eventType) {
  var results = {
    gmail: { skipped: true },
    zalo: { skipped: true },
    webhook: { skipped: true },
  };
  var okParts = [];
  var errParts = [];

  // 1. GMAIL
  var gmailCfg = (channels && channels.gmail) || { enabled: true, recipientEmail: "" };
  if (gmailCfg.enabled !== false) {
    try {
      var recipient = String(gmailCfg.recipientEmail || "").trim() || getDefaultEmail_();
      if (!recipient) {
        throw new Error("Không xác định được địa chỉ Gmail người nhận.");
      }
      MailApp.sendEmail({
        to: recipient,
        subject: subject,
        body: textMsg,
        htmlBody: htmlMsg,
        name: "Lịch Nhắc Thông Minh",
      });
      results.gmail = { ok: true, to: recipient };
      okParts.push("Gmail (" + recipient + ")");
    } catch (e) {
      results.gmail = { ok: false, error: e.message };
      errParts.push("Gmail lỗi: " + e.message);
    }
  }

  // 2. ZALO BOT API
  var zaloCfg = (channels && channels.zalo) || {};
  if (zaloCfg.enabled && zaloCfg.botToken && zaloCfg.chatId) {
    try {
      var baseUrl = String(zaloCfg.apiBaseUrl || "https://bot-api.zaloplatforms.com").replace(/\/+$/, "");
      var cleanToken = String(zaloCfg.botToken).trim().replace(/^bot(?=\d+:)/i, "");
      var zaloUrl = baseUrl + "/bot" + cleanToken + "/sendMessage";
      var resp = UrlFetchApp.fetch(zaloUrl, {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({
          chat_id: String(zaloCfg.chatId).trim(),
          text: textMsg,
        }),
        muteHttpExceptions: true,
      });
      var code = resp.getResponseCode();
      var bodyText = resp.getContentText();
      var parsed = {};
      try {
        parsed = JSON.parse(bodyText);
      } catch (_) {}

      if (code >= 200 && code < 300 && parsed.ok !== false) {
        results.zalo = { ok: true };
        okParts.push("Zalo");
      } else {
        var zErr = parsed.description || parsed.message || "HTTP " + code;
        results.zalo = { ok: false, error: zErr };
        errParts.push("Zalo lỗi: " + zErr);
      }
    } catch (e) {
      results.zalo = { ok: false, error: e.message };
      errParts.push("Zalo lỗi: " + e.message);
    }
  }

  // 3. WEBHOOK TÙY CHỌN (nếu bật)
  var webhookCfg = (channels && channels.webhook) || {};
  if (webhookCfg.enabled && webhookCfg.url) {
    try {
      var wResp = UrlFetchApp.fetch(String(webhookCfg.url).trim(), {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({
          type: eventType,
          subject: subject,
          text: textMsg,
          sentAt: new Date().toISOString(),
        }),
        muteHttpExceptions: true,
      });
      var wCode = wResp.getResponseCode();
      if (wCode >= 200 && wCode < 300) {
        results.webhook = { ok: true };
        okParts.push("Webhook");
      } else {
        results.webhook = { ok: false, error: "HTTP " + wCode };
        errParts.push("Webhook lỗi: HTTP " + wCode);
      }
    } catch (e) {
      results.webhook = { ok: false, error: e.message };
      errParts.push("Webhook lỗi: " + e.message);
    }
  }

  var summary = "";
  if (okParts.length > 0) summary += "Đã gửi thành công qua: " + okParts.join(", ") + ". ";
  if (errParts.length > 0) summary += errParts.join(" | ");
  if (!summary) summary = "Chưa có kênh thông báo nào được bật (Gmail hoặc Zalo).";

  return {
    anySuccess: okParts.length > 0,
    summary: summary.trim(),
    channels: results,
  };
}

// ============================================================================
// CÁC HÀM TIỆN ÍCH LƯU TRỮ & ĐỊNH DẠNG
// ============================================================================

function saveState_(obj) {
  var props = PropertiesService.getScriptProperties();
  var serialized = JSON.stringify(obj);
  var oldCount = parseInt(props.getProperty(PROP_CHUNK_COUNT) || "0", 10) || 0;
  var newCount = Math.ceil(serialized.length / CHUNK_SIZE) || 1;
  var toSet = {};
  toSet[PROP_CHUNK_COUNT] = String(newCount);

  for (var i = 0; i < newCount; i++) {
    toSet[PROP_CHUNK_PREFIX + i] = serialized.substring(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
  }
  props.setProperties(toSet);

  for (var j = newCount; j < oldCount; j++) {
    props.deleteProperty(PROP_CHUNK_PREFIX + j);
  }
}

function loadState_() {
  var props = PropertiesService.getScriptProperties();
  var count = parseInt(props.getProperty(PROP_CHUNK_COUNT) || "0", 10) || 0;
  if (count <= 0) {
    return { timezone: DEFAULT_TIMEZONE, channels: {}, timetable: [], deadlines: [] };
  }
  var parts = [];
  for (var i = 0; i < count; i++) {
    parts.push(props.getProperty(PROP_CHUNK_PREFIX + i) || "");
  }
  try {
    return JSON.parse(parts.join(""));
  } catch (e) {
    return { timezone: DEFAULT_TIMEZONE, channels: {}, timetable: [], deadlines: [] };
  }
}

function loadSentLog_(nowMs) {
  var raw = PropertiesService.getScriptProperties().getProperty(PROP_SENT_LOG);
  if (!raw) return {};
  try {
    var parsed = JSON.parse(raw);
    var cleaned = {};
    var maxAgeMs = 7 * 86400000;
    for (var k in parsed) {
      if (Object.prototype.hasOwnProperty.call(parsed, k)) {
        if (nowMs - parsed[k] <= maxAgeMs) {
          cleaned[k] = parsed[k];
        }
      }
    }
    return cleaned;
  } catch (e) {
    return {};
  }
}

function saveSentLog_(logObj) {
  var text = JSON.stringify(logObj);
  if (text.length > 8500) {
    // Giữ lại các mục mới nhất nếu vượt giới hạn 9KB/key
    var pairs = [];
    for (var k in logObj) {
      if (Object.prototype.hasOwnProperty.call(logObj, k)) {
        pairs.push([k, logObj[k]]);
      }
    }
    pairs.sort(function (a, b) {
      return b[1] - a[1];
    });
    var trimmed = {};
    for (var i = 0; i < Math.min(pairs.length, 100); i++) {
      trimmed[pairs[i][0]] = pairs[i][1];
    }
    text = JSON.stringify(trimmed);
  }
  PropertiesService.getScriptProperties().setProperty(PROP_SENT_LOG, text);
}

function hasActiveTrigger_() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === TRIGGER_HANDLER) {
      return true;
    }
  }
  return false;
}

function getDefaultEmail_() {
  try {
    return Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail() || "";
  } catch (e) {
    return "";
  }
}

function parseLocalDateTimeMs_(dateStr, timeStr, tz) {
  try {
    return Utilities.parseDate(dateStr + " " + timeStr, tz, "yyyy-MM-dd HH:mm").getTime();
  } catch (e) {
    return NaN;
  }
}

function isoDayOfWeekFromDateStr_(dateStr) {
  var p = String(dateStr).split("-");
  var d = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)));
  var dow = d.getUTCDay(); // 0 = Sunday .. 6 = Saturday
  return dow === 0 ? 7 : dow; // 1 = Thứ 2 .. 7 = Chủ Nhật
}

function vietnameseDayName_(isoDow) {
  var map = {
    1: "Thứ 2",
    2: "Thứ 3",
    3: "Thứ 4",
    4: "Thứ 5",
    5: "Thứ 6",
    6: "Thứ 7",
    7: "Chủ Nhật",
  };
  return map[isoDow] || "";
}

function formatDateVN_(dateStr) {
  var p = String(dateStr).split("-");
  if (p.length !== 3) return dateStr;
  return p[2] + "/" + p[1] + "/" + p[0];
}

function formatMinutesVN_(mins) {
  if (mins >= 1440 && mins % 1440 === 0) {
    return (mins / 1440) + " ngày";
  }
  if (mins >= 60 && mins % 60 === 0) {
    return (mins / 60) + " giờ";
  }
  if (mins > 60) {
    var h = Math.floor(mins / 60);
    var m = mins % 60;
    return h + " giờ " + m + " phút";
  }
  return mins + " phút";
}

function priorityLabelVN_(p) {
  if (p === "high") return "Cao 🔴";
  if (p === "low") return "Thấp 🟢";
  return "Trung bình 🟡";
}

function escapeHtml_(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildHtmlEmail_(headerTitle, mainTitle, rows, accentColor) {
  var rowsHtml = "";
  for (var i = 0; i < rows.length; i++) {
    rowsHtml +=
      '<tr>' +
      '<td style="padding:10px 12px;color:#64748b;font-weight:600;width:140px;border-bottom:1px solid #f1f5f9;">' +
      escapeHtml_(rows[i].label) +
      "</td>" +
      '<td style="padding:10px 12px;color:#0f172a;border-bottom:1px solid #f1f5f9;">' +
      escapeHtml_(rows[i].value) +
      "</td>" +
      "</tr>";
  }

  return (
    '<div style="font-family:Segoe UI,Arial,sans-serif;background:#f8fafc;padding:24px;">' +
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 14px rgba(15,23,42,0.06);">' +
    '<div style="background:' + accentColor + ';color:#ffffff;padding:18px 22px;">' +
    '<div style="font-size:12px;opacity:0.9;letter-spacing:0.4px;text-transform:uppercase;">Lịch Nhắc Thông Minh • 24/7</div>' +
    '<div style="font-size:20px;font-weight:700;margin-top:4px;">' + escapeHtml_(headerTitle) + "</div>" +
    "</div>" +
    '<div style="padding:20px 22px;">' +
    '<div style="font-size:18px;font-weight:700;color:#0f172a;margin-bottom:14px;">' + escapeHtml_(mainTitle) + "</div>" +
    '<table style="width:100%;border-collapse:collapse;font-size:14px;">' + rowsHtml + "</table>" +
    '<div style="margin-top:18px;font-size:12px;color:#94a3b8;">Thông báo được gửi tự động từ Google Cloud 24/7 (hoạt động ngay cả khi máy tính đã tắt).</div>' +
    "</div>" +
    "</div>" +
    "</div>"
  );
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
