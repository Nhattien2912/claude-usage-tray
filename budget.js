'use strict';

// Claude Code không phơi ra "hạn mức" cứng qua API, nên thanh % trong app tính theo
// NGÂN SÁCH token do người dùng đặt. Lưu ở config.json trong thư mục userData của app.
// Mặc định chọn mức hợp lý để thanh hiển thị có ý nghĩa; sửa được sau qua Settings.

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  weeklyTokenBudget: 200_000_000, // ngân sách token / tuần
  sessionTokenBudget: 10_000_000, // ngân sách token / phiên
  dailyTokenBudget: 30_000_000, // ngân sách token / ngày
};

let configPath = null;
let cache = null;

function init(userDataDir) {
  configPath = path.join(userDataDir, 'config.json');
}

function load() {
  if (cache) return cache;
  cache = { ...DEFAULTS };
  try {
    if (configPath && fs.existsSync(configPath)) {
      const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      cache = { ...DEFAULTS, ...saved };
    }
  } catch (_) {
    cache = { ...DEFAULTS };
  }
  return cache;
}

function save(patch) {
  cache = { ...load(), ...patch };
  try {
    if (configPath) fs.writeFileSync(configPath, JSON.stringify(cache, null, 2));
  } catch (_) {}
  return cache;
}

module.exports = { init, load, save, DEFAULTS };
