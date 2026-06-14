'use strict';

// Đọc token OAuth gói Claude từ ~/.claude/.credentials.json (giống lệnh /usage dùng).
// Chỉ đọc local, token chỉ gửi tới api.anthropic.com. Không log token ra ngoài.

const fs = require('fs');
const path = require('path');
const os = require('os');

function credPath() {
  return path.join(os.homedir(), '.claude', '.credentials.json');
}

// Trả về { accessToken, expiresAt } hoặc null nếu không có.
function readToken() {
  try {
    const raw = JSON.parse(fs.readFileSync(credPath(), 'utf8'));
    const o = raw.claudeAiOauth || raw.oauth || raw;
    const accessToken = o.accessToken || o.access_token || o.token;
    if (!accessToken) return null;
    const expiresAt = o.expiresAt || o.expires_at || 0;
    return { accessToken, expiresAt };
  } catch (_) {
    return null;
  }
}

module.exports = { readToken };
