'use strict';

// Mặc định tiếng Việt; nút EN/VI đổi qua lại.
let lang = 'vi';
let mode = 'local'; // 'real' khi gọi API thật thành công
let real = null; // dữ liệu thật từ /api/oauth/usage
let local = null; // ước tính từ log
let animateBars = true; // chỉ chạy hiệu ứng thanh khi mở/refresh, không phải mỗi lần auto-tick

const AUTO_REFRESH_MS = 300000; // tự cập nhật mỗi 5 phút

const STR = {
  en: {
    title: 'Claude', pro: 'Pro',
    fiveHour: '5-hour limit', weekly: 'Weekly · all models', credits: 'Usage credits',
    session: '5-hour limit', sessionSub: 'last 5 hours',
    weekLocal: 'This week', allModels: 'All models',
    today: 'Today', todayTok: 'Tokens today',
    learnMore: 'Learn more', openApp: 'Open app',
    used: 'used', sessions: 'sessions', est: 'est.',
    resets: 'resets', updated: 'Updated', justNow: 'just now', loading: 'Loading…',
    of: 'of', autoIn: 'auto in',
    expired: 'Token expired — run `claude` to log in again, then refresh.',
    noToken: 'No Claude login found — showing local estimate.',
    estimate: 'Local estimate (token budget)',
    rate: 'Rate limited — showing local estimate, retrying shortly.',
  },
  vi: {
    title: 'Claude', pro: 'Pro',
    fiveHour: 'Giới hạn 5 giờ', weekly: 'Theo tuần · tất cả mô hình', credits: 'Tín dụng usage',
    session: 'Giới hạn 5 giờ', sessionSub: 'trong 5 giờ gần nhất',
    weekLocal: 'Theo tuần', allModels: 'Tất cả mô hình',
    today: 'Hôm nay', todayTok: 'Token hôm nay',
    learnMore: 'Tìm hiểu', openApp: 'Mở app',
    used: 'đã dùng', sessions: 'phiên', est: 'ước tính',
    resets: 'đặt lại', updated: 'Cập nhật', justNow: 'vừa xong', loading: 'Đang tải…',
    of: '/', autoIn: 'tự cập nhật sau',
    expired: 'Token hết hạn — chạy `claude` để đăng nhập lại, rồi bấm làm mới.',
    noToken: 'Chưa thấy đăng nhập Claude — đang hiện ước tính local.',
    estimate: 'Ước tính từ log (ngân sách token)',
    rate: 'Bị giới hạn tần suất — tạm hiện ước tính, sẽ tự thử lại.',
  },
};

const $ = (id) => document.getElementById(id);

function fmtTokens(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n || 0);
}
function fmtCost(n) { return '$' + (n || 0).toFixed(2); }
function fmtPct(n) { return (n == null ? 0 : n).toFixed(n != null && n < 10 ? 1 : 0) + '%'; }
function fmtTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString(lang === 'vi' ? 'vi-VN' : 'en-US', { hour: '2-digit', minute: '2-digit' });
}
// Đếm ngược tới mốc reset, cập nhật từng giây: "đặt lại sau 4:59:59" / "1d 3:02:10"
function fmtCountdown(ts) {
  const t = STR[lang];
  if (!ts) return '';
  let s = Math.floor((ts - Date.now()) / 1000);
  if (s <= 0) return `${t.resets} —`;
  const pad = (n) => String(n).padStart(2, '0');
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); const sec = s - m * 60;
  const body = d >= 1 ? `${d}d ${h}:${pad(m)}:${pad(sec)}` : `${h}:${pad(m)}:${pad(sec)}`;
  return `${t.resets} ${lang === 'vi' ? 'sau ' : 'in '}${body}`;
}

// m:ss cho đếm ngược tự cập nhật
function fmtMMSS(ms) {
  let s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

// các ô đếm ngược đang hiển thị: { id, ts }
let cdTargets = [];
let nextRefreshAt = 0;
function tickCountdowns() {
  for (const tg of cdTargets) {
    const e = document.getElementById(tg.id);
    if (e) e.textContent = fmtCountdown(tg.ts);
  }
  // đếm ngược tới lần tự cập nhật kế tiếp
  const nr = document.getElementById('nextRefresh');
  if (nr && nextRefreshAt) nr.textContent = `· ${STR[lang].autoIn} ${fmtMMSS(nextRefreshAt - Date.now())}`;
}

// ---- dựng DOM ----
function el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}
// mức màu theo % dùng: thấp (xanh) -> vừa (cam) -> cao (đỏ)
function level(p) { return p >= 85 ? 'high' : p >= 60 ? 'mid' : 'low'; }

