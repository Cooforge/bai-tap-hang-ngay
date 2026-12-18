(function () {
  'use strict';

  // ===== Hằng số =====
  const STORAGE_KEY = 'baiTapHangNgay.v1';
  const BACKUP_KEY = STORAGE_KEY + '.sao-luu';
  const REMIND_MINUTES = 5;        // nhắc trước giờ tập 5 phút
  const SESSION_WINDOW_MIN = 60;   // sau giờ tập 60 phút vẫn hiện "Đến giờ tập"
  const MAX_COUNT = 9999;
  const GOAL_MAX = 99999;
  const MIN_MS = 60 * 1000;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_RE = /^\d{2}:\d{2}$/;

  // ===== Phần tử giao diện =====
  const $ = (id) => document.getElementById(id);
  const els = {
    todayDate: $('todayDate'),
    todayStatus: $('todayStatus'),
    counterHint: $('counterHint'),
    minusBtn: $('minusBtn'),
    plusBtn: $('plusBtn'),
    countDisplay: $('countDisplay'),
    cancelBtn: $('cancelBtn'),
    confirmBtn: $('confirmBtn'),
    goalCard: $('goalCard'),
    goalCurrent: $('goalCurrent'),
    goalTarget: $('goalTarget'),
    goalBar: $('goalBar'),
    goalFill: $('goalFill'),
    goalPercent: $('goalPercent'),
    goalStage: $('goalStage'),
    goalHint: $('goalHint'),
    goalForm: $('goalForm'),
    goalInput: $('goalInput'),
    goalClearBtn: $('goalClearBtn'),
    currentStreak: $('currentStreak'),
    bestStreak: $('bestStreak'),
    totalDays: $('totalDays'),
    scheduleTime: $('scheduleTime'),
    clearScheduleBtn: $('clearScheduleBtn'),
    countdownLabel: $('countdownLabel'),
    countdown: $('countdown'),
    countdownHint: $('countdownHint'),
    notifyBtn: $('notifyBtn'),
    prevMonth: $('prevMonth'),
    nextMonth: $('nextMonth'),
    monthTitle: $('monthTitle'),
    calendar: $('calendar'),
    monthSummary: $('monthSummary'),
    resetBtn: $('resetBtn'),
    resetModal: $('resetModal'),
    resetCancel: $('resetCancel'),
    resetConfirm: $('resetConfirm'),
    reminderBanner: $('reminderBanner'),
    reminderText: $('reminderText'),
    reminderClose: $('reminderClose'),
    toast: $('toast')
  };

  // ===== Tiện ích ngày giờ =====
  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const todayKey = () => dateKey(new Date());
  const keyToDate = (key) => {
    const p = key.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  };
  const addDays = (key, n) => {
    const d = keyToDate(key);
    d.setDate(d.getDate() + n);
    return dateKey(d);
  };
  const timeParts = (t) => t.split(':').map(Number); // [giờ, phút]

  // ===== Lưu trữ tự động (localStorage) =====
  let loadedCorrupt = false;
  let viewYear = 0;
  let viewMonth = 0;
  let lastDay = '';
  let audioCtx = null;
  let toastTimer = null;

  const emptyState = () => ({ records: {}, schedule: null, reminderSent: null, goal: null });

  function loadState() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      return emptyState();
    }
    if (!raw) return emptyState();

    let data = null;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      // Dữ liệu bị hỏng: sao lưu nguyên bản rồi bắt đầu lại, không ghi đè mất
      loadedCorrupt = true;
      try { localStorage.setItem(BACKUP_KEY, raw); } catch (_) { /* bỏ qua */ }
      return emptyState();
    }

    const s = emptyState();
    if (data && typeof data === 'object') {
      if (data.records && typeof data.records === 'object') s.records = data.records;
      if (typeof data.schedule === 'string' && TIME_RE.test(data.schedule)) s.schedule = data.schedule;
      if (typeof data.reminderSent === 'string') s.reminderSent = data.reminderSent;
      if (data.goal && typeof data.goal === 'object') {
        const t = Number(data.goal.target);
        if (Number.isInteger(t) && t >= 1 && t <= GOAL_MAX) s.goal = { target: t };
      }
    }
    return s;
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      showToast('Không lưu được dữ liệu. Hãy kiểm tra trình duyệt có đang chặn lưu trữ không.');
      return false;
    }
  }

  // ===== Bản ghi theo ngày =====
  // records["YYYY-MM-DD"] = { count: số lần, status: null | "done" | "skip" }
  function getRecord(key) {
    const r = state.records[key];
    if (!r || typeof r !== 'object') return { count: 0, status: null };
    const status = r.status === 'done' || r.status === 'skip' ? r.status : null;
    const count = Number.isInteger(r.count) && r.count > 0 ? Math.min(r.count, MAX_COUNT) : 0;
    return { count: status === 'skip' ? 0 : count, status: status };
  }

  const isDone = (key) => getRecord(key).status === 'done';

  function recordKeys() {
    return Object.keys(state.records).filter((k) => DATE_RE.test(k)).sort();
  }

  function doneKeys() {
    return recordKeys().filter((k) => isDone(k));
  }

  // ===== Chuỗi =====
  function currentStreak() {
    const today = todayKey();
    const todayStatus = getRecord(today).status;
    if (todayStatus === 'skip') return 0;
    // Hôm nay chưa chốt thì chuỗi vẫn tính từ hôm qua
    let key = todayStatus === 'done' ? today : addDays(today, -1);
    let n = 0;
    while (isDone(key)) {
      n++;
      key = addDays(key, -1);
    }
    return n;
  }

  function bestStreak() {
    let best = 0;
    let run = 0;
    let prev = null;
    for (const k of doneKeys()) {
      run = prev !== null && addDays(prev, 1) === k ? run + 1 : 1;
      if (run > best) best = run;
      prev = k;
    }
    return best;
  }

  // ===== Bộ đếm và xác nhận hôm nay =====
  function adjustCount(delta) {
    const key = todayKey();
    const rec = getRecord(key);
    if (rec.status) return;
    const next = Math.min(MAX_COUNT, Math.max(0, rec.count + delta));
    state.records[key] = { count: next, status: null };
    saveState();
    renderCounter();
  }

  function confirmToday() {
    const key = todayKey();
    const rec = getRecord(key);
    if (rec.status || rec.count < 1) return;
    const ok = window.confirm(
      'Xác nhận hôm nay đã tập ' + rec.count + ' lần?\nMỗi ngày chỉ được chốt một lần.'
    );
    if (!ok) return;
    state.records[key] = { count: rec.count, status: 'done' };
    saveState();
    render();
  }

  function cancelToday() {
    const key = todayKey();
    if (getRecord(key).status) return;
    const ok = window.confirm(
      'Hôm nay không tập? Hủy sẽ ghi nhận là bỏ ngày hôm nay và không thể đổi lại.'
    );
    if (!ok) return;
    state.records[key] = { count: 0, status: 'skip' };
    saveState();
    render();
  }

  // ===== Mục tiêu mỗi ngày (gắn với bộ đếm) =====
  // Mục tiêu là số lần tập cần đạt trong ngày. Số đang đếm hôm nay được so với mục tiêu,
  // màu đổi theo tiến độ và đổi ngay khi bấm + hoặc −.

  // Giai đoạn 0–4 quyết định màu sắc hiển thị
  function goalStage(pct) {
    if (pct >= 100) return { index: 4, label: 'Hoàn thành!' };
    if (pct >= 75) return { index: 3, label: 'Sắp về đích' };
    if (pct >= 50) return { index: 2, label: 'Quá nửa chặng' };
    if (pct >= 25) return { index: 1, label: 'Đang tiến bộ' };
    return { index: 0, label: 'Mới bắt đầu' };
  }

  function goalHintText(rec, target, count) {
    if (rec.status === 'skip') {
      return 'Hôm nay đã chọn Hủy nên không tính vào mục tiêu.';
    }
    if (rec.status === 'done') {
      return count >= target
        ? 'Đã chốt ' + count + '/' + target + ' lần, đạt mục tiêu hôm nay!'
        : 'Đã chốt ' + count + '/' + target + ' lần, chưa đạt mục tiêu hôm nay.';
    }
    return count >= target
      ? 'Đã đạt mục tiêu hôm nay! Bấm Xác nhận để chốt.'
      : 'Còn ' + (target - count) + ' lần nữa để đạt mục tiêu hôm nay.';
  }

  function renderGoal() {
    const g = state.goal;
    const rec = getRecord(todayKey());
    const count = rec.count;

    if (!g) {
      els.goalCard.dataset.stage = 'none';
      els.goalCurrent.textContent = String(count);
      els.goalTarget.textContent = '--';
      els.goalFill.style.width = '0%';
      els.goalBar.setAttribute('aria-valuenow', '0');
      els.goalPercent.textContent = '--';
      els.goalStage.textContent = 'Chưa đặt';
      els.goalHint.textContent = 'Nhập số lần bạn muốn tập mỗi ngày, ví dụ 100, rồi bấm Lưu mục tiêu.';
      els.goalClearBtn.disabled = true;
      return;
    }

    const pct = Math.min(100, Math.floor((count * 100) / g.target));
    const stage = goalStage(pct);

    els.goalCard.dataset.stage = String(stage.index);
    els.goalCurrent.textContent = String(count);
    els.goalTarget.textContent = String(g.target);
    els.goalFill.style.width = Math.min(100, (count * 100) / g.target) + '%';
    els.goalBar.setAttribute('aria-valuenow', String(pct));
    els.goalPercent.textContent = pct + '%';
    els.goalStage.textContent = stage.label;
    els.goalClearBtn.disabled = false;
    els.goalHint.textContent = goalHintText(rec, g.target, count);
  }

  // Điền lại form theo mục tiêu đang lưu (khi tải trang, sau khi lưu, bỏ hoặc xóa dữ liệu)
  function syncGoalForm() {
    els.goalInput.value = state.goal ? String(state.goal.target) : '';
  }

  function saveGoal(e) {
    if (e) e.preventDefault();
    const raw = els.goalInput.value.trim();
    const target = Number(raw);
    if (raw === '' || !Number.isInteger(target) || target < 1 || target > GOAL_MAX) {
      showToast('Nhập số mục tiêu là số nguyên từ 1 đến ' + GOAL_MAX + '.');
      els.goalInput.focus();
      return;
    }
    state.goal = { target: target };
    if (!saveState()) return;
    render();
    showToast('Đã lưu mục tiêu: ' + target + ' lần mỗi ngày.');
  }

  function clearGoal() {
    if (!state.goal) return;
    state.goal = null;
    saveState();
    syncGoalForm();
    render();
    showToast('Đã bỏ mục tiêu.');
  }

  // ===== Giờ tập, đếm ngược và nhắc nhở =====
  function setSchedule(value) {
    state.schedule = TIME_RE.test(value) ? value : null;
    state.reminderSent = null;
    saveState();
    els.scheduleTime.value = state.schedule || '';
    updateCountdown();
    checkReminder();
  }

  // Giờ tập của chính hôm nay (có thể đã qua)
  function todayOccurrence() {
    const parts = timeParts(state.schedule);
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate(), parts[0], parts[1], 0, 0);
  }

  // Lần giờ tập kế tiếp kể từ thời điểm "from"
  function nextOccurrence(from) {
    const parts = timeParts(state.schedule);
    const t = new Date(from.getFullYear(), from.getMonth(), from.getDate(), parts[0], parts[1], 0, 0);
    if (t.getTime() <= from.getTime()) t.setDate(t.getDate() + 1);
    return t;
  }

  function updateCountdown() {
    if (!state.schedule) {
      els.countdownLabel.textContent = 'Chưa đặt giờ tập';
      els.countdown.textContent = '--:--:--';
      els.countdownHint.textContent = 'Chọn giờ tập để xem đếm ngược. App sẽ nhắc trước ' + REMIND_MINUTES + ' phút.';
      return;
    }

    const now = new Date();
    const sinceStart = now.getTime() - todayOccurrence().getTime();
    const decided = getRecord(todayKey()).status !== null;

    if (!decided && sinceStart >= 0 && sinceStart < SESSION_WINDOW_MIN * MIN_MS) {
      els.countdownLabel.textContent = 'Đến giờ tập rồi!';
      els.countdown.textContent = '00:00:00';
      els.countdownHint.textContent = 'Tập xong thì nhập số lần và bấm Xác nhận.';
      return;
    }

    const target = nextOccurrence(now);
    const secs = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;

    const remind = new Date(target.getTime() - REMIND_MINUTES * MIN_MS);
    let remindText;
    if (remind.getTime() > now.getTime()) {
      const when = dateKey(target) === todayKey() ? 'hôm nay' : 'ngày mai';
      remindText = 'Nhắc lúc ' + pad(remind.getHours()) + ':' + pad(remind.getMinutes()) +
        ' ' + when + ', trước ' + REMIND_MINUTES + ' phút.';
    } else {
      remindText = 'Đã qua giờ nhắc, đang chờ đến giờ tập.';
    }

    els.countdownLabel.textContent = 'Còn lại đến giờ tập (' + state.schedule + ')';
    els.countdown.textContent = pad(h) + ':' + pad(m) + ':' + pad(s);
    els.countdownHint.textContent = remindText;
  }

  function checkReminder() {
    if (!state.schedule) return;
    const now = new Date();
    const target = nextOccurrence(now);
    const key = dateKey(target);

    if (getRecord(key).status !== null) return;   // buổi này đã chốt
    if (state.reminderSent === key) return;       // đã nhắc buổi này rồi

    const remindAt = target.getTime() - REMIND_MINUTES * MIN_MS;
    if (now.getTime() >= remindAt && now.getTime() < target.getTime()) {
      state.reminderSent = key;
      saveState();
      fireReminder(target);
    }
  }

  function fireReminder(target) {
    const msg = 'Còn ' + REMIND_MINUTES + ' phút nữa đến giờ tập (' +
      pad(target.getHours()) + ':' + pad(target.getMinutes()) + '). Chuẩn bị nào!';
    els.reminderText.textContent = msg;
    els.reminderBanner.classList.remove('hidden');
    playChime();
    if (navigator.vibrate) {
      try { navigator.vibrate([300, 150, 300]); } catch (e) { /* không hỗ trợ */ }
    }
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('Bài Tập Hằng Ngày', { body: msg });
      } catch (e) {
        // Android Chrome không cho tạo thông báo trực tiếp; banner và âm báo vẫn hiện
      }
    }
  }

  // ===== Âm báo (sinh bằng Web Audio, không cần file) =====
  function unlockAudio() {
    if (audioCtx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {
      audioCtx = null;
    }
  }

  function playChime() {
    if (!audioCtx) return;
    try {
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      [0, 0.3, 0.6].forEach(function (offset) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, t0 + offset);
        gain.gain.exponentialRampToValueAtTime(0.25, t0 + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.22);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t0 + offset);
        osc.stop(t0 + offset + 0.25);
      });
    } catch (e) { /* không phát được âm */ }
  }

  // ===== Thông báo hệ thống =====
  function updateNotifyButton() {
    const btn = els.notifyBtn;
    if (!('Notification' in window)) {
      btn.disabled = true;
      btn.textContent = 'Trình duyệt không hỗ trợ thông báo';
      return;
    }
    if (Notification.permission === 'granted') {
      btn.disabled = true;
      btn.textContent = 'Thông báo hệ thống đã bật';
    } else if (Notification.permission === 'denied') {
      btn.disabled = true;
      btn.textContent = 'Thông báo đang bị chặn trong trình duyệt';
    } else {
      btn.disabled = false;
      btn.textContent = 'Bật thông báo hệ thống';
    }
  }

  function requestNotifications() {
    if (!('Notification' in window)) return;
    Notification.requestPermission().then(updateNotifyButton, updateNotifyButton);
  }

  // ===== Lịch tháng =====
  function shiftMonth(delta) {
    const d = new Date(viewYear, viewMonth + delta, 1);
    viewYear = d.getFullYear();
    viewMonth = d.getMonth();
    renderCalendar();
  }

  function renderCalendar() {
    const today = todayKey();
    const keys = recordKeys();
    const firstKey = keys.length ? keys[0] : today;   // chỉ đếm "chưa ghi" từ lần đầu dùng app
    const first = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const offset = (first.getDay() + 6) % 7;          // tuần bắt đầu từ Thứ Hai

    els.monthTitle.textContent = 'Tháng ' + (viewMonth + 1) + ' / ' + viewYear;
    els.calendar.textContent = '';

    const frag = document.createDocumentFragment();
    for (let i = 0; i < offset; i++) {
      const blank = document.createElement('div');
      blank.className = 'cell empty';
      frag.appendChild(blank);
    }

    let done = 0;
    let skip = 0;
    let pending = 0;

    for (let day = 1; day <= daysInMonth; day++) {
      const key = viewYear + '-' + pad(viewMonth + 1) + '-' + pad(day);
      const rec = getRecord(key);
      const classes = ['cell'];
      let mark = '';

      if (key === today) classes.push('today');

      if (key > today) {
        classes.push('future');
      } else if (rec.status === 'done') {
        classes.push('done');
        mark = String(rec.count);
        done++;
      } else if (rec.status === 'skip') {
        classes.push('skip');
        mark = '×';
        skip++;
      } else if (key < today && key >= firstKey) {
        classes.push('pending');
        pending++;
      }

      const cell = document.createElement('div');
      cell.className = classes.join(' ');

      const num = document.createElement('span');
      num.textContent = String(day);
      cell.appendChild(num);

      if (mark) {
        const markEl = document.createElement('span');
        markEl.className = 'day-mark';
        markEl.textContent = mark;
        cell.appendChild(markEl);
      }
      frag.appendChild(cell);
    }

    els.calendar.appendChild(frag);
    els.monthSummary.textContent =
      done + ' ngày đã tập · ' + skip + ' ngày bỏ · ' + pending + ' ngày chưa ghi';
  }

  // ===== Hiển thị =====
  function renderDate() {
    els.todayDate.textContent = new Date().toLocaleDateString('vi-VN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  }

  function renderCounter() {
    const rec = getRecord(todayKey());
    const locked = rec.status !== null;

    els.countDisplay.textContent = String(rec.count);
    els.minusBtn.disabled = locked || rec.count <= 0;
    els.plusBtn.disabled = locked || rec.count >= MAX_COUNT;
    els.confirmBtn.disabled = locked || rec.count < 1;
    els.cancelBtn.disabled = locked;

    if (rec.status === 'done') {
      els.todayStatus.textContent = 'Đã xác nhận: ' + rec.count + ' lần tập hôm nay';
      els.todayStatus.className = 'status status-done';
      els.counterHint.textContent = 'Xong rồi! Mỗi ngày chỉ chốt một lần. Hẹn gặp lại ngày mai.';
    } else if (rec.status === 'skip') {
      els.todayStatus.textContent = 'Hôm nay đã chọn Hủy (không tập)';
      els.todayStatus.className = 'status status-skip';
      els.counterHint.textContent = 'Mỗi ngày chỉ chọn một lần. Ngày mai bắt đầu lại.';
    } else {
      els.todayStatus.textContent = 'Chưa ghi nhận hôm nay';
      els.todayStatus.className = 'status';
      els.counterHint.textContent = rec.count < 1
        ? 'Bấm + để nhập số lần tập. Nếu hôm nay không tập, bấm Hủy.'
        : 'Số đang nhập được lưu tự động. Bấm Xác nhận để chốt hôm nay.';
    }

    renderGoal();
  }

  function renderStats() {
    els.currentStreak.textContent = String(currentStreak());
    els.bestStreak.textContent = String(bestStreak());
    els.totalDays.textContent = String(doneKeys().length);
  }

  function render() {
    renderDate();
    renderCounter();
    renderStats();
    renderCalendar();
    updateCountdown();
  }

  // ===== Thông báo nhỏ =====
  function showToast(text) {
    els.toast.textContent = text;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.add('hidden');
    }, 3500);
  }

  // ===== Xóa toàn bộ dữ liệu (có xác nhận) =====
  function openReset() {
    els.resetModal.classList.remove('hidden');
    els.resetCancel.focus();
  }

  function closeReset() {
    els.resetModal.classList.add('hidden');
  }

  function wipeAll() {
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(BACKUP_KEY);
    } catch (e) { /* bỏ qua */ }
    state = emptyState();
    loadedCorrupt = false;
    const n = new Date();
    viewYear = n.getFullYear();
    viewMonth = n.getMonth();
    els.reminderBanner.classList.add('hidden');
    els.scheduleTime.value = '';
    syncGoalForm();
    closeReset();
    render();
    showToast('Đã xóa toàn bộ dữ liệu.');
  }

  // ===== Vòng cập nhật mỗi giây =====
  function tick() {
    const t = todayKey();
    if (t !== lastDay) {
      // Sang ngày mới: làm mới lịch, bỏ banner cũ, bộ đếm về 0
      lastDay = t;
      const n = new Date();
      viewYear = n.getFullYear();
      viewMonth = n.getMonth();
      els.reminderBanner.classList.add('hidden');
      render();
    }
    updateCountdown();
    checkReminder();
  }

  // ===== Gắn sự kiện =====
  function bindEvents() {
    els.minusBtn.addEventListener('click', function () { adjustCount(-1); });
    els.plusBtn.addEventListener('click', function () { adjustCount(1); });
    els.confirmBtn.addEventListener('click', confirmToday);
    els.cancelBtn.addEventListener('click', cancelToday);

    els.goalForm.addEventListener('submit', saveGoal);
    els.goalClearBtn.addEventListener('click', clearGoal);

    els.scheduleTime.addEventListener('change', function () {
      setSchedule(els.scheduleTime.value);
    });
    els.clearScheduleBtn.addEventListener('click', function () {
      setSchedule('');
    });
    els.notifyBtn.addEventListener('click', requestNotifications);

    els.prevMonth.addEventListener('click', function () { shiftMonth(-1); });
    els.nextMonth.addEventListener('click', function () { shiftMonth(1); });

    els.reminderClose.addEventListener('click', function () {
      els.reminderBanner.classList.add('hidden');
    });

    els.resetBtn.addEventListener('click', openReset);
    els.resetCancel.addEventListener('click', closeReset);
    els.resetConfirm.addEventListener('click', wipeAll);
    els.resetModal.addEventListener('click', function (e) {
      if (e.target === els.resetModal) closeReset();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeReset();
    });

    document.addEventListener('pointerdown', unlockAudio);
    document.addEventListener('visibilitychange', tick);
  }

  function init() {
    const n = new Date();
    viewYear = n.getFullYear();
    viewMonth = n.getMonth();
    lastDay = todayKey();

    els.scheduleTime.value = state.schedule || '';
    syncGoalForm();
    bindEvents();
    updateNotifyButton();
    render();

    if (loadedCorrupt) {
      showToast('Dữ liệu cũ bị lỗi nên đã được sao lưu. Bắt đầu ghi lại từ hôm nay.');
    }

    setInterval(tick, 1000);
    tick();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
