'use strict';

// Gọi endpoint usage thật của Anthropic (cùng endpoint lệnh /usage của Claude Code dùng):
//   GET https://api.anthropic.com/api/oauth/usage
// Trả về 5-hour limit, weekly (all models), usage credits — đúng như bảng thật.
// LƯU Ý: đây là API nội bộ, không tài liệu công khai → có thể đổi/bể.

const fs = require('fs');
const path = require('path');
const { readToken } = require('./creds');

const ENDPOINT = 'https://api.anthropic.com/api/oauth/usage';

// ---- cache số thật ra đĩa: để khi khởi động lại / đang 429 vẫn hiện số thật cũ,
// không rớt về ước tính local (tránh "nhảy số") ----
let cacheFile = null;
const CACHE_MAX_AGE = 24 * 60 * 60 * 1000; // bỏ cache nếu cũ hơn 1 ngày

function init(dir) {
  cacheFile = path.join(dir, 'usage-cache.json');
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (c && c.usage && c.at && Date.now() - c.at < CACHE_MAX_AGE) {
      lastGood = { usage: c.usage, at: c.at };
    }
  } catch (_) {}
}

function persist() {
  if (!cacheFile || !lastGood) return;
  try {
    fs.writeFileSync(cacheFile, JSON.stringify(lastGood));
  } catch (_) {}
}

