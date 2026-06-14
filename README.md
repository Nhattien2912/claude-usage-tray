# Claude Usage Tray

App khay hệ thống Windows (Electron) hiển thị **mức sử dụng Claude thật**: giới hạn 5 giờ,
theo tuần (tất cả mô hình) và tín dụng usage — đúng như bảng `/usage` của Claude.

Bấm icon ở khay để bật/tắt bảng. Tông tối, song ngữ EN/VI (mặc định tiếng Việt), kéo thả
di chuyển và ghim được.

## Tính năng

- **Số thật** từ `GET https://api.anthropic.com/api/oauth/usage` (dùng token đăng nhập
  Claude lưu ở `~/.claude/.credentials.json`). Có **cache ra đĩa** + **backoff** khi bị
  rate limit nên không bị "nhảy số".
- **Ước tính local dự phòng**: nếu token hết hạn/lỗi, đọc log Claude Code ở
  `~/.claude/projects/**/*.jsonl` để ước tính token & chi phí.
- Đồng hồ **đếm ngược** tới mốc reset; **tự cập nhật** định kỳ (kèm đếm ngược lần kế tiếp).
- **Kéo thả** (kéo ở header) và **ghim** (không tự ẩn khi click ra ngoài).
- **Tự khởi động cùng Windows** (bật trong menu khay).
- Icon con chó pixel có hoạt ảnh chạy.

## Chạy (dev)

```bash
npm install
npm start
```

Xem nhanh usage từ log ngoài terminal: `npm run usage`.

## Đóng gói

```bash
npm run dist          # tạo installer NSIS (cần Windows Developer Mode để ký)
npx electron-builder --win --dir   # bản chạy thẳng trong dist/win-unpacked
```

## Cấu trúc

| File | Vai trò |
|------|---------|
| `main.js` | Tiến trình chính: tray, cửa sổ, vị trí, ghim, auto-start, IPC |
| `preload.js` | Cầu nối an toàn renderer ↔ main |
| `realUsage.js` | Gọi API usage thật + chuẩn hoá + cache + backoff |
| `creds.js` | Đọc token OAuth local (chỉ đọc, không log token) |
| `usage.js` | Ước tính từ log Claude Code (`npm run usage`) |
| `pricing.js` / `budget.js` | Bảng giá ước tính & ngân sách token |
| `renderer/` | Giao diện bảng (HTML/CSS/JS) |

## Lưu ý

- API usage là endpoint nội bộ, **không tài liệu công khai** → có thể đổi/bể.
- Chi phí ở chế độ local là **ước tính** theo `pricing.js`.
- App **không** tự refresh token; khi hết hạn, đăng nhập lại bằng `claude` → `/login`.
