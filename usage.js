'use strict';

// Lớp dữ liệu THẬT: đọc log Claude Code ở ~/.claude/projects/**/*.jsonl,
// tính token & chi phí cho phiên hiện tại / tuần này / hôm nay.
// Chạy trực tiếp `node usage.js` để in nhanh bản tóm tắt ra terminal.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { costFor } = require('./pricing');
const budget = require('./budget');

function logRoot() {
  return path.join(os.homedir(), '.claude', 'projects');
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

// Đầu tuần = Thứ 2 00:00 giờ địa phương.
function startOfWeek(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const day = x.getDay(); // 0 = CN, 1 = T2 ...
  const diff = (day + 6) % 7; // số ngày lùi về Thứ 2
  x.setDate(x.getDate() - diff);
  return x.getTime();
}

function nextWeekReset(d) {
  return startOfWeek(d) + 7 * 24 * 60 * 60 * 1000;
}

function emptyBucket() {
  return { tokens: 0, cost: 0, input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
}

function addUsage(bucket, model, usage) {
  const input = usage.input_tokens || 0;
  const output = usage.output_tokens || 0;
  const cacheWrite = usage.cache_creation_input_tokens || 0;
  const cacheRead = usage.cache_read_input_tokens || 0;
  bucket.input += input;
  bucket.output += output;
  bucket.cacheWrite += cacheWrite;
  bucket.cacheRead += cacheRead;
  bucket.tokens += input + output + cacheWrite + cacheRead;
  bucket.cost += costFor(model, usage);
}

function collect() {
  const now = Date.now();
  const dayStart = startOfDay(now);
  const weekStart = startOfWeek(now);
  const fiveHourStart = now - 5 * 60 * 60 * 1000; // cửa sổ trượt 5 giờ

  const week = emptyBucket();
  const today = emptyBucket();
  const fiveHour = emptyBucket();
  let fiveHourOldestTs = Infinity; // mốc tin nhắn cũ nhất còn trong cửa sổ 5h
  const perModel = new Map();
  const todaySessions = new Set();
  const seen = new Set();

  const files = walk(logRoot(), []);

  for (const file of files) {
    let content;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch (_) {
      continue;
    }
    for (const line of content.split('\n')) {
      if (!line || line.indexOf('output_tokens') === -1) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch (_) {
        continue;
      }
      const usage = o.message && o.message.usage;
      if (!usage || typeof usage.output_tokens !== 'number') continue;

      // khử trùng lặp (kể cả retry / iterations cùng request)
      const dedupKey = `${(o.message && o.message.id) || o.uuid || ''}:${o.requestId || ''}`;
      if (dedupKey !== ':' && seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const ts = Date.parse(o.timestamp) || 0;
      const model = o.message && o.message.model;
      const sid = o.sessionId || 'unknown';

      // per-model (toàn bộ thời gian)
      if (!perModel.has(model)) perModel.set(model, emptyBucket());
      addUsage(perModel.get(model), model, usage);

      // tuần này
      if (ts >= weekStart) addUsage(week, model, usage);

      // hôm nay
      if (ts >= dayStart) {
        addUsage(today, model, usage);
        todaySessions.add(sid);
      }

      // cửa sổ trượt 5 giờ gần nhất (ổn định, không nhảy khi tắt/bật)
      if (ts >= fiveHourStart) {
        addUsage(fiveHour, model, usage);
        if (ts < fiveHourOldestTs) fiveHourOldestTs = ts;
      }
    }
  }

  const b = budget.load();
  const pct = (used, total) => (total > 0 ? Math.min(100, (used / total) * 100) : 0);

  const perModelArr = [...perModel.entries()]
    .map(([model, bk]) => ({ model: model || 'unknown', tokens: bk.tokens, cost: bk.cost }))
    .sort((a, b2) => b2.tokens - a.tokens);

  return {
    session: {
      tokens: fiveHour.tokens,
      cost: fiveHour.cost,
      pct: pct(fiveHour.tokens, b.sessionTokenBudget),
      budget: b.sessionTokenBudget,
      // mốc "đặt lại": khi tin nhắn cũ nhất rời khỏi cửa sổ 5h
      resetAt: Number.isFinite(fiveHourOldestTs) ? fiveHourOldestTs + 5 * 60 * 60 * 1000 : null,
    },
    week: {
      tokens: week.tokens,
      cost: week.cost,
      pct: pct(week.tokens, b.weeklyTokenBudget),
      budget: b.weeklyTokenBudget,
    },
    today: {
      tokens: today.tokens,
      cost: today.cost,
      pct: pct(today.tokens, b.dailyTokenBudget),
      budget: b.dailyTokenBudget,
      sessions: todaySessions.size,
    },
    perModel: perModelArr,
    files: files.length,
    lastUpdated: now,
    resetAt: nextWeekReset(now),
  };
}

module.exports = { collect };

// ----- CLI: `node usage.js` -----
if (require.main === module) {
  const fmt = (n) =>
    n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n);
  const d = collect();
  console.log(`Đã quét ${d.files} file log.\n`);
  console.log(`Phiên hiện tại : ${fmt(d.session.tokens)} tokens  (~$${d.session.cost.toFixed(2)})`);
  console.log(
    `Tuần này       : ${fmt(d.week.tokens)} tokens  (~$${d.week.cost.toFixed(2)})  = ${d.week.pct.toFixed(1)}% ngân sách`
  );
  console.log(
    `Hôm nay        : ${fmt(d.today.tokens)} tokens  (~$${d.today.cost.toFixed(2)})  trong ${d.today.sessions} phiên`
  );
  console.log(`\nTheo model:`);
  for (const m of d.perModel) {
    console.log(`  ${m.model.padEnd(22)} ${fmt(m.tokens).padStart(8)}  ~$${m.cost.toFixed(2)}`);
  }
  console.log(`\nĐặt lại tuần: ${new Date(d.resetAt).toLocaleString()}`);
}