async function fetchRaw() {
  const tok = readToken();
  if (!tok) return { ok: false, error: 'no-credentials' };

  try {
    const res = await fetch(ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${tok.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'anthropic-version': '2023-06-01',
        'User-Agent': 'claude-usage-tray/1.0',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      return { ok: false, error: `http-${res.status}`, status: res.status };
    }
    const json = await res.json();
    return { ok: true, raw: json };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Lấy số utilization (0..100) từ nhiều khả năng tên field.
function pickPct(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const v =
    obj.utilization ??
    obj.percent ??
    obj.percentage ??
    obj.used_percent ??
    obj.pct;
  if (typeof v !== 'number') return null;
  return v <= 1 ? v * 100 : v; // chấp nhận cả dạng 0..1 lẫn 0..100
}

function pickResetMs(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const r = obj.resets_at ?? obj.reset_at ?? obj.resetsAt ?? obj.reset;
  if (!r) return null;
  const ms = typeof r === 'number' ? (r < 1e12 ? r * 1000 : r) : Date.parse(r);
  return Number.isFinite(ms) ? ms : null;
}

// Chuẩn hoá response thô về shape app dùng.
function normalize(raw) {
  if (!raw) return null;
  const fiveHour = raw.five_hour || raw.fiveHour || raw.five_hour_limit;
  const weekly =
    raw.seven_day || raw.sevenDay || raw.seven_day_all || raw.weekly || raw.seven_day_oauth_apps;

  // usage credits = extra_usage (đơn vị CENTS): used_credits 346 = $3.46, monthly_limit 500 = $5.00
  const ex = raw.extra_usage || raw.credits || raw.usage_credits || null;
  let credits = null;
  if (ex && ex.is_enabled !== false) {
    const used = (ex.used_credits ?? ex.used ?? 0) / 100;
    const limit = (ex.monthly_limit ?? ex.limit ?? 0) / 100;
    credits = { used, limit, currency: ex.currency || 'USD' };
  }

  return {
    fiveHour: fiveHour ? { pct: pickPct(fiveHour), resetAt: pickResetMs(fiveHour) } : null,
    weekly: weekly ? { pct: pickPct(weekly), resetAt: pickResetMs(weekly) } : null,
    credits,
  };
}

// Cache số thật gần nhất để: (1) không spam endpoint (tránh 429),
// (2) khi gặp 429/lỗi mạng tạm thời thì vẫn giữ số thật thay vì rớt về local.
let lastGood = null; // { usage, at } — lần lấy số thật thành công gần nhất
let lastResult = null; // kết quả mạng gần nhất (kể cả lỗi)
let lastFetchAt = 0;
let cooldownUntil = 0; // bị 429 -> nghỉ gọi mạng tới mốc này
let backoffMs = 0; // backoff hiện tại, tăng dần khi 429 liên tiếp
const MIN_INTERVAL = 30 * 1000; // tối thiểu 30s giữa 2 lần gọi mạng (mở/đóng bảng dồn dập)
const BACKOFF_START = 2 * 60 * 1000; // 429 đầu -> nghỉ 2 phút
const BACKOFF_MAX = 8 * 60 * 1000; // tối đa 8 phút

function softResult() {
  if (lastGood) return { ok: true, usage: lastGood.usage, at: lastGood.at, cached: true, cooldown: true };
  return lastResult || { ok: false, status: 429, error: 'http-429' };
}

async function get(opts = {}) {
  const force = opts && opts.force;
  const now = Date.now();

  // đang "nghỉ" do 429 -> KHÔNG gọi mạng (kể cả bấm tay), để rate limit có thời gian hạ
  if (now < cooldownUntil) return softResult();

  // trong vòng MIN_INTERVAL và không ép buộc -> trả kết quả cũ, KHÔNG gọi mạng
  if (!force && lastFetchAt && now - lastFetchAt < MIN_INTERVAL) {
    if (lastGood) return { ok: true, usage: lastGood.usage, at: lastGood.at, cached: true };
    if (lastResult) return lastResult;
  }

  const r = await fetchRaw();
  lastFetchAt = Date.now();

  if (!r.ok) {
    if (r.status === 429) {
      // tăng backoff và bắt đầu nghỉ
      backoffMs = backoffMs ? Math.min(BACKOFF_MAX, backoffMs * 2) : BACKOFF_START;
      cooldownUntil = Date.now() + backoffMs;
    }
    // 429 / lỗi mạng tạm thời: nếu từng có số thật thì giữ nguyên (chỉ 401 mới buộc login lại)
    if (lastGood && r.status !== 401) {
      lastResult = { ok: true, usage: lastGood.usage, at: lastGood.at, cached: true, staleError: r.error };
    } else {
      lastResult = { ok: false, error: r.error, status: r.status };
    }
    return lastResult;
  }

  // thành công -> reset backoff + lưu cache ra đĩa
  backoffMs = 0;
  cooldownUntil = 0;
  const usage = normalize(r.raw);
  lastGood = { usage, at: Date.now() };
  persist();
  lastResult = { ok: true, raw: r.raw, usage, at: lastGood.at };
  return lastResult;
}

// DEBUG: kiểm tra hạn token và thử vài biến thể header (không trả token).
async function probe() {
  const tok = readToken();
  const now = Date.now();
  const meta = {
    hasToken: !!tok,
    tokenLen: tok ? tok.accessToken.length : 0,
    tokenPrefix: tok ? tok.accessToken.slice(0, 8) : null,
    expiresAt: tok ? tok.expiresAt : null,
    expiresInMin: tok && tok.expiresAt ? Math.round((tok.expiresAt - now) / 60000) : null,
    expired: tok && tok.expiresAt ? tok.expiresAt < now : null,
  };
  if (!tok) return { meta, attempts: [] };

  const variants = [
    { name: 'beta+version', headers: { Authorization: `Bearer ${tok.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20', 'anthropic-version': '2023-06-01' } },
    { name: 'beta-only', headers: { Authorization: `Bearer ${tok.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' } },
    { name: 'no-beta', headers: { Authorization: `Bearer ${tok.accessToken}`, 'anthropic-version': '2023-06-01' } },
  ];
  const attempts = [];
  for (const v of variants) {
    try {
      const res = await fetch(ENDPOINT, { method: 'GET', headers: { ...v.headers, Accept: 'application/json' } });
      let body = null;
      try { body = await res.text(); } catch (_) {}
      attempts.push({ variant: v.name, status: res.status, body: body && body.slice(0, 300) });
    } catch (e) {
      attempts.push({ variant: v.name, error: e.message });
    }
  }
  return { meta, attempts };
}

module.exports = { get, fetchRaw, normalize, probe, init };
