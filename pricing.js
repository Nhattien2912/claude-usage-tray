'use strict';

// Bảng giá ước tính (USD cho mỗi 1 triệu token) theo từng model.
// Khớp model bằng cách so chuỗi con (substring) trên id, ví dụ "claude-opus-4-8".
// Sửa số ở đây nếu Anthropic đổi giá — chi phí trong app chỉ là ƯỚC TÍNH.
//
//   input       : token đầu vào
//   output      : token đầu ra
//   cacheWrite  : ghi cache (cache_creation_input_tokens)
//   cacheRead   : đọc cache (cache_read_input_tokens)

const TABLE = [
  // [matcher, { input, output, cacheWrite, cacheRead }]
  ['opus',   { input: 15,  output: 75, cacheWrite: 18.75, cacheRead: 1.5 }],
  ['sonnet', { input: 3,   output: 15, cacheWrite: 3.75,  cacheRead: 0.3 }],
  ['haiku',  { input: 1,   output: 5,  cacheWrite: 1.25,  cacheRead: 0.1 }],
  ['fable',  { input: 3,   output: 15, cacheWrite: 3.75,  cacheRead: 0.3 }],
];

const PER_MILLION = 1_000_000;

function rateFor(model) {
  if (!model) return null;
  const id = String(model).toLowerCase();
  for (const [key, rate] of TABLE) {
    if (id.includes(key)) return rate;
  }
  return null; // model lạ -> không tính tiền, vẫn đếm token
}

// Tính chi phí (USD) cho một bản ghi usage của một model cụ thể.
function costFor(model, usage) {
  const rate = rateFor(model);
  if (!rate) return 0;
  const input = usage.input_tokens || 0;
  const output = usage.output_tokens || 0;
  const cacheWrite = usage.cache_creation_input_tokens || 0;
  const cacheRead = usage.cache_read_input_tokens || 0;
  return (
    (input * rate.input +
      output * rate.output +
      cacheWrite * rate.cacheWrite +
      cacheRead * rate.cacheRead) /
    PER_MILLION
  );
}

module.exports = { rateFor, costFor };