// kind: 'limit' (đổi màu theo mức) | 'credit' (xanh dương) | 'neutral'
function bar(pct, kind) {
  const track = el('div', 'track');
  const fill = el('div', 'fill');
  if (kind === 'credit') fill.classList.add('fill-credit');
  else if (kind === 'limit') fill.classList.add('fill-' + level(pct || 0));
  else fill.classList.add('neutral');
  const target = Math.max(0, Math.min(100, pct || 0)) + '%';
  fill.style.setProperty('--target', target);
  fill.style.width = target;
  if (animateBars) fill.classList.add('animate');
  track.appendChild(fill);
  return track;
}

// số liệu: số chính to đậm + đơn vị mờ nhỏ
function valHtml(main, unit, tone) {
  const u = unit ? ` <span class="unit">${unit}</span>` : '';
  return `<span class="big${tone ? ' ' + tone : ''}">${main}</span>${u}`;
}

function section({ cap, label, valueHtml, pct, kind, sub, subId }) {
  const s = el('div', 'section');
  if (cap) s.appendChild(el('div', 'cap', cap));
  const row = el('div', 'row');
  row.appendChild(el('span', 'label', label));
  const v = el('span', 'value');
  if (valueHtml) v.innerHTML = valueHtml;
  row.appendChild(v);
  s.appendChild(row);
  if (pct != null) s.appendChild(bar(pct, kind || 'neutral'));
  if (sub != null) {
    const subEl = el('div', 'sub', sub);
    if (subId) subEl.id = subId;
    s.appendChild(subEl);
  }
  return s;
}
function divider() { return el('div', 'divider'); }

function renderHeaderLang() {
  const t = STR[lang];
  $('title').textContent = t.title;
  $('pill').textContent = t.pro;
  $('openAppLabel').textContent = t.openApp;
  $('btnEn').classList.toggle('active', lang === 'en');
  $('btnVi').classList.toggle('active', lang === 'vi');
}

function renderReal() {
  const t = STR[lang];
  const card = $('card');
  card.innerHTML = '';
  cdTargets = [];
  const u = real.usage;

  if (u.fiveHour) {
    card.appendChild(section({
      label: t.fiveHour,
      valueHtml: valHtml(fmtPct(u.fiveHour.pct), t.used, 'tone-' + level(u.fiveHour.pct)),
      pct: u.fiveHour.pct,
      kind: 'limit',
      sub: fmtCountdown(u.fiveHour.resetAt),
      subId: 'cd-five',
    }));
    if (u.fiveHour.resetAt) cdTargets.push({ id: 'cd-five', ts: u.fiveHour.resetAt });
    card.appendChild(divider());
  }
  if (u.weekly) {
    card.appendChild(section({
      label: t.weekly,
      valueHtml: valHtml(fmtPct(u.weekly.pct), t.used, 'tone-' + level(u.weekly.pct)),
      pct: u.weekly.pct,
      kind: 'limit',
      sub: fmtCountdown(u.weekly.resetAt),
      subId: 'cd-week',
    }));
    if (u.weekly.resetAt) cdTargets.push({ id: 'cd-week', ts: u.weekly.resetAt });
    card.appendChild(divider());
  }
  if (u.credits) {
    const used = u.credits.used, limit = u.credits.limit;
    const pct = limit ? (used / limit) * 100 : null;
    card.appendChild(section({
      label: t.credits,
      valueHtml: valHtml(fmtCost(used), `${t.of} ${fmtCost(limit)}`, 'tone-credit'),
      pct,
      kind: 'credit',
    }));
  }
  $('notice').style.display = 'none';
  $('lastUpdated').textContent = `${t.updated} ${fmtTime(real.at || Date.now())}`;
}

