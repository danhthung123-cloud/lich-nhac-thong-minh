(() => {
  "use strict";

  const DAY_SHORT = { 1: "T2", 2: "T3", 3: "T4", 4: "T5", 5: "T6", 6: "T7", 7: "CN" };
  const DAY_FULL = {
    1: "Thứ 2",
    2: "Thứ 3",
    3: "Thứ 4",
    4: "Thứ 5",
    5: "Thứ 6",
    6: "Thứ 7",
    7: "Chủ Nhật",
  };
  const MONTH_NAMES = [
    "Tháng 1", "Tháng 2", "Tháng 3", "Tháng 4", "Tháng 5", "Tháng 6",
    "Tháng 7", "Tháng 8", "Tháng 9", "Tháng 10", "Tháng 11", "Tháng 12",
  ];

  const state = {
    data: null,
    activeTab: "timetable",
    ttView: "grid",
    ttDayFilter: "all",
    mcYear: new Date().getFullYear(),
    mcMonth: new Date().getMonth() + 1, // 1..12
    mcScope: "month", // month | uptoday
    dlFilter: "next_month",
  };

  // ==================== UTILITIES ====================
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function isoDow(dateObj) {
    const d = dateObj.getDay(); // 0=Sun..6=Sat
    return d === 0 ? 7 : d;
  }

  function monthKey(year, month) {
    return `${year}-${pad2(month)}`;
  }

  function formatDateVN(yyyyMmDd) {
    if (!yyyyMmDd || !yyyyMmDd.includes("-")) return yyyyMmDd || "";
    const [y, m, d] = yyyyMmDd.split("-");
    return `${d}/${m}/${y}`;
  }

  function formatMinutesVN(mins) {
    const m = Number(mins) || 0;
    if (m === 0) return "Đúng giờ";
    if (m >= 1440 && m % 1440 === 0) return `Trước ${m / 1440} ngày`;
    if (m >= 60 && m % 60 === 0) return `Trước ${m / 60} giờ`;
    if (m > 60) return `Trước ${Math.floor(m / 60)}g ${m % 60}p`;
    return `Trước ${m} phút`;
  }

  function formatDurationDiff(ms) {
    const abs = Math.abs(ms);
    const mins = Math.floor(abs / 60000);
    const days = Math.floor(mins / 1440);
    const hours = Math.floor((mins % 1440) / 60);
    const remMins = mins % 60;
    if (days > 0) return `${days} ngày ${hours} giờ`;
    if (hours > 0) return `${hours} giờ ${remMins} phút`;
    return `${Math.max(1, remMins)} phút`;
  }

  function showToast(msg, type = "info") {
    const box = $("#toast-container");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateX(20px)";
      el.style.transition = "all 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 3600);
  }

  async function api(url, options = {}) {
    const opts = {
      headers: { "Content-Type": "application/json" },
      ...options,
    };
    const resp = await fetch(url, opts);
    const json = await resp.json().catch(() => ({ ok: false, error: "Phản hồi không hợp lệ" }));
    if (!resp.ok && json.ok !== false) {
      json.ok = false;
      json.error = json.error || `HTTP ${resp.status}`;
    }
    return json;
  }

  // ==================== CLOCK & THEME ====================
  function updateClock() {
    const now = new Date();
    $("#live-clock").textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    const dow = DAY_FULL[isoDow(now)];
    $("#live-date").textContent = `${dow}, ${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()}`;
  }

  function initTheme() {
    const saved = localStorage.getItem("lnt_theme");
    if (saved === "dark") {
      document.body.classList.add("dark");
      $("#btn-theme-toggle").textContent = "☀️";
    }
    $("#btn-theme-toggle").addEventListener("click", () => {
      const dark = document.body.classList.toggle("dark");
      localStorage.setItem("lnt_theme", dark ? "dark" : "light");
      $("#btn-theme-toggle").textContent = dark ? "☀️" : "🌙";
      renderMonthly(); // refresh SVG contrast
    });
  }

  // ==================== NAVIGATION & MODALS ====================
  function switchTab(tabName) {
    state.activeTab = tabName;
    $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
    if (tabName === "cloud") {
      populateSettingsForm();
    }
  }

  function openModal(id) {
    $(`#${id}`).classList.remove("hidden");
  }

  function closeModal(id) {
    $(`#${id}`).classList.add("hidden");
  }

  function initNavigationAndModals() {
    $$(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    $$(".modal-close").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.close));
    });
    $$(".modal-backdrop").forEach((bg) => {
      bg.addEventListener("click", (e) => {
        if (e.target === bg) bg.classList.add("hidden");
      });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        $$(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
      }
    });
  }

  // ==================== RENDER ALL ====================
  function renderAll() {
    if (!state.data) return;
    renderSidebarSync();
    renderTimetable();
    renderMonthly();
    renderDeadlines();
    populateSettingsForm();
  }

  function renderSidebarSync() {
    const cloud = state.data?.settings?.cloud || {};
    const dot = $("#nav-cloud-dot");
    const txt = $("#sidebar-sync-text");

    dot.classList.remove("ok", "error");
    if (!cloud.webAppUrl) {
      txt.textContent = "Chưa cấu hình Cloud 24/7";
    } else if (cloud.lastSyncStatus === "ok") {
      dot.classList.add("ok");
      const shortTime = cloud.lastSyncAt ? cloud.lastSyncAt.slice(11, 16) : "";
      txt.textContent = `Cloud 24/7: Đã đồng bộ (${shortTime})`;
    } else if (cloud.lastSyncStatus === "error") {
      dot.classList.add("error");
      txt.textContent = "Cloud 24/7: Lỗi đồng bộ";
    } else {
      txt.textContent = "Đã có URL — Bấm Đồng bộ";
    }

    // Pending upcoming deadlines badge
    const now = Date.now();
    const pendingCount = (state.data.deadlines || []).filter((d) => !d.completed).length;
    $("#nav-deadline-count").textContent = String(pendingCount);
  }

  // ==================== TAB 1: WEEKLY TIMETABLE ====================
  function computeNextTimetableOccurrence(items) {
    const now = new Date();
    let best = null;

    for (const item of items) {
      if (!item.enabled || !item.startTime || !Array.isArray(item.days)) continue;
      const [hh, mm] = item.startTime.split(":").map(Number);

      for (let offset = 0; offset <= 7; offset++) {
        const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hh, mm, 0, 0);
        if (candidate.getTime() <= now.getTime()) continue;
        if (!item.days.includes(isoDow(candidate))) continue;
        if (!best || candidate.getTime() < best.when.getTime()) {
          best = { item, when: candidate };
        }
        break;
      }
    }
    return best;
  }

  function renderTimetable() {
    const items = (state.data.timetable || []).slice().sort((a, b) => a.startTime.localeCompare(b.startTime));
    const todayDow = isoDow(new Date());

    // Summary KPIs
    const todayItems = items.filter((it) => it.enabled && it.days.includes(todayDow));
    const enabledCount = items.filter((it) => it.enabled).length;
    $("#tt-today-count").textContent = String(todayItems.length);
    $("#tt-today-label").textContent = `Hôm nay (${DAY_FULL[todayDow]})`;
    $("#tt-total-count").textContent = String(items.length);
    $("#tt-enabled-count").textContent = `${enabledCount} mục đang bật thông báo 24/7`;

    const nextOcc = computeNextTimetableOccurrence(items);
    if (nextOcc) {
      const diffMs = nextOcc.when.getTime() - Date.now();
      const dLabel = DAY_FULL[isoDow(nextOcc.when)];
      $("#tt-next-title").textContent = `${nextOcc.item.startTime} — ${nextOcc.item.title}`;
      $("#tt-next-meta").textContent = `${dLabel} • Còn ${formatDurationDiff(diffMs)} (${formatMinutesVN(nextOcc.item.remindBefore)})`;
    } else {
      $("#tt-next-title").textContent = "Chưa có khung giờ đang bật";
      $("#tt-next-meta").textContent = "Bấm '+ Thêm khung giờ' để bắt đầu";
    }

    // Show Grid or List
    const board = $("#tt-board-container");
    const listWrap = $("#tt-list-container");
    board.classList.toggle("hidden", state.ttView !== "grid");
    listWrap.classList.toggle("hidden", state.ttView !== "list");

    const dayFilter = state.ttDayFilter;
    const daysToShow = dayFilter === "all" ? [1, 2, 3, 4, 5, 6, 7] : [Number(dayFilter)];

    // GRID VIEW
    board.style.gridTemplateColumns =
      daysToShow.length === 1 ? "minmax(280px, 560px)" : `repeat(${daysToShow.length}, minmax(175px, 1fr))`;

    board.innerHTML = daysToShow
      .map((d) => {
        const dayItems = items.filter((it) => it.days.includes(d));
        const isSun = d === 7;
        const isToday = d === todayDow;
        const cardsHtml =
          dayItems.length === 0
            ? `<div class="tt-empty-day">Trống lịch</div>`
            : dayItems
                .map((it) => {
                  const range = it.endTime ? `${it.startTime} – ${it.endTime}` : it.startTime;
                  return `
                    <div class="tt-slot-card ${it.enabled ? "" : "disabled"}" style="border-left-color:${esc(it.color || "#4f46e5")}" data-tt-edit="${esc(it.id)}">
                      <div class="tt-slot-time">
                        <span>🕒 ${esc(range)}</span>
                        <span title="${it.enabled ? "Đang bật thông báo" : "Đang tắt thông báo"}">${it.enabled ? "🔔" : "🔕"}</span>
                      </div>
                      <div class="tt-slot-title">${esc(it.title)}</div>
                      ${it.note ? `<div class="tt-slot-note">${esc(it.note)}</div>` : ""}
                      <div class="tt-slot-foot">
                        <span>${esc(formatMinutesVN(it.remindBefore))}</span>
                        <span>Sửa ✎</span>
                      </div>
                    </div>`;
                })
                .join("");

        return `
          <div class="tt-day-col ${isToday ? "is-today" : ""} ${isSun ? "is-sunday" : ""}">
            <div class="tt-day-head">
              <span>${DAY_FULL[d]}${isToday ? " • Hôm nay" : ""}</span>
              <span class="tt-day-badge">${dayItems.length}</span>
            </div>
            <div class="tt-day-body">${cardsHtml}</div>
          </div>`;
      })
      .join("");

    // LIST VIEW
    const filteredList =
      dayFilter === "all" ? items : items.filter((it) => it.days.includes(Number(dayFilter)));

    if (filteredList.length === 0) {
      listWrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-emoji">🗓️</div>
          <div>Chưa có công việc nào trong bộ lọc này. Hãy bấm <strong>+ Thêm khung giờ</strong>.</div>
        </div>`;
    } else {
      listWrap.innerHTML = filteredList
        .map((it) => {
          const range = it.endTime ? `${it.startTime} – ${it.endTime}` : it.startTime;
          const dayTags = it.days
            .map((d) => `<span class="day-tag ${d === 7 ? "sun" : ""}">${DAY_SHORT[d]}</span>`)
            .join("");
          return `
            <div class="tt-list-item ${it.enabled ? "" : "disabled"}" style="border-left-color:${esc(it.color || "#4f46e5")}">
              <div class="tt-list-main">
                <div class="tt-list-title">
                  <span>🕒 ${esc(range)}</span>
                  <span>•</span>
                  <span>${esc(it.title)}</span>
                  <span class="rem-pill">${esc(formatMinutesVN(it.remindBefore))}</span>
                </div>
                ${it.note ? `<div class="card-sub" style="margin-top:4px">📝 ${esc(it.note)}</div>` : ""}
                <div class="tt-days-tags">${dayTags}</div>
              </div>
              <div class="dl-actions">
                <label class="switch" title="Bật / Tắt gửi thông báo">
                  <input type="checkbox" data-tt-toggle="${esc(it.id)}" ${it.enabled ? "checked" : ""} />
                  <span class="slider"></span>
                </label>
                <button class="btn btn-secondary btn-sm" data-tt-edit="${esc(it.id)}">Sửa</button>
                <button class="btn btn-danger-ghost btn-sm" data-tt-del="${esc(it.id)}">Xóa</button>
              </div>
            </div>`;
        })
        .join("");
    }

    // Bind events inside timetable
    $$("[data-tt-edit]").forEach((el) => {
      el.addEventListener("click", () => openTimetableModal(el.dataset.ttEdit));
    });
    $$("[data-tt-del]").forEach((el) => {
      el.addEventListener("click", async () => {
        if (!confirm("Xóa khung giờ thời khóa biểu này?")) return;
        const res = await api(`/api/timetable/${el.dataset.ttDel}`, { method: "DELETE" });
        if (res.ok) {
          state.data = res.data;
          renderAll();
          showToast("Đã xóa khung giờ.", "success");
        } else {
          showToast(res.error || "Không thể xóa", "error");
        }
      });
    });
    $$("[data-tt-toggle]").forEach((chk) => {
      chk.addEventListener("change", async () => {
        const id = chk.dataset.ttToggle;
        const res = await api(`/api/timetable/${id}`, {
          method: "PUT",
          body: JSON.stringify({ enabled: chk.checked }),
        });
        if (res.ok) {
          state.data = res.data;
          renderAll();
          showToast(chk.checked ? "Đã bật thông báo 24/7 cho khung giờ này." : "Đã tắt thông báo khung giờ này.", "info");
        }
      });
    });
  }

  function openTimetableModal(editId = null) {
    const form = $("#form-tt");
    form.reset();
    const item = editId ? (state.data.timetable || []).find((x) => x.id === editId) : null;

    $("#modal-tt-title").textContent = item ? "Chỉnh sửa khung giờ thời khóa biểu" : "Thêm khung giờ thời khóa biểu";
    $("#tt-id").value = item ? item.id : "";
    $("#tt-title").value = item ? item.title : "";
    $("#tt-start").value = item ? item.startTime : "08:00";
    $("#tt-end").value = item ? item.endTime || "" : "";
    $("#tt-remind").value = String(item ? item.remindBefore ?? 0 : 0);
    $("#tt-note").value = item ? item.note || "" : "";
    $("#tt-enabled").checked = item ? item.enabled !== false : true;

    const chosenColor = item?.color || "#4f46e5";
    $("#tt-color").value = chosenColor;
    $$("#tt-swatches .swatch-btn").forEach((b) => b.classList.toggle("active", b.dataset.color === chosenColor));

    const chosenDays = item ? item.days : [1, 2, 3, 4, 5];
    $$("#tt-day-picker .day-btn").forEach((b) => {
      b.classList.toggle("selected", chosenDays.includes(Number(b.dataset.d)));
    });

    openModal("modal-timetable");
    setTimeout(() => $("#tt-title").focus(), 50);
  }

  function parseBulkDaysToken(token) {
    const clean = token.trim().toLowerCase();
    if (!clean || clean.includes("cả tuần") || clean.includes("ca tuan") || clean.includes("mỗi ngày") || clean === "all") {
      return [1, 2, 3, 4, 5, 6, 7];
    }
    if (clean.includes("cuối tuần") || clean.includes("cuoi tuan")) {
      return [6, 7];
    }
    const map = { t2: 1, "2": 1, t3: 2, "3": 2, t4: 3, "4": 3, t5: 4, "5": 4, t6: 5, "6": 5, t7: 6, "7": 6, cn: 7, "8": 7 };
    const result = new Set();
    const parts = clean.split(/[,;]+/);
    for (const part of parts) {
      const p = part.trim();
      if (p.includes("-")) {
        const [a, b] = p.split("-").map((s) => map[s.trim()]);
        if (a && b && a <= b) {
          for (let d = a; d <= b; d++) result.add(d);
        }
      } else if (map[p]) {
        result.add(map[p]);
      }
    }
    return result.size > 0 ? Array.from(result).sort((a, b) => a - b) : [1, 2, 3, 4, 5];
  }

  function initTimetableEvents() {
    $("#btn-tt-add").addEventListener("click", () => openTimetableModal(null));
    $("#btn-tt-bulk").addEventListener("click", () => openModal("modal-tt-bulk"));

    $("#btn-tt-view-grid").addEventListener("click", () => {
      state.ttView = "grid";
      $("#btn-tt-view-grid").classList.add("active");
      $("#btn-tt-view-list").classList.remove("active");
      renderTimetable();
    });

    $("#btn-tt-view-list").addEventListener("click", () => {
      state.ttView = "list";
      $("#btn-tt-view-list").classList.add("active");
      $("#btn-tt-view-grid").classList.remove("active");
      renderTimetable();
    });

    $$("#tt-day-filters .filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.ttDayFilter = chip.dataset.day;
        $$("#tt-day-filters .filter-chip").forEach((c) => c.classList.toggle("active", c === chip));
        renderTimetable();
      });
    });

    $$("#tt-day-picker .day-btn").forEach((btn) => {
      btn.addEventListener("click", () => btn.classList.toggle("selected"));
    });

    $$("#modal-timetable .link-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ds = btn.dataset.days.split(",").map(Number);
        $$("#tt-day-picker .day-btn").forEach((b) => b.classList.toggle("selected", ds.includes(Number(b.dataset.d))));
      });
    });

    $$("#tt-swatches .swatch-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("#tt-color").value = btn.dataset.color;
        $$("#tt-swatches .swatch-btn").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });

    $("#form-tt").addEventListener("submit", async (e) => {
      e.preventDefault();
      const days = $$("#tt-day-picker .day-btn.selected").map((b) => Number(b.dataset.d));
      if (days.length === 0) {
        showToast("Vui lòng chọn ít nhất 1 ngày trong tuần (T2–CN).", "error");
        return;
      }
      const id = $("#tt-id").value.trim();
      const payload = {
        title: $("#tt-title").value.trim(),
        days,
        startTime: $("#tt-start").value.trim(),
        endTime: $("#tt-end").value.trim(),
        remindBefore: Number($("#tt-remind").value || 0),
        color: $("#tt-color").value || "#4f46e5",
        note: $("#tt-note").value.trim(),
        enabled: $("#tt-enabled").checked,
      };
      const res = await api(id ? `/api/timetable/${id}` : "/api/timetable", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        state.data = res.data;
        closeModal("modal-timetable");
        renderAll();
        showToast(id ? "Đã cập nhật thời khóa biểu!" : "Đã thêm khung giờ mới!", "success");
      } else {
        showToast(res.error || "Không thể lưu khung giờ", "error");
      }
    });

    $("#btn-tt-bulk-submit").addEventListener("click", async () => {
      const raw = $("#tt-bulk-text").value.trim();
      if (!raw) {
        showToast("Hãy nhập ít nhất 1 dòng thời khóa biểu.", "error");
        return;
      }
      const palette = ["#4f46e5", "#0891b2", "#059669", "#d97706", "#7c3aed", "#db2777"];
      const items = [];
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

      for (let i = 0; i < lines.length; i++) {
        const cols = lines[i].split("|").map((c) => c.trim());
        if (cols.length < 3) {
          showToast(`Dòng ${i + 1} sai định dạng (cần ít nhất 3 phần ngăn bởi dấu |).`, "error");
          return;
        }
        const timeMatch = cols[0].match(/(\d{1,2}:\d{2})(?:\s*[-–]\s*(\d{1,2}:\d{2}))?/);
        if (!timeMatch) {
          showToast(`Dòng ${i + 1}: không đọc được giờ "${cols[0]}".`, "error");
          return;
        }
        const normTime = (t) => {
          if (!t) return "";
          const [h, m] = t.split(":");
          return `${pad2(Number(h))}:${pad2(Number(m))}`;
        };
        items.push({
          startTime: normTime(timeMatch[1]),
          endTime: normTime(timeMatch[2]),
          days: parseBulkDaysToken(cols[1]),
          title: cols[2],
          note: cols[3] || "",
          remindBefore: 0,
          color: palette[i % palette.length],
          enabled: true,
        });
      }

      const res = await api("/api/timetable/bulk", {
        method: "POST",
        body: JSON.stringify({ items }),
      });
      if (res.ok) {
        state.data = res.data;
        $("#tt-bulk-text").value = "";
        closeModal("modal-tt-bulk");
        renderAll();
        showToast(`Đã thêm nhanh ${res.added} khung giờ vào thời khóa biểu!`, "success");
      } else {
        showToast(res.error || "Lỗi nhập nhanh", "error");
      }
    });
  }

  // ==================== TAB 2: MONTHLY CHECKLIST & PIE CHART ====================
  function buildPieSvg(doneCount, todoCount) {
    const total = doneCount + todoCount;
    const pct = total > 0 ? (doneCount / total) * 100 : 0;
    const radius = 66;
    const stroke = 24;
    const cx = 92;
    const cy = 92;
    const circ = 2 * Math.PI * radius;
    const doneLen = total > 0 ? (doneCount / total) * circ : 0;
    const isDark = document.body.classList.contains("dark");
    const trackColor = isDark ? "#334155" : "#e2e8f0";
    const doneColor = "#10b981";
    const textMain = isDark ? "#f1f5f9" : "#0f172a";
    const textMuted = isDark ? "#94a3b8" : "#64748b";

    return `
      <svg viewBox="0 0 184 184" role="img" aria-label="Biểu đồ tròn thống kê ${pct.toFixed(1)}% đã làm">
        <circle
          cx="${cx}" cy="${cy}" r="${radius}"
          fill="none" stroke="${trackColor}" stroke-width="${stroke}"
        />
        <circle
          cx="${cx}" cy="${cy}" r="${radius}"
          fill="none" stroke="${doneColor}" stroke-width="${stroke}"
          stroke-dasharray="${doneLen.toFixed(2)} ${circ.toFixed(2)}"
          stroke-linecap="${doneCount > 0 && todoCount > 0 ? "butt" : "round"}"
          transform="rotate(-90 ${cx} ${cy})"
          style="transition: stroke-dasharray 0.35s ease;"
        />
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="${textMain}" font-size="26" font-weight="800">
          ${pct.toFixed(1)}%
        </text>
        <text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="${textMuted}" font-size="11.5" font-weight="600">
          Đã hoàn thành
        </text>
      </svg>`;
  }

  function renderMonthly() {
    const year = state.mcYear;
    const month = state.mcMonth;
    const mkey = monthKey(year, month);
    const daysInMonth = new Date(year, month, 0).getDate();

    $("#select-month").value = String(month);
    $("#input-year").value = String(year);

    const bucket = state.data.monthlyChecklists?.[mkey] || { tasks: [], checks: {} };
    const tasks = bucket.tasks || [];
    const checks = bucket.checks || {};

    const today = new Date();
    const isCurrentMonth = today.getFullYear() === year && today.getMonth() + 1 === month;
    const todayDay = today.getDate();

    // Build day descriptors (day number, weekday name, isSunday, isToday)
    const daysMeta = [];
    let sundayCount = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(year, month - 1, d);
      const dow = isoDow(dateObj);
      const isSun = dow === 7;
      if (isSun) sundayCount++;
      daysMeta.push({
        day: d,
        dayStr: pad2(d),
        dow,
        dowLabel: DAY_SHORT[dow],
        isSun,
        isToday: isCurrentMonth && d === todayDay,
      });
    }

    // Compute stats scope (full month vs up to today)
    let countedDays = daysInMonth;
    if (state.mcScope === "uptoday") {
      if (isCurrentMonth) {
        countedDays = todayDay;
      } else if (new Date(year, month - 1, 1) > today) {
        countedDays = 0;
      }
    }

    let totalDone = 0;
    const totalCells = tasks.length * countedDays;
    const breakdownRows = [];

    for (const tk of tasks) {
      const checkedSet = new Set(checks[tk.id] || []);
      let tkDoneInScope = 0;
      let tkDoneAll = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        const ds = pad2(d);
        if (checkedSet.has(ds)) {
          tkDoneAll++;
          if (d <= countedDays) tkDoneInScope++;
        }
      }
      totalDone += tkDoneInScope;
      breakdownRows.push({
        task: tk,
        done: tkDoneInScope,
        denom: countedDays,
        doneAll: tkDoneAll,
      });
    }

    const totalTodo = Math.max(0, totalCells - totalDone);
    const donePct = totalCells > 0 ? ((totalDone / totalCells) * 100).toFixed(1) : "0.0";
    const todoPct = totalCells > 0 ? ((totalTodo / totalCells) * 100).toFixed(1) : "0.0";

    // Render Pie Chart & Legend
    $("#mc-stats-subtitle").textContent =
      state.mcScope === "uptoday" && isCurrentMonth
        ? `${MONTH_NAMES[month - 1]}/${year} (tính từ ngày 01 đến hôm nay ${pad2(todayDay)}/${pad2(month)})`
        : `${MONTH_NAMES[month - 1]}/${year} (đủ ${daysInMonth} ngày trong tháng)`;

    $("#mc-pie-chart").innerHTML = buildPieSvg(totalDone, totalTodo);
    $("#mc-done-text").textContent = `${totalDone} ô (${donePct}%)`;
    $("#mc-todo-text").textContent = `${totalTodo} ô (${todoPct}%)`;
    $("#mc-meta-summary").textContent =
      `Tổng cộng: ${tasks.length} công việc × ${countedDays} ngày = ${totalCells} lượt đánh dấu`;

    $("#mc-task-count").textContent = String(tasks.length);
    $("#mc-sunday-summary").textContent = `${MONTH_NAMES[month - 1]}/${year} có ${daysInMonth} ngày (${sundayCount} ngày Chủ Nhật đã được tô màu nổi bật)`;

    // Render per-task breakdown
    const brList = $("#mc-breakdown-list");
    if (tasks.length === 0) {
      brList.innerHTML = `<div class="card-sub" style="padding:18px 0">Chưa có công việc nào trong ${MONTH_NAMES[month - 1]}/${year}. Hãy thêm công việc ở bảng bên dưới!</div>`;
    } else {
      brList.innerHTML = breakdownRows
        .map((r) => {
          const pct = r.denom > 0 ? Math.round((r.done / r.denom) * 100) : 0;
          return `
            <div class="breakdown-row">
              <div class="breakdown-top">
                <span class="breakdown-name">${esc(r.task.name)}</span>
                <span class="breakdown-num">${r.done}/${r.denom} ngày (${pct}%)</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width:${pct}%;background:${esc(r.task.color || "#4f46e5")}"></div>
              </div>
            </div>`;
        })
        .join("");
    }

    // Render Checkbox Matrix Table
    const wrap = $("#mc-matrix-wrap");
    if (tasks.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state" style="border:none">
          <div class="empty-emoji">📋</div>
          <div>Chưa có công việc nào cho <strong>${MONTH_NAMES[month - 1]}/${year}</strong>.</div>
          <div style="margin-top:6px">Hãy nhập tên công việc ở ô phía trên hoặc bấm <strong>Chép danh sách tháng trước</strong>.</div>
        </div>`;
      return;
    }

    const headerCells = daysMeta
      .map(
        (dm) => `
          <th class="${dm.isSun ? "is-sunday" : ""} ${dm.isToday ? "is-today" : ""}" title="${DAY_FULL[dm.dow]}, ngày ${dm.dayStr}/${pad2(month)}/${year}">
            <div class="day-head-num">${dm.dayStr}</div>
            <div class="day-head-dow">${dm.dowLabel}</div>
          </th>`
      )
      .join("");

    const bodyRows = tasks
      .map((tk, idx) => {
        const checkedSet = new Set(checks[tk.id] || []);
        const doneCount = daysMeta.reduce((acc, dm) => acc + (checkedSet.has(dm.dayStr) ? 1 : 0), 0);

        const cellsHtml = daysMeta
          .map((dm) => {
            const checked = checkedSet.has(dm.dayStr);
            return `
              <td class="${dm.isSun ? "is-sunday" : ""} ${dm.isToday ? "is-today" : ""}">
                <button
                  type="button"
                  class="check-cell-btn"
                  data-mc-toggle="1"
                  data-task-id="${esc(tk.id)}"
                  data-day="${dm.day}"
                  aria-pressed="${checked ? "true" : "false"}"
                  title="${esc(tk.name)} • ${DAY_FULL[dm.dow]} ${dm.dayStr}/${pad2(month)}/${year}${dm.isSun ? " (Chủ Nhật)" : ""}"
                >
                  <span class="check-box ${checked ? "checked" : ""}">${checked ? "✓" : ""}</span>
                </button>
              </td>`;
          })
          .join("");

        return `
          <tr>
            <td class="col-task">
              <div class="task-cell-inner">
                <span class="task-color-bar" style="background:${esc(tk.color || "#4f46e5")}"></span>
                <span class="task-name-text" title="${esc(tk.name)}">${idx + 1}. ${esc(tk.name)}</span>
                <span class="task-row-actions">
                  <button type="button" class="mini-icon-btn" data-mc-rename="${esc(tk.id)}" title="Đổi tên">✎</button>
                  <button type="button" class="mini-icon-btn" data-mc-del="${esc(tk.id)}" title="Xóa công việc">🗑️</button>
                </span>
              </div>
            </td>
            ${cellsHtml}
            <td class="col-summary">${doneCount}/${daysInMonth}</td>
          </tr>`;
      })
      .join("");

    wrap.innerHTML = `
      <table class="matrix-table">
        <thead>
          <tr>
            <th class="col-task">Công việc hàng ngày (${tasks.length} việc)</th>
            ${headerCells}
            <th class="col-summary">Tổng</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>`;

    // Bind matrix clicks
    $$("[data-mc-toggle]", wrap).forEach((btn) => {
      btn.addEventListener("click", async () => {
        const taskId = btn.dataset.taskId;
        const day = Number(btn.dataset.day);
        const ds = pad2(day);

        // Optimistic instant update for snappy UI + instant pie chart redraw
        if (!state.data.monthlyChecklists[mkey]) {
          state.data.monthlyChecklists[mkey] = { tasks: [], checks: {} };
        }
        const curArr = new Set(state.data.monthlyChecklists[mkey].checks[taskId] || []);
        const nextChecked = !curArr.has(ds);
        if (nextChecked) curArr.add(ds);
        else curArr.delete(ds);
        state.data.monthlyChecklists[mkey].checks[taskId] = Array.from(curArr).sort();
        renderMonthly();

        const res = await api(`/api/monthly/${mkey}/toggle`, {
          method: "POST",
          body: JSON.stringify({ taskId, day, checked: nextChecked }),
        });
        if (res.ok) {
          state.data = res.data;
        } else {
          showToast(res.error || "Không thể lưu trạng thái ô", "error");
          await loadInitialState();
        }
      });
    });

    $$("[data-mc-rename]", wrap).forEach((btn) => {
      btn.addEventListener("click", async () => {
        const taskId = btn.dataset.mcRename;
        const tk = tasks.find((t) => t.id === taskId);
        if (!tk) return;
        const nextName = prompt("Nhập tên mới cho công việc:", tk.name);
        if (!nextName || !nextName.trim() || nextName.trim() === tk.name) return;
        const res = await api(`/api/monthly/${mkey}/tasks/${taskId}`, {
          method: "PUT",
          body: JSON.stringify({ name: nextName.trim() }),
        });
        if (res.ok) {
          state.data = res.data;
          renderMonthly();
          showToast("Đã đổi tên công việc.", "success");
        }
      });
    });

    $$("[data-mc-del]", wrap).forEach((btn) => {
      btn.addEventListener("click", async () => {
        const taskId = btn.dataset.mcDel;
        const tk = tasks.find((t) => t.id === taskId);
        if (!confirm(`Xóa công việc "${tk?.name || ""}" khỏi ${MONTH_NAMES[month - 1]}/${year}?`)) return;
        const res = await api(`/api/monthly/${mkey}/tasks/${taskId}`, { method: "DELETE" });
        if (res.ok) {
          state.data = res.data;
          renderMonthly();
          showToast("Đã xóa công việc khỏi tháng.", "success");
        }
      });
    });
  }

  function initMonthlyEvents() {
    const sel = $("#select-month");
    sel.innerHTML = MONTH_NAMES.map((n, i) => `<option value="${i + 1}">${n}</option>`).join("");
    sel.value = String(state.mcMonth);
    $("#input-year").value = String(state.mcYear);

    sel.addEventListener("change", () => {
      state.mcMonth = Number(sel.value);
      renderMonthly();
    });

    $("#input-year").addEventListener("change", () => {
      const y = Number($("#input-year").value);
      if (y >= 2020 && y <= 2040) {
        state.mcYear = y;
        renderMonthly();
      }
    });

    $("#btn-month-prev").addEventListener("click", () => {
      if (state.mcMonth === 1) {
        state.mcMonth = 12;
        state.mcYear -= 1;
      } else {
        state.mcMonth -= 1;
      }
      renderMonthly();
    });

    $("#btn-month-next").addEventListener("click", () => {
      if (state.mcMonth === 12) {
        state.mcMonth = 1;
        state.mcYear += 1;
      } else {
        state.mcMonth += 1;
      }
      renderMonthly();
    });

    $("#btn-month-today").addEventListener("click", () => {
      const now = new Date();
      state.mcYear = now.getFullYear();
      state.mcMonth = now.getMonth() + 1;
      renderMonthly();
    });

    $$("#mc-scope-switch .switch-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mcScope = btn.dataset.scope;
        $$("#mc-scope-switch .switch-btn").forEach((b) => b.classList.toggle("active", b === btn));
        renderMonthly();
      });
    });

    $("#form-mc-add-task").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("#mc-new-name").value.trim();
      const color = $("#mc-new-color").value || "#4f46e5";
      if (!name) return;
      const mkey = monthKey(state.mcYear, state.mcMonth);
      const res = await api(`/api/monthly/${mkey}/tasks`, {
        method: "POST",
        body: JSON.stringify({ name, color }),
      });
      if (res.ok) {
        state.data = res.data;
        $("#mc-new-name").value = "";
        // Cycle next default color nicely
        const palette = ["#4f46e5", "#0284c7", "#059669", "#d97706", "#7c3aed", "#db2777"];
        const nextIdx = (palette.indexOf(color) + 1) % palette.length;
        $("#mc-new-color").value = palette[nextIdx];
        renderMonthly();
        showToast("Đã thêm công việc hàng ngày mới!", "success");
      } else {
        showToast(res.error || "Không thể thêm công việc", "error");
      }
    });

    $("#btn-mc-copy-prev").addEventListener("click", async () => {
      const mkey = monthKey(state.mcYear, state.mcMonth);
      const res = await api(`/api/monthly/${mkey}/copy-previous`, { method: "POST" });
      if (res.ok) {
        state.data = res.data;
        renderMonthly();
        showToast(
          res.copied > 0
            ? `Đã sao chép ${res.copied} công việc sang ${MONTH_NAMES[state.mcMonth - 1]}/${state.mcYear}!`
            : "Tất cả công việc đã có sẵn trong tháng này.",
          "success"
        );
      } else {
        showToast(res.error || "Không thể sao chép", "error");
      }
    });
  }

  // ==================== TAB 3: UPCOMING DEADLINES ====================
  function deadlineDateObj(dl) {
    const [y, m, d] = (dl.dueDate || "2099-01-01").split("-").map(Number);
    const [hh, mm] = (dl.dueTime || "09:00").split(":").map(Number);
    return new Date(y, m - 1, d, hh, mm, 0, 0);
  }

  function renderDeadlines() {
    const all = (state.data.deadlines || []).slice().sort((a, b) => deadlineDateObj(a) - deadlineDateObj(b));
    const now = new Date();
    const nowMs = now.getTime();
    const in45Days = nowMs + 45 * 86400000;

    const upcoming = all.filter((d) => !d.completed && deadlineDateObj(d).getTime() >= nowMs && deadlineDateObj(d).getTime() <= in45Days);
    const overdue = all.filter((d) => !d.completed && deadlineDateObj(d).getTime() < nowMs);
    const completed = all.filter((d) => d.completed);

    $("#dl-upcoming-count").textContent = String(upcoming.length);
    $("#dl-overdue-count").textContent = String(overdue.length);
    $("#dl-done-count").textContent = String(completed.length);

    if (upcoming.length > 0) {
      const first = upcoming[0];
      const diff = deadlineDateObj(first).getTime() - nowMs;
      $("#dl-nearest-text").textContent = `Gần nhất: ${first.title} (còn ${formatDurationDiff(diff)})`;
    } else {
      $("#dl-nearest-text").textContent = "Chưa có deadline nào trong 45 ngày tới";
    }

    // Filter deadlines
    const curYear = now.getFullYear();
    const curMonth = now.getMonth(); // 0..11
    const nextMonthEnd = new Date(curYear, curMonth + 2, 0, 23, 59, 59, 999);
    const thisMonthStart = new Date(curYear, curMonth, 1, 0, 0, 0, 0);
    const thisMonthEnd = new Date(curYear, curMonth + 1, 0, 23, 59, 59, 999);

    const filtered = all.filter((dl) => {
      const dtObj = deadlineDateObj(dl);
      const ms = dtObj.getTime();
      switch (state.dlFilter) {
        case "next_month":
          return !dl.completed && ms >= nowMs && ms <= nextMonthEnd.getTime();
        case "this_month":
          return ms >= thisMonthStart.getTime() && ms <= thisMonthEnd.getTime();
        case "pending":
          return !dl.completed;
        case "overdue":
          return !dl.completed && ms < nowMs;
        case "completed":
          return dl.completed;
        default:
          return true;
      }
    });

    const wrap = $("#dl-list-container");
    if (filtered.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-emoji">🎯</div>
          <div>Không có deadline nào trong mục này. Bấm <strong>+ Thêm Deadline mới</strong> để đặt lịch nhắc 24/7.</div>
        </div>`;
      return;
    }

    wrap.innerHTML = filtered
      .map((dl) => {
        const dtObj = deadlineDateObj(dl);
        const diffMs = dtObj.getTime() - nowMs;
        let cdClass = "cd-normal";
        let cdText = "";

        if (dl.completed) {
          cdClass = "cd-done";
          cdText = "✓ Đã hoàn thành";
        } else if (diffMs < 0) {
          cdClass = "cd-urgent";
          cdText = `Quá hạn ${formatDurationDiff(diffMs)}`;
        } else if (diffMs <= 24 * 3600000) {
          cdClass = "cd-urgent";
          cdText = `Còn ${formatDurationDiff(diffMs)}`;
        } else if (diffMs <= 5 * 86400000) {
          cdClass = "cd-soon";
          cdText = `Còn ${formatDurationDiff(diffMs)}`;
        } else {
          cdClass = "cd-normal";
          cdText = `Còn ${formatDurationDiff(diffMs)}`;
        }

        const pText = dl.priority === "high" ? "🔴 Cao" : dl.priority === "low" ? "🟢 Thấp" : "🟡 Trung bình";
        const dowName = DAY_FULL[isoDow(dtObj)];
        const remHtml = (dl.reminders || [0])
          .map((r) => `<span class="rem-pill">🔔 ${esc(formatMinutesVN(r))}</span>`)
          .join("");

        return `
          <div class="dl-card priority-${esc(dl.priority)} ${dl.completed ? "is-completed" : ""}">
            <input type="checkbox" class="dl-check" data-dl-done="${esc(dl.id)}" ${dl.completed ? "checked" : ""} title="Đánh dấu hoàn thành" />
            <div class="dl-main">
              <div class="dl-title-row">
                <span class="dl-title">${esc(dl.title)}</span>
                <span class="dl-countdown ${cdClass}">${esc(cdText)}</span>
              </div>
              <div class="dl-meta">
                <span>📅 ${dowName}, ${formatDateVN(dl.dueDate)} lúc <strong>${esc(dl.dueTime)}</strong></span>
                <span>⚡ Ưu tiên: ${pText}</span>
                <span>${dl.enabled && !dl.completed ? "☁️ Đang bật nhắc 24/7" : "🔕 Không nhắc"}</span>
              </div>
              ${dl.note ? `<div class="card-sub" style="margin-top:6px">📝 ${esc(dl.note)}</div>` : ""}
              <div class="dl-rem-list">${remHtml}</div>
            </div>
            <div class="dl-actions">
              <button class="btn btn-secondary btn-sm" data-dl-edit="${esc(dl.id)}">Sửa</button>
              <button class="btn btn-danger-ghost btn-sm" data-dl-del="${esc(dl.id)}">Xóa</button>
            </div>
          </div>`;
      })
      .join("");

    $$("[data-dl-done]", wrap).forEach((chk) => {
      chk.addEventListener("change", async () => {
        const res = await api(`/api/deadlines/${chk.dataset.dlDone}`, {
          method: "PUT",
          body: JSON.stringify({ completed: chk.checked }),
        });
        if (res.ok) {
          state.data = res.data;
          renderAll();
          showToast(chk.checked ? "Tuyệt vời! Đã hoàn thành deadline (tự động dừng nhắc Cloud)." : "Đã mở lại deadline.", "success");
        }
      });
    });

    $$("[data-dl-edit]", wrap).forEach((btn) => {
      btn.addEventListener("click", () => openDeadlineModal(btn.dataset.dlEdit));
    });

    $$("[data-dl-del]", wrap).forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Xóa mốc deadline này?")) return;
        const res = await api(`/api/deadlines/${btn.dataset.dlDel}`, { method: "DELETE" });
        if (res.ok) {
          state.data = res.data;
          renderAll();
          showToast("Đã xóa deadline.", "success");
        }
      });
    });
  }

  function openDeadlineModal(editId = null) {
    const form = $("#form-dl");
    form.reset();
    const dl = editId ? (state.data.deadlines || []).find((x) => x.id === editId) : null;

    $("#modal-dl-title").textContent = dl ? "Chỉnh sửa mốc Deadline" : "Thêm mốc Deadline mới";
    $("#dl-id").value = dl ? dl.id : "";
    $("#dl-title").value = dl ? dl.title : "";

    const defaultDate = new Date(Date.now() + 7 * 86400000);
    const defaultDateStr = `${defaultDate.getFullYear()}-${pad2(defaultDate.getMonth() + 1)}-${pad2(defaultDate.getDate())}`;
    $("#dl-date").value = dl ? dl.dueDate : defaultDateStr;
    $("#dl-time").value = dl ? dl.dueTime : "17:00";
    $("#dl-priority").value = dl ? dl.priority : "medium";
    $("#dl-note").value = dl ? dl.note || "" : "";
    $("#dl-enabled").checked = dl ? dl.enabled !== false : true;
    $("#dl-custom-rem").value = "";

    const presetVals = new Set([10080, 4320, 1440, 360, 180, 60, 30, 0]);
    const activeRems = dl ? dl.reminders || [1440, 180, 30, 0] : [1440, 180, 30, 0];

    $$("#dl-reminder-chips input").forEach((inp) => {
      inp.checked = activeRems.includes(Number(inp.value));
    });
    const extraCustom = activeRems.find((v) => !presetVals.has(v));
    if (extraCustom) $("#dl-custom-rem").value = String(extraCustom);

    openModal("modal-deadline");
    setTimeout(() => $("#dl-title").focus(), 50);
  }

  function initDeadlineEvents() {
    $("#btn-dl-add").addEventListener("click", () => openDeadlineModal(null));

    $$("#dl-filters .filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.dlFilter = chip.dataset.filter;
        $$("#dl-filters .filter-chip").forEach((c) => c.classList.toggle("active", c === chip));
        renderDeadlines();
      });
    });

    $("#form-dl").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = $("#dl-id").value.trim();
      const rems = $$("#dl-reminder-chips input:checked").map((inp) => Number(inp.value));
      const customMin = Number($("#dl-custom-rem").value);
      if (customMin > 0) rems.push(customMin);
      if (rems.length === 0) rems.push(0);

      const payload = {
        title: $("#dl-title").value.trim(),
        dueDate: $("#dl-date").value.trim(),
        dueTime: $("#dl-time").value.trim(),
        priority: $("#dl-priority").value,
        reminders: Array.from(new Set(rems)),
        note: $("#dl-note").value.trim(),
        enabled: $("#dl-enabled").checked,
      };
      const res = await api(id ? `/api/deadlines/${id}` : "/api/deadlines", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        state.data = res.data;
        closeModal("modal-deadline");
        renderAll();
        showToast(id ? "Đã cập nhật deadline!" : "Đã thêm deadline mới!", "success");
      } else {
        showToast(res.error || "Không thể lưu deadline", "error");
      }
    });
  }

  // ==================== TAB 4: CLOUD 24/7 & ZALO SETTINGS ====================
  function populateSettingsForm() {
    const s = state.data?.settings;
    if (!s) return;
    $("#cfg-webapp-url").value = s.cloud?.webAppUrl || "";
    $("#cfg-secret").value = s.cloud?.syncSecret || "";
    $("#cfg-timezone").value = s.timezone || "Asia/Ho_Chi_Minh";
    $("#cfg-autosync").checked = s.autoSync !== false;

    $("#cfg-gmail-enabled").checked = s.gmail?.enabled !== false;
    $("#cfg-gmail-email").value = s.gmail?.recipientEmail || "";

    $("#cfg-zalo-enabled").checked = Boolean(s.zalo?.enabled);
    $("#cfg-zalo-token").value = s.zalo?.botToken || "";
    $("#cfg-zalo-chatid").value = s.zalo?.chatId || "";
    $("#cfg-zalo-base").value = s.zalo?.apiBaseUrl || "https://bot-api.zaloplatforms.com";

    $("#cfg-webhook-enabled").checked = Boolean(s.webhook?.enabled);
    $("#cfg-webhook-url").value = s.webhook?.url || "";

    const box = $("#cloud-status-box");
    box.classList.remove("ok", "error");
    if (s.cloud?.lastSyncAt) {
      box.classList.add(s.cloud.lastSyncStatus === "ok" ? "ok" : "error");
      box.innerHTML = `<strong>Trạng thái đồng bộ gần nhất (${esc(s.cloud.lastSyncAt.replace("T", " "))}):</strong><br>${esc(s.cloud.lastSyncMessage || "")}`;
    } else {
      box.textContent = "Chưa đồng bộ lần nào. Hãy dán Web App URL từ Google Apps Script rồi bấm 'Lưu cài đặt & Đồng bộ lên Cloud 24/7'.";
    }
  }

  function readSettingsForm() {
    return {
      timezone: $("#cfg-timezone").value.trim() || "Asia/Ho_Chi_Minh",
      autoSync: $("#cfg-autosync").checked,
      cloud: {
        webAppUrl: $("#cfg-webapp-url").value.trim(),
        syncSecret: $("#cfg-secret").value.trim(),
      },
      gmail: {
        enabled: $("#cfg-gmail-enabled").checked,
        recipientEmail: $("#cfg-gmail-email").value.trim(),
      },
      zalo: {
        enabled: $("#cfg-zalo-enabled").checked,
        botToken: $("#cfg-zalo-token").value.trim(),
        chatId: $("#cfg-zalo-chatid").value.trim(),
        apiBaseUrl: $("#cfg-zalo-base").value,
      },
      webhook: {
        enabled: $("#cfg-webhook-enabled").checked,
        url: $("#cfg-webhook-url").value.trim(),
      },
    };
  }

  async function saveSettingsToServer() {
    const payload = readSettingsForm();
    const res = await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
    if (res.ok) {
      state.data = res.data;
      renderSidebarSync();
      return true;
    }
    showToast(res.error || "Không thể lưu cài đặt", "error");
    return false;
  }

  async function runCloudSync() {
    const btn = $("#btn-sidebar-sync");
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "⏳ Đang đồng bộ...";
    try {
      const res = await api("/api/cloud/sync", { method: "POST" });
      if (res.data) state.data = res.data;
      renderSidebarSync();
      populateSettingsForm();
      if (res.ok) {
        const trigWarn = res.cloud && res.cloud.triggerActive === false
          ? " ⚠️ Lưu ý: bạn chưa chạy hàm caiDatTuDong trong Google Apps Script!"
          : "";
        showToast((res.message || "Đã đồng bộ Cloud 24/7!") + trigWarn, trigWarn ? "info" : "success");
      } else {
        showToast(res.error || "Lỗi đồng bộ Cloud", "error");
      }
    } finally {
      btn.disabled = false;
      btn.textContent = oldText;
    }
  }

  function initCloudEvents() {
    $("#btn-sidebar-sync").addEventListener("click", async () => {
      if (!state.data?.settings?.cloud?.webAppUrl) {
        switchTab("cloud");
        showToast("Hãy dán Google Apps Script Web App URL vào đây trước khi đồng bộ.", "info");
        return;
      }
      await runCloudSync();
    });

    $("#btn-copy-gas").addEventListener("click", async () => {
      await saveSettingsToServer();
      const res = await api("/api/cloud/script");
      if (!res.ok) {
        showToast(res.error || "Không lấy được mã script", "error");
        return;
      }
      try {
        await navigator.clipboard.writeText(res.script);
        showToast("Đã sao chép toàn bộ mã Google Apps Script (kèm mã bảo mật của bạn)!", "success");
      } catch {
        // Fallback textarea copy
        const ta = document.createElement("textarea");
        ta.value = res.script;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        showToast("Đã sao chép mã Google Apps Script!", "success");
      }
    });

    $("#btn-regen-secret").addEventListener("click", async () => {
      if (!confirm("Tạo mã bảo mật mới? Sau khi tạo mới bạn cần cập nhật lại dòng SYNC_SECRET trên Google Apps Script.")) return;
      const res = await api("/api/cloud/regenerate-secret", { method: "POST" });
      if (res.ok) {
        state.data = res.data;
        populateSettingsForm();
        showToast("Đã tạo mã bảo mật đồng bộ mới.", "info");
      }
    });

    $("#btn-save-only").addEventListener("click", async () => {
      if (await saveSettingsToServer()) {
        showToast("Đã lưu cài đặt trên máy tính.", "success");
      }
    });

    $("#btn-save-and-sync").addEventListener("click", async () => {
      if (await saveSettingsToServer()) {
        await runCloudSync();
      }
    });

    $("#btn-cloud-status").addEventListener("click", async () => {
      await saveSettingsToServer();
      const box = $("#cloud-status-box");
      box.classList.remove("ok", "error");
      box.textContent = "⏳ Đang kiểm tra kết nối tới Google Apps Script Cloud 24/7...";

      const res = await api("/api/cloud/status", { method: "POST" });
      if (res.ok && res.cloud) {
        const c = res.cloud;
        box.classList.add("ok");
        box.innerHTML = `
          <strong>✅ Cloud 24/7 đang trực tuyến!</strong><br>
          • Trigger tự động mỗi 1 phút: <strong>${c.triggerActive ? "ĐANG CHẠY 24/7 ✅" : "CHƯA BẬT ⚠️ (Hãy chạy hàm caiDatTuDong trong Apps Script)"}</strong><br>
          • Lần quét gần nhất: ${esc(c.lastRunAt || "Chưa chạy")}<br>
          • Đã đồng bộ trên Cloud: ${c.timetableCount ?? 0} khung giờ tuần &amp; ${c.deadlineCount ?? 0} deadline<br>
          • Hạn mức Gmail còn lại hôm nay: <strong>${c.gmailRemainingQuota ?? "?"} email</strong> (${esc(c.ownerEmail || "")})
        `;
        showToast("Kiểm tra Cloud thành công!", "success");
      } else {
        box.classList.add("error");
        box.textContent = `❌ ${res.error || "Không kiểm tra được Cloud"}`;
        showToast(res.error || "Lỗi kiểm tra Cloud", "error");
      }
    });

    $("#btn-cloud-test").addEventListener("click", async () => {
      if (!(await saveSettingsToServer())) return;
      showToast("⏳ Đang gửi thông báo kiểm tra từ Google Cloud 24/7...", "info");
      const res = await api("/api/cloud/test", { method: "POST" });
      if (res.ok) {
        showToast(res.message || "Đã gửi thông báo kiểm tra thành công! Hãy xem Gmail/Zalo điện thoại.", "success");
      } else {
        showToast(res.error || "Gửi kiểm tra thất bại", "error");
      }
    });

    $("#btn-zalo-fetch-id").addEventListener("click", async () => {
      const btn = $("#btn-zalo-fetch-id");
      const statusBox = $("#zalo-fetch-status");
      const botToken = $("#cfg-zalo-token").value.trim();
      const apiBaseUrl = $("#cfg-zalo-base").value;
      const picker = $("#zalo-chats-picker");

      if (!botToken) {
        statusBox.className = "cloud-status-box error";
        statusBox.textContent = "❌ Vui lòng dán Zalo Bot Token vào ô phía trên trước.";
        showToast("Vui lòng nhập Zalo Bot Token trước.", "error");
        return;
      }

      picker.classList.add("hidden");
      picker.innerHTML = "";
      btn.disabled = true;
      const origLabel = btn.textContent;

      let leftSec = 25;
      statusBox.className = "cloud-status-box";
      statusBox.innerHTML = `⏳ <strong>Đang lắng nghe tin nhắn Zalo (còn ${leftSec}s)...</strong><br>Hãy mở Zalo trên điện thoại, vào khung chat với Bot và <strong>nhắn chữ "Hi" NGAY BÂY GIỜ!</strong>`;
      btn.textContent = `⏳ Chờ (${leftSec}s)`;

      const timer = setInterval(() => {
        leftSec = Math.max(0, leftSec - 1);
        btn.textContent = `⏳ Chờ (${leftSec}s)`;
        statusBox.innerHTML = `⏳ <strong>Đang lắng nghe tin nhắn Zalo (còn ${leftSec}s)...</strong><br>Hãy mở Zalo trên điện thoại, vào khung chat với Bot và <strong>nhắn chữ "Hi" NGAY BÂY GIỜ!</strong>`;
      }, 1000);

      try {
        const res = await api("/api/zalo/get-chat-id", {
          method: "POST",
          body: JSON.stringify({ botToken, apiBaseUrl }),
        });

        clearInterval(timer);

        if (res.normalizedToken) {
          $("#cfg-zalo-token").value = res.normalizedToken;
        }
        if (res.apiBaseUrl) {
          $("#cfg-zalo-base").value = res.apiBaseUrl;
        }

        if (res.ok && Array.isArray(res.chats) && res.chats.length > 0) {
          const botLabel = res.botName ? ` (Bot: ${res.botName})` : "";
          if (res.chats.length === 1) {
            $("#cfg-zalo-chatid").value = res.chats[0].chatId;
            $("#cfg-zalo-enabled").checked = true;
            statusBox.className = "cloud-status-box ok";
            statusBox.innerHTML = `✅ <strong>Đã lấy được Chat ID thành công${esc(botLabel)}!</strong><br>Người nhắn: <strong>${esc(res.chats[0].name)}</strong> • Chat ID: <code>${esc(res.chats[0].chatId)}</code><br>Đừng quên bấm <strong>"💾 Lưu cài đặt &amp; Đồng bộ lên Cloud 24/7"</strong> bên dưới.`;
            showToast(`Đã tự động điền Zalo Chat ID của "${res.chats[0].name}"!`, "success");
          } else {
            statusBox.className = "cloud-status-box ok";
            statusBox.innerHTML = `✅ Tìm thấy ${res.chats.length} cuộc trò chuyện${esc(botLabel)}. Hãy bấm chọn tài khoản của bạn bên dưới:`;
            picker.classList.remove("hidden");
            picker.innerHTML = res.chats
              .map(
                (c) => `
                <button type="button" class="zalo-chat-option" data-cid="${esc(c.chatId)}">
                  <span><strong>${esc(c.name)}</strong> ${c.lastText ? `— "${esc(c.lastText)}"` : ""}</span>
                  <code>${esc(c.chatId)}</code>
                </button>`
              )
              .join("");
            $$(".zalo-chat-option", picker).forEach((b) => {
              b.addEventListener("click", () => {
                $("#cfg-zalo-chatid").value = b.dataset.cid;
                $("#cfg-zalo-enabled").checked = true;
                picker.classList.add("hidden");
                showToast("Đã chọn Zalo Chat ID!", "success");
              });
            });
          }
        } else {
          statusBox.className = "cloud-status-box error";
          const rawSnippet = res.raw ? `<br><small>Chi tiết Zalo trả về: <code>${esc(JSON.stringify(res.raw).slice(0, 260))}</code></small>` : "";
          statusBox.innerHTML = `❌ ${esc(res.error || "Chưa lấy được Chat ID")}${rawSnippet}`;
          showToast(res.error || "Chưa lấy được Chat ID", "error");
        }
      } finally {
        clearInterval(timer);
        btn.disabled = false;
        btn.textContent = origLabel;
      }
    });

    $("#btn-zalo-direct-test").addEventListener("click", async () => {
      const res = await api("/api/zalo/test", {
        method: "POST",
        body: JSON.stringify({
          botToken: $("#cfg-zalo-token").value.trim(),
          chatId: $("#cfg-zalo-chatid").value.trim(),
          apiBaseUrl: $("#cfg-zalo-base").value,
        }),
      });
      if (res.ok) {
        showToast(res.message || "Đã gửi tin nhắn kiểm tra Zalo thành công!", "success");
      } else {
        showToast(res.error || "Không gửi được tin nhắn Zalo", "error");
      }
    });

    $("#input-import-file").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!confirm("Khôi phục dữ liệu từ file sao lưu sẽ ghi đè dữ liệu hiện tại. Tiếp tục?")) return;
        const res = await api("/api/import", {
          method: "POST",
          body: JSON.stringify({ data: parsed }),
        });
        if (res.ok) {
          state.data = res.data;
          renderAll();
          showToast("Đã khôi phục dữ liệu thành công!", "success");
        } else {
          showToast(res.error || "File sao lưu không hợp lệ", "error");
        }
      } catch (err) {
        showToast(`Lỗi đọc file JSON: ${err.message}`, "error");
      } finally {
        e.target.value = "";
      }
    });
  }

  // ==================== BOOTSTRAP ====================
  async function loadInitialState() {
    const res = await api("/api/state");
    if (!res.ok) {
      showToast("Không tải được dữ liệu từ máy chủ cục bộ.", "error");
      return;
    }
    state.data = res.data;
    renderAll();
  }

  document.addEventListener("DOMContentLoaded", () => {
    initTheme();
    initNavigationAndModals();
    initTimetableEvents();
    initMonthlyEvents();
    initDeadlineEvents();
    initCloudEvents();
    updateClock();
    setInterval(updateClock, 1000);
    // Refresh countdowns every 30s
    setInterval(() => {
      if (state.data) {
        renderTimetable();
        renderDeadlines();
      }
    }, 30000);
    loadInitialState();
  });
})();
