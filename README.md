# Miyako Home — Web Tạo & Quản lý Yêu cầu Đóng gói

Ứng dụng web thay thế Google Form **“SALES - TẠO YÊU CẦU ĐÓNG GÓI”**, vận hành trọn gói trên **Cloudflare Workers Paid ($5/tháng)**:
- **Trang điền form (`/`)**: 10 trường dữ liệu chuẩn, hỗ trợ upload tối đa 5 tệp (ảnh/PDF/Word/Excel) lên Cloudflare R2.
- **Trang quản lý (`/admin`)**: Tìm kiếm, lọc theo phòng ban / trạng thái / khoảng ngày, xem trước ảnh đính kèm, cập nhật trạng thái xử lý và xuất file CSV.
- **Bảo mật (`/admin` & `/api/admin/*`)**: Bảo vệ bằng Cloudflare Access (Email OTP / Google).
- **Thông báo Telegram**: Tự động gửi tin nhắn báo đơn mới vào nhóm/cá nhân qua Telegram Bot API (miễn phí 100%, không giới hạn).

---

## Chạy thử trên máy cá nhân (Local Dev)

1. Cài đặt thư viện:
   ```bash
   npm install
   ```
2. Khởi tạo database D1 local:
   ```bash
   npm run db:migrate:local
   ```
3. Build giao diện & chạy Worker local tại `http://localhost:8787`:
   ```bash
   npm run build
   npm run dev:worker
   ```
   *(Hoặc chạy song song `npm run dev:worker` và `npm run dev:client` ở 2 terminal để hot-reload giao diện tại `http://localhost:5173`.)*

---

## Hướng dẫn Deploy lên Cloudflare Workers ($5/tháng)

### Bước 1: Đăng nhập Cloudflare
```bash
npx wrangler login
```

### Bước 2: Tạo Cloudflare D1 Database & R2 Bucket
```bash
npx wrangler d1 create miyako-packing-db
npx wrangler r2 bucket create miyako-packing-files
```
Copy `database_id` trả về từ lệnh `d1 create` và dán vào trường `"database_id"` trong file `wrangler.jsonc`.

Chạy migration lên D1 production:
```bash
npm run db:migrate:remote
```

### Bước 3: Tạo Telegram Bot & lấy Chat ID (1 phút)

1. **Tạo Bot lấy Token**:
   - Mở Telegram, tìm `@BotFather` → bấm **Start**.
   - Gửi lệnh `/newbot`, đặt tên bot (ví dụ `Miyako Đóng Gói`) và username kết thúc bằng `bot` (ví dụ `miyako_packing_bot`).
   - Copy đoạn **HTTP API token** (dạng `123456789:AAH...`).
2. **Lấy `TELEGRAM_CHAT_ID`**:
   - **Nếu nhận thông báo trong Group chung** (khuyên dùng cho Kho & Sales):
     1. Tạo nhóm Telegram, thêm bot vừa tạo vào nhóm.
     2. Nhắn 1 tin bất kỳ vào nhóm (ví dụ `hello`).
     3. Mở trình duyệt truy cập `https://api.telegram.org/bot<THAY_TOKEN_VAO_DAY>/getUpdates` → tìm `"chat":{"id":-100xxxxxxxxxx,...}` — số âm `-100...` chính là `TELEGRAM_CHAT_ID`.
     *(Nếu nhóm có bật Topics/Chủ đề, nhìn thêm `"message_thread_id": 123` để điền vào `TELEGRAM_THREAD_ID`, còn nhóm thường thì để trống.)*
   - **Nếu nhận tin nhắn riêng**:
     1. Tìm bot vừa tạo trên Telegram và bấm **Start**.
     2. Mở `https://api.telegram.org/bot<THAY_TOKEN_VAO_DAY>/getUpdates` → lấy số `"chat":{"id": 987654321}`.
3. **Lưu cấu hình vào Cloudflare**:
   ```bash
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   ```
   *(Dán token vào và nhấn Enter.)*

   Mở `wrangler.jsonc`, sửa mục `"vars"`:
   - `"ENVIRONMENT": "production"`
   - `"APP_BASE_URL"`: URL chính thức của web (ví dụ `https://miyako-packing-form.<subdomain>.workers.dev` hoặc custom domain `https://form.miyakohome.vn`)
   - `"TELEGRAM_CHAT_ID"`: dán Chat ID vừa lấy (có thể nhiều ID cách nhau bởi dấu phẩy `,`)

### Bước 4: Deploy lần đầu
```bash
npm run deploy
```

### Bước 5: Bật Cloudflare Access bảo vệ `/admin`
1. Vào **Cloudflare Dashboard → Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Cấu hình bảo vệ các đường dẫn:
   - Domain/URL của bạn với path `/admin*` và `/api/admin/*`.
3. Tạo **Policy** cho phép đăng nhập qua **One-time PIN (Email OTP)** hoặc **Google** với danh sách email nhân viên được phép xem.
4. Copy **Application Audience (AUD) Tag** và **Team Domain** (ví dụ `miyakohome.cloudflareaccess.com`) dán vào `CF_ACCESS_AUD` và `CF_ACCESS_TEAM_DOMAIN` trong `wrangler.jsonc`, sau đó chạy lại:
   ```bash
   npm run deploy
   ```

> **Mẹo nhỏ**: Nếu muốn hiển thị logo ảnh gốc của **Miyako Home by vietbeauties**, bạn chỉ cần chép file ảnh vào `public/logo.png` rồi chạy `npm run deploy`.
