(() => {
  'use strict';

  // ===== CẤU HÌNH GOOGLE CALENDAR (chỉ làm một lần) =====
  // 1. Vào https://console.cloud.google.com và tạo một project mới.
  // 2. Vào "APIs & Services" > "Library", tìm và bật "Google Calendar API".
  // 3. Vào "APIs & Services" > "OAuth consent screen": chọn External,
  //    điền tên ứng dụng, rồi thêm email Google của bạn vào "Test users".
  // 4. Vào "APIs & Services" > "Credentials" > "Create credentials" > "OAuth client ID",
  //    chọn loại "Web application". Ở "Authorized JavaScript origins" thêm:
  //    https://TEN_DANG_NHAP.github.io   (chỉ tên miền, không có đường dẫn)
  // 5. Copy "Client ID" (dạng xxxx.apps.googleusercontent.com) và dán vào dòng bên dưới.
  const GOOGLE_CLIENT_ID = '';

  const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
  const CALENDAR_EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
  const EVENT_TITLE = 'Bài tập hằng ngày';
  const EVENT_MINUTES = 30; // thời lượng buổi tập trên lịch
  const PREP_MINUTES = 5;   // nhắc chuẩn bị trước giờ tập

  // ===== Hằng số lưu trữ =====
  const STORAGE_KEY = 'bai-tap-hang-ngay-v1';
  const BACKUP_KEY = 'bai-tap-hang-ngay-v1-backup';
  const MAX_COUNT = 9999;
  const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const WEEKDAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

  // ===== Tham chiếu phần tử =====
  const $ = (id) => document.getElementById(id);
  const els = {
    todayLabel: $('todayLabel'),
    sessionCountdownWrap: $('sessionCountdownWrap'),
    sessionCountdown: $('sessionCountdown'),
    dayCountdownWrap: $('dayCountdownWrap'),
    countdown: $('countdown'),
    countValue: $('countValue'),
    minusBtn: $('minusBtn'),
    plusBtn: $('plusBtn'),
    confirmBtn: $('confirmBtn'),
    cancelBtn: $('cancelBtn'),
    statusText: $('statusText'),
    alertBanner: $('alertBanner'),
    alertText: $('alertText'),
    alertClose: $('alertClose'),
    startTime: $('startTime'),
    soundToggle: $('soundToggle'),
    scheduleBtn: $('scheduleBtn'),
    unscheduleBtn: $('unscheduleBtn'),
    scheduleStatus: $('scheduleStatus'),
    testSoundBtn: $('testSoundBtn'),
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

  // ===== Hỗ trợ ngày giờ (theo giờ địa phương) =====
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
  const formatHms = (totalSec) => {
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  };

  // ===== Trạng thái =====
  // records:  { "YYYY-MM-DD": { status: "done", count } | { status: "skip", count: 0 } }
  // draft:    { date, count } — số đang chỉnh của hôm nay, chưa xác nhận
  // settings: { startTime "HH:MM" | null, eventId | null, scheduledTime | null, sound }
  let storageOk = true;
  let state = emptyState();
  let currentDay = todayKey();
  let selectedKey = null;
  let pendingAction = null;
  let scheduleMsg = null;
  let scheduleIsError = false;
  let alertTimer = null;
  let alertState = { prepKey: null, startKey: null, beepKey: null };
  const startDate = new Date();
  let viewYear = startDate.getFullYear();
  let viewMonth = startDate.getMonth();

  // ===== Lưu trữ trên trình duyệt =====
  function emptySettings() {
    return { startTime: null, eventId: null, scheduledTime: null, sound: true };
  }

  function emptyState() {
    return { records: {}, draft: null, settings: emptySettings() };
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

    const s = raw.settings;
    if (s && typeof s === 'object') {
      out.settings = {
        startTime: TIME_RE.test(s.startTime) ? s.startTime : null,
        eventId: typeof s.eventId === 'string' && s.eventId ? s.eventId : null,
        scheduledTime: TIME_RE.test(s.scheduledTime) ? s.scheduledTime : null,
        sound: typeof s.sound === 'boolean' ? s.sound : true,
      };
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
    const googleNote = state.settings.eventId
      ? ' Lịch lặp trên Google Calendar sẽ KHÔNG tự xóa, hãy xóa trong Google Calendar nếu không cần nữa.'
      : '';
    askConfirm({
      title: 'Xóa toàn bộ dữ liệu?',
      text: 'Toàn bộ lịch sử, chuỗi, giờ tập và số liệu trên trình duyệt này sẽ bị xóa vĩnh viễn. Hành động này không thể hoàn tác.' + googleNote,
      okText: 'Xóa vĩnh viễn',
      danger: true,
      onOk: () => {
        state = emptyState();
        selectedKey = null;
        scheduleMsg = null;
        alertState = { prepKey: null, startKey: null, beepKey: null };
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

  // ===== Giờ bắt đầu tập =====
  function startOn(dayKey) {
    const hhmm = state.settings.startTime;
    if (!hhmm) return null;
    const [h, m] = hhmm.split(':').map(Number);
    const d = parseKey(dayKey);
    d.setHours(h, m, 0, 0);
    return d;
  }

  // Lần bắt đầu tiếp theo (hôm nay nếu chưa qua, không thì ngày mai)
  function nextStartDate() {
    let d = startOn(todayKey());
    if (d && d.getTime() < Date.now()) d = startOn(shiftKey(todayKey(), 1));
    return d;
  }

  // Mỗi 250ms: nhắc chuẩn bị, đếm ngược 5-4-3-2-1 và báo bắt đầu
  function checkSessionAlerts() {
    const hhmm = state.settings.startTime;
    if (!hhmm) return;

    const start = startOn(currentDay);
    const diff = start.getTime() - Date.now();
    const stamp = `${currentDay} ${hhmm}`;

    if (diff > 0 && diff <= PREP_MINUTES * 60 * 1000 && alertState.prepKey !== stamp) {
      alertState.prepKey = stamp;
      showAlert(`Chuẩn bị tập: còn ${PREP_MINUTES} phút nữa là đến ${hhmm}.`);
      playPrepChime();
    }

    if (diff > 0 && diff <= 5000) {
      const sec = Math.ceil(diff / 1000);
      const beepKey = `${stamp}#${sec}`;
      if (alertState.beepKey !== beepKey) {
        alertState.beepKey = beepKey;
        playCountBeep();
      }
    }

    if (diff <= 0 && diff > -1000 && alertState.startKey !== stamp) {
      alertState.startKey = stamp;
      showAlert('Đến giờ tập rồi! Bắt đầu thôi.', 30000);
      playStartTone();
    }
  }

  // ===== Thông báo trên màn hình =====
  function showAlert(text, autoHideMs) {
    els.alertText.textContent = text;
    els.alertBanner.hidden = false;
    clearTimeout(alertTimer);
    if (autoHideMs) alertTimer = setTimeout(hideAlert, autoHideMs);
  }

  function hideAlert() {
    clearTimeout(alertTimer);
    els.alertBanner.hidden = true;
  }

  // ===== Âm thanh (Web Audio, không cần file) =====
  let audioCtx = null;

  function getAudioCtx() {
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch (e) {
      return null;
    }
  }

  function tone(freq, offsetSec, durSec) {
    const ctx = getAudioCtx();
    if (!ctx || !state.settings.sound) return;
    const t0 = ctx.currentTime + offsetSec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.4, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + durSec + 0.05);
  }

  const playCountBeep = () => tone(523, 0, 0.18);
  const playPrepChime = () => { tone(660, 0, 0.2); tone(880, 0.25, 0.3); };
  const playStartTone = () => { tone(1047, 0, 0.8); };

  // ===== Google Calendar =====
  let tokenClient = null;
  let pendingToken = null;
  let accessToken = null;
  let accessTokenExpiresAt = 0;

  // Gọi đồng bộ ngay trong sự kiện bấm nút để trình duyệt không chặn cửa sổ đăng nhập
  function getAccessToken() {
    return new Promise((resolve, reject) => {
      if (accessToken && Date.now() < accessTokenExpiresAt - 60 * 1000) {
        resolve(accessToken);
        return;
      }
      if (!window.google || !google.accounts || !google.accounts.oauth2) {
        reject(new Error('chưa tải xong Google, kiểm tra mạng rồi thử lại'));
        return;
      }
      if (!tokenClient) {
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: GOOGLE_CLIENT_ID,
          scope: GOOGLE_SCOPE,
          callback: (resp) => {
            const p = pendingToken;
            pendingToken = null;
            if (!p) return;
            if (resp.error) {
              p.reject(new Error(resp.error_description || resp.error));
              return;
            }
            accessToken = resp.access_token;
            accessTokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
            p.resolve(accessToken);
          },
          error_callback: (err) => {
            const p = pendingToken;
            pendingToken = null;
            if (p) p.reject(new Error(err && err.type ? `đăng nhập Google bị dừng (${err.type})` : 'đăng nhập Google bị dừng'));
          },
        });
      }
      pendingToken = { resolve, reject };
      tokenClient.requestAccessToken({});
    });
  }

  async function callCalendar(method, url, token, body) {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) accessToken = null; // phiên hết hạn, lần sau sẽ đăng nhập lại
    return res;
  }

  async function readError(res) {
    const data = await res.json().catch(() => null);
    return (data && data.error && data.error.message) || `lỗi HTTP ${res.status}`;
  }

  async function deleteEvent(token, eventId) {
    const res = await callCalendar('DELETE', `${CALENDAR_EVENTS_URL}/${encodeURIComponent(eventId)}`, token);
    // 404/410: lịch đã bị xóa trên Google, coi như xong
    if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(await readError(res));
  }

  // "YYYY-MM-DDTHH:MM:SS" theo giờ địa phương, kèm timeZone riêng
  function localIso(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
  }

  function buildEventBody(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    const start = new Date();
    start.setHours(h, m, 0, 0);
    if (start.getTime() <= Date.now()) start.setDate(start.getDate() + 1);
    const end = new Date(start.getTime() + EVENT_MINUTES * 60 * 1000);
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh';

    return {
      summary: EVENT_TITLE,
      description: `Chuẩn bị trước ${PREP_MINUTES} phút. Mở trang Bài tập hằng ngày để đếm ngược và xác nhận số lần tập.`,
      start: { dateTime: localIso(start), timeZone },
      end: { dateTime: localIso(end), timeZone },
      recurrence: ['RRULE:FREQ=DAILY'],
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: PREP_MINUTES },
          { method: 'popup', minutes: 0 },
        ],
      },
    };
  }

  async function scheduleOnGoogle() {
    const hhmm = state.settings.startTime;
    if (!hhmm) {
      setScheduleMsg('Hãy chọn giờ bắt đầu tập trước.', true);
      return;
    }
    if (!GOOGLE_CLIENT_ID) {
      setScheduleMsg('Chưa điền GOOGLE_CLIENT_ID trong script.js, xem hướng dẫn ở đầu file.', true);
      return;
    }

    setScheduleMsg('Đang kết nối Google Calendar...');
    try {
      const token = await getAccessToken();
      // Nếu đã có lịch cũ (đổi giờ hoặc đặt lại) thì xóa trước để không bị trùng
      if (state.settings.eventId) await deleteEvent(token, state.settings.eventId);

      const res = await callCalendar('POST', CALENDAR_EVENTS_URL, token, buildEventBody(hhmm));
      if (!res.ok) throw new Error(await readError(res));
      const created = await res.json();

      state.settings.eventId = created.id;
      state.settings.scheduledTime = hhmm;
      saveState();
      setScheduleMsg(`Đã đặt lịch: hằng ngày lúc ${hhmm}, nhắc trước ${PREP_MINUTES} phút.`);
    } catch (err) {
      setScheduleMsg(`Không đặt được lịch: ${err.message}`, true);
    }
  }

  function unscheduleOnGoogle() {
    if (!state.settings.eventId) return;
    askConfirm({
      title: 'Hủy lịch trên Google?',
      text: 'Lịch lặp hằng ngày trong Google Calendar sẽ bị xóa, nhắc nhở trên điện thoại cũng sẽ mất.',
      okText: 'Hủy lịch',
      danger: true,
      onOk: async () => {
        const eventId = state.settings.eventId;
        setScheduleMsg('Đang xóa lịch trên Google Calendar...');
        try {
          const token = await getAccessToken();
          await deleteEvent(token, eventId);
          state.settings.eventId = null;
          state.settings.scheduledTime = null;
          saveState();
          setScheduleMsg('Đã hủy lịch trên Google Calendar.');
        } catch (err) {
          setScheduleMsg(`Không hủy được lịch: ${err.message}`, true);
        }
      },
    });
  }

  function setScheduleMsg(msg, isError) {
    scheduleMsg = msg;
    scheduleIsError = !!isError;
    renderSchedule();
  }

  function scheduleInfo() {
    const s = state.settings;
    if (!s.startTime) return 'Chọn giờ bắt đầu tập để đếm ngược và đặt lịch.';
    if (s.eventId && s.scheduledTime === s.startTime) {
      return `Đã đặt lịch Google: hằng ngày lúc ${s.startTime}, nhắc trước ${PREP_MINUTES} phút.`;
    }
    if (s.eventId) {
      return `Lịch Google đang ở ${s.scheduledTime}. Bấm "Đặt lịch Google" để đổi sang ${s.startTime}.`;
    }
    return `Bấm "Đặt lịch Google" để tạo lịch lặp hằng ngày lúc ${s.startTime}.`;
  }

  // ===== Đếm ngược =====
  function renderCountdown() {
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const totalSec = Math.max(0, Math.floor((nextMidnight.getTime() - now.getTime()) / 1000));

    els.countdown.textContent = formatHms(totalSec);
    // Còn dưới 1 giờ mà chưa chốt thì đổi màu cảnh báo
    els.dayCountdownWrap.classList.toggle('urgent', !isLocked() && totalSec <= 3600);
  }

  function renderSessionCountdown() {
    const hasStart = !!state.settings.startTime;
    els.sessionCountdownWrap.hidden = !hasStart;
    if (!hasStart) return;

    const next = nextStartDate();
    const totalSec = Math.max(0, Math.floor((next.getTime() - Date.now()) / 1000));
    els.sessionCountdown.textContent = formatHms(totalSec);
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

  function renderSchedule() {
    const s = state.settings;
    els.startTime.value = s.startTime || '';
    els.soundToggle.checked = !!s.sound;
    els.unscheduleBtn.disabled = !s.eventId;

    els.scheduleStatus.textContent = scheduleMsg || scheduleInfo();
    els.scheduleStatus.classList.toggle('error', !!scheduleMsg && scheduleIsError);
  }

  function renderStats() {
    const s = computeStats();
    els.streakCurrent.textContent = String(s.current);
    els.streakBest.textContent = String(s.best);
    els.totalDays.textContent = String(s.totalDays);
    els.totalReps.textContent = String(s.totalReps);
  }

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
    renderCountdown();
    renderSessionCountdown();
    renderControls();
    renderSchedule();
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

  els.startTime.addEventListener('change', () => {
    const v = els.startTime.value;
    state.settings.startTime = TIME_RE.test(v) ? v : null;
    scheduleMsg = null;
    saveState();
    render();
  });

  els.soundToggle.addEventListener('change', () => {
    state.settings.sound = els.soundToggle.checked;
    saveState();
    getAudioCtx();
    renderSchedule();
  });

  els.testSoundBtn.addEventListener('click', () => {
    if (!getAudioCtx()) {
      setScheduleMsg('Trình duyệt này không hỗ trợ âm thanh.', true);
      return;
    }
    if (!state.settings.sound) {
      setScheduleMsg('Hãy bật "Âm thanh đếm ngược" để nghe thử.', true);
      return;
    }
    playCountBeep();
    setTimeout(playStartTone, 400);
  });

  els.scheduleBtn.addEventListener('click', () => {
    scheduleOnGoogle();
  });

  els.unscheduleBtn.addEventListener('click', unscheduleOnGoogle);

  els.alertClose.addEventListener('click', hideAlert);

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

  // Chạm lần đầu vào trang sẽ mở khóa âm thanh trên Android Chrome
  document.addEventListener('pointerdown', () => {
    getAudioCtx();
  });

  // Sang ngày mới thì tự đặt lại bộ đếm về 0
  function syncDay() {
    const now = todayKey();
    if (now !== currentDay) {
      currentDay = now;
      alertState = { prepKey: null, startKey: null, beepKey: null };
      render();
    }
  }

  // Mỗi giây: cập nhật đồng hồ đếm ngược và kiểm tra sang ngày mới
  function tick() {
    syncDay();
    renderCountdown();
    renderSessionCountdown();
  }

  setInterval(tick, 1000);
  // Mỗi 250ms: kiểm tra giờ để nhắc và đếm ngược âm thanh chính xác
  setInterval(checkSessionAlerts, 250);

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
