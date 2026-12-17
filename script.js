(() => {
  'use strict';

  // ===== Hằng số =====
  const STORAGE_KEY = 'bai-tap-hang-ngay-v1';
  const BACKUP_KEY = 'bai-tap-hang-ngay-v1-backup';
  const MAX_COUNT = 9999;
  const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const WEEKDAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

  // ===== Tham chiếu phần tử =====
  const $ = (id) => document.getElementById(id);
  const els = {
    todayLabel: $('todayLabel'),
    countValue: $('countValue'),
    minusBtn: $('minusBtn'),
    plusBtn: $('plusBtn'),
    confirmBtn: $('confirmBtn'),
    cancelBtn: $('cancelBtn'),
    statusText: $('statusText'),
    streakCurrent: $('streakCurrent'),
    streakBest: $('streakBest'),
    totalDays: $('totalDays'),
    totalReps: $('totalReps'),
    prevMonth: $('prevMonth'),
    nextMonth: $('nextMonth'),
    monthTitle: $('monthTitle'),
    thisMonthBtn: $('thisMonthBtn'),
    calendarGrid: $('calendarGrid'),
    dayDetail: $('dayDetail'),
    resetBtn: $('resetBtn'),
    modal: $('modal'),
    modalTitle: $('modalTitle'),
    modalText: $('modalText'),
    modalCancel: $('modalCancel'),
    modalConfirm: $('modalConfirm'),
  };

  // ===== Hỗ trợ ngày tháng (theo giờ địa phương) =====
  const pad = (n) => String(n).padStart(2, '0');
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayKey = () => keyOf(new Date());
  const parseKey = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const shiftKey = (key, days) => {
    const d = parseKey(key);
    d.setDate(d.getDate() + days);
    return keyOf(d);
  };
  const displayDate = (key) => {
    const [y, m, d] = key.split('-');
    return `${d}/${m}/${y}`;
  };
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const toInt = (v) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? n : 0;
  };

  // ===== Trạng thái =====
  // state.records: { "YYYY-MM-DD": { status: "done", count } | { status: "skip", count: 0 } }
  // state.draft:   { date: "YYYY-MM-DD", count } — số đang chỉnh của hôm nay, chưa xác nhận
  let storageOk = true;
  let state = emptyState();
  let currentDay = todayKey();
  let selectedKey = null;
  let pendingAction = null;
  const startDate = new Date();
  let viewYear = startDate.getFullYear();
  let viewMonth = startDate.getMonth();

  // ===== Lưu trữ trên trình duyệt =====
  function emptyState() {
    return { records: {}, draft: null };
  }

  function sanitize(raw) {
    const out = emptyState();
    if (!raw || typeof raw !== 'object') return out;

    const recs = raw.records;
    if (recs && typeof recs === 'object') {
      for (const [key, rec] of Object.entries(recs)) {
        if (!DATE_KEY_RE.test(key) || !rec || typeof rec !== 'object') continue;
        if (rec.status === 'done') {
          const count = clamp(toInt(rec.count), 0, MAX_COUNT);
          if (count >= 1) out.records[key] = { status: 'done', count };
        } else if (rec.status === 'skip') {
          out.records[key] = { status: 'skip', count: 0 };
        }
      }
    }

    const d = raw.draft;
    if (d && typeof d === 'object' && DATE_KEY_RE.test(d.date)) {
      out.draft = { date: d.date, count: clamp(toInt(d.count), 0, MAX_COUNT) };
    }
    return out;
  }

  function loadState() {
    let raw;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      storageOk = false;
      return emptyState();
    }
    if (!raw) return emptyState();

    try {
      return sanitize(JSON.parse(raw));
    } catch (e) {
      // Dữ liệu bị hỏng: sao lưu lại trước khi ghi đè bằng dữ liệu mới
      try {
        localStorage.setItem(BACKUP_KEY, raw);
      } catch (_) { /* bỏ qua */ }
      return emptyState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      storageOk = true;
    } catch (e) {
      storageOk = false;
    }
  }

  function checkStorage() {
    try {
      localStorage.setItem('__kiem_tra__', '1');
      localStorage.removeItem('__kiem_tra__');
      storageOk = true;
    } catch (e) {
      storageOk = false;
    }
  }

  // ===== Bộ đếm và xác nhận =====
  function recordToday() {
    return state.records[currentDay] || null;
  }

  function isLocked() {
    return recordToday() !== null;
  }

  function getCount() {
    const rec = recordToday();
    if (rec) return rec.status === 'done' ? rec.count : 0;
    if (state.draft && state.draft.date === currentDay) return state.draft.count;
    return 0;
  }

  function changeCount(delta) {
    if (isLocked()) return;
    const next = clamp(getCount() + delta, 0, MAX_COUNT);
    state.draft = { date: currentDay, count: next };
    saveState();
    render();
  }

  function confirmToday() {
    const count = getCount();
    if (isLocked() || count < 1) return;
    state.records[currentDay] = { status: 'done', count };
    state.draft = null;
    saveState();
    render();
  }

  function cancelToday() {
    if (isLocked()) return;
    askConfirm({
      title: 'Hủy hôm nay?',
      text: 'Hôm nay sẽ được ghi là không tập và chuỗi sẽ bị gián đoạn. Mỗi ngày chỉ được xác nhận hoặc hủy một lần, sau khi chọn sẽ không đổi được.',
      okText: 'Hủy hôm nay',
      danger: true,
      onOk: () => {
        if (isLocked()) return;
        state.records[currentDay] = { status: 'skip', count: 0 };
        state.draft = null;
        saveState();
        render();
      },
    });
  }

  function resetAll() {
    askConfirm({
      title: 'Xóa toàn bộ dữ liệu?',
      text: 'Toàn bộ lịch sử, chuỗi và số liệu trên trình duyệt này sẽ bị xóa vĩnh viễn. Hành động này không thể hoàn tác.',
      okText: 'Xóa vĩnh viễn',
      danger: true,
      onOk: () => {
        state = emptyState();
        selectedKey = null;
        saveState();
        render();
      },
    });
  }

  // ===== Hộp xác nhận =====
  function askConfirm({ title, text, okText, danger, onOk }) {
    pendingAction = onOk;
    els.modalTitle.textContent = title;
    els.modalText.textContent = text;
    els.modalConfirm.textContent = okText;
    els.modalConfirm.className = 'btn ' + (danger ? 'btn-danger' : 'btn-confirm');
    els.modalCancel.textContent = 'Quay lại';
    els.modal.hidden = false;
    els.modalCancel.focus();
  }

  function closeModal() {
    els.modal.hidden = true;
    pendingAction = null;
  }

  // ===== Chuỗi và thống kê =====
  function computeStats() {
    const doneKeys = Object.keys(state.records)
      .filter((k) => state.records[k].status === 'done')
      .sort();
    const doneSet = new Set(doneKeys);

    let totalReps = 0;
    let best = 0;
    let run = 0;
    let prev = null;
    for (const key of doneKeys) {
      totalReps += state.records[key].count;
      run = prev !== null && shiftKey(prev, 1) === key ? run + 1 : 1;
      if (run > best) best = run;
      prev = key;
    }

    // Chuỗi hiện tại: nếu hôm nay chưa ghi nhận thì tính từ hôm qua,
    // nếu hôm nay đã hủy thì chuỗi bằng 0.
    let current = 0;
    const rec = recordToday();
    if (!rec || rec.status === 'done') {
      let key = doneSet.has(currentDay) ? currentDay : shiftKey(currentDay, -1);
      while (doneSet.has(key)) {
        current += 1;
        key = shiftKey(key, -1);
      }
    }

    return { current, best, totalDays: doneKeys.length, totalReps };
  }

  // ===== Hiển thị =====
  function renderHeader() {
    const d = parseKey(currentDay);
    els.todayLabel.textContent = `${WEEKDAY_NAMES[d.getDay()]}, ${displayDate(currentDay)}`;
  }

  function renderControls() {
    const rec = recordToday();
    const locked = rec !== null;
    const count = getCount();

    els.countValue.textContent = String(count);
    els.minusBtn.disabled = locked || count <= 0;
    els.plusBtn.disabled = locked || count >= MAX_COUNT;
    els.confirmBtn.disabled = locked || count < 1;
    els.cancelBtn.disabled = locked;

    let msg;
    if (rec && rec.status === 'done') {
      msg = `Đã xác nhận hôm nay: ${rec.count} lần. Hẹn gặp lại ngày mai!`;
    } else if (rec) {
      msg = 'Hôm nay đã được ghi là không tập. Ngày mai bắt đầu lại nhé!';
    } else if (count < 1) {
      msg = 'Dùng nút − và + để chọn số lần, rồi bấm Xác nhận.';
    } else {
      msg = 'Bấm Xác nhận để lưu. Mỗi ngày chỉ xác nhận hoặc hủy một lần.';
    }
    if (!storageOk) {
      msg = '⚠ Trình duyệt đang chặn lưu dữ liệu. Số liệu sẽ mất khi đóng trang.';
    }
    els.statusText.textContent = msg;
  }

  function renderStats() {
    const s = computeStats();
    els.streakCurrent.textContent = String(s.current);
    els.streakBest.textContent = String(s.best);
    els.totalDays.textContent = String(s.totalDays);
    els.totalReps.textContent = String(s.totalReps);
  }

  function renderCalendar() {
    els.monthTitle.textContent = `Tháng ${viewMonth + 1} năm ${viewYear}`;

    // Tuần bắt đầu từ Thứ hai: 0 = Thứ hai ... 6 = Chủ nhật
    const firstDow = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const frag = document.createDocumentFragment();

    for (let i = 0; i < firstDow; i++) {
      const blank = document.createElement('span');
      blank.className = 'day blank';
      frag.appendChild(blank);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${viewYear}-${pad(viewMonth + 1)}-${pad(day)}`;
      const rec = state.records[key];
      const classes = ['day'];

      if (rec) {
        classes.push(rec.status === 'done' ? 'done' : 'skip');
      } else if (key < currentDay) {
        classes.push('missed');
      }
      if (key === currentDay) classes.push('is-today');
      if (key === selectedKey) classes.push('is-selected');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = classes.join(' ');
      btn.textContent = String(day);
      btn.dataset.key = key;
      if (key > currentDay) btn.disabled = true;
      frag.appendChild(btn);
    }

    els.calendarGrid.replaceChildren(frag);
  }

  function renderDetail() {
    if (!selectedKey) {
      els.dayDetail.textContent = 'Chạm vào một ngày để xem chi tiết.';
      return;
    }

    const rec = state.records[selectedKey];
    const label = displayDate(selectedKey);
    let msg;
    if (rec && rec.status === 'done') {
      msg = `${label}: đã tập ${rec.count} lần.`;
    } else if (rec) {
      msg = `${label}: đã hủy, không tập.`;
    } else if (selectedKey === currentDay) {
      msg = `${label}: hôm nay chưa xác nhận.`;
    } else if (selectedKey < currentDay) {
      msg = `${label}: không có ghi nhận.`;
    } else {
      msg = `${label}: chưa đến ngày.`;
    }
    els.dayDetail.textContent = msg;
  }

  function render() {
    renderHeader();
    renderControls();
    renderStats();
    renderCalendar();
    renderDetail();
  }

  // ===== Sự kiện =====
  els.minusBtn.addEventListener('click', () => changeCount(-1));
  els.plusBtn.addEventListener('click', () => changeCount(1));
  els.confirmBtn.addEventListener('click', confirmToday);
  els.cancelBtn.addEventListener('click', cancelToday);
  els.resetBtn.addEventListener('click', resetAll);

  els.prevMonth.addEventListener('click', () => {
    viewMonth -= 1;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear -= 1;
    }
    renderCalendar();
  });

  els.nextMonth.addEventListener('click', () => {
    viewMonth += 1;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear += 1;
    }
    renderCalendar();
  });

  els.thisMonthBtn.addEventListener('click', () => {
    const now = parseKey(currentDay);
    viewYear = now.getFullYear();
    viewMonth = now.getMonth();
    renderCalendar();
  });

  els.calendarGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('button.day');
    if (!btn || btn.disabled) return;
    selectedKey = selectedKey === btn.dataset.key ? null : btn.dataset.key;
    renderCalendar();
    renderDetail();
  });

  els.modalConfirm.addEventListener('click', () => {
    const action = pendingAction;
    closeModal();
    if (action) action();
  });

  els.modalCancel.addEventListener('click', closeModal);

  els.modal.addEventListener('click', (e) => {
    if (e.target === els.modal) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.modal.hidden) closeModal();
  });

  // Sang ngày mới thì tự đặt lại bộ đếm về 0
  function syncDay() {
    const now = todayKey();
    if (now !== currentDay) {
      currentDay = now;
      render();
    }
  }

  setInterval(syncDay, 30 * 1000);

  // Khi quay lại tab, đọc lại dữ liệu đã lưu (đồng bộ giữa các tab)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (storageOk) state = loadState();
    syncDay();
    render();
  });

  // ===== Khởi động =====
  checkStorage();
  state = loadState();
  render();
})();