function renderLocal() {
  const t = STR[lang];
  const card = $('card');
  card.innerHTML = '';
  cdTargets = [];
  const d = local;
  if (!d) { card.appendChild(el('div', 'sub', t.loading)); return; }

  const five = section({
    label: t.session,
    valueHtml: valHtml(fmtPct(d.session.pct), t.used, 'tone-' + level(d.session.pct)),
    pct: d.session.pct,
    kind: 'limit',
    sub: fmtCountdown(d.session.resetAt),
    subId: 'cd-five-local',
  });
  five.appendChild(el('div', 'sub', `${fmtTokens(d.session.tokens)} ${t.sessionSub} · ~${fmtCost(d.session.cost)} ${t.est}`));
  card.appendChild(five);
  if (d.session.resetAt) cdTargets.push({ id: 'cd-five-local', ts: d.session.resetAt });
  card.appendChild(divider());
  card.appendChild(section({
    cap: t.weekLocal,
    label: t.allModels,
    valueHtml: valHtml(fmtPct(d.week.pct), t.used, 'tone-' + level(d.week.pct)),
    pct: d.week.pct,
    kind: 'limit',
    sub: fmtCountdown(d.resetAt),
    subId: 'cd-week-local',
  }));
  if (d.resetAt) cdTargets.push({ id: 'cd-week-local', ts: d.resetAt });
  card.appendChild(divider());
  card.appendChild(section({
    cap: t.today,
    label: t.todayTok,
    valueHtml: valHtml(fmtTokens(d.today.tokens), 'tok'),
    pct: d.today.pct,
    kind: 'neutral',
    sub: `${d.today.sessions} ${t.sessions} · ~${fmtCost(d.today.cost)} ${t.est}`,
  }));

  // dòng nhắc lý do đang ở chế độ ước tính
  const notice = $('notice');
  notice.textContent = local._reason === 'expired' ? t.expired
    : local._reason === 'no-credentials' ? t.noToken
    : local._reason === 'rate' ? t.rate
    : t.estimate;
  notice.style.display = 'block';
  $('lastUpdated').textContent = `${t.updated} ${d.lastUpdated ? fmtTime(d.lastUpdated) : t.justNow}`;
}

function render() {
  renderHeaderLang();
  if (mode === 'real' && real && real.usage) renderReal();
  else renderLocal();
}

async function loadAll(animate, force) {
  animateBars = !!animate;
  // thử số thật trước
  try {
    const r = await window.usage.getReal(!!force);
    if (r && r.ok && r.usage && (r.usage.fiveHour || r.usage.weekly || r.usage.credits)) {
      real = r;
      mode = 'real';
    } else {
      mode = 'local';
      local = await window.usage.get();
      local._reason = r && r.status === 401 ? 'expired'
        : r && r.status === 429 ? 'rate'
        : (r && r.error) || 'estimate';
    }
  } catch (_) {
    mode = 'local';
    local = await window.usage.get();
    local._reason = 'estimate';
  }
  render();
  scheduleAuto();
}

let autoTimer = null;
function scheduleAuto() {
  if (autoTimer) clearTimeout(autoTimer);
  nextRefreshAt = Date.now() + AUTO_REFRESH_MS;
  autoTimer = setTimeout(() => loadAll(false), AUTO_REFRESH_MS);
}

async function refresh() {
  const icon = $('refreshIcon');
  icon.classList.add('spinning');
  try {
    await loadAll(true, true); // bấm tay = ép gọi mạng
  } finally {
    setTimeout(() => icon.classList.remove('spinning'), 850);
  }
}

// ---- events ----
$('btnEn').addEventListener('click', () => { lang = 'en'; render(); });
$('btnVi').addEventListener('click', () => { lang = 'vi'; render(); });
$('btnClose').addEventListener('click', () => window.usage.close());
let pinned = false;
$('btnPin').addEventListener('click', () => {
  pinned = !pinned;
  $('btnPin').classList.toggle('active', pinned);
  $('btnPin').title = pinned ? 'Bỏ ghim' : 'Ghim';
  window.usage.setPinned(pinned);
});
$('btnRefresh').addEventListener('click', () => refresh());
$('btnOpenApp').addEventListener('click', () => window.usage.openApp());

// tự fetch lại mỗi khi bảng được mở (có hiệu ứng)
if (window.usage.onShown) window.usage.onShown(() => loadAll(true));

// (auto-refresh được lên lịch trong scheduleAuto(), gọi sau mỗi loadAll)

// đồng hồ đếm ngược chạy từng giây (gồm cả đếm ngược tới lần tự cập nhật)
setInterval(tickCountdowns, 1000);

renderHeaderLang();
loadAll(true);
