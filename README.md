# Miyako Home — Web Tạo & Quản lý Yêu cầu Đóng gói

Ứng dụng web thay thế Google Form **“SALES - TẠO YÊU CẦU ĐÓNG GÓI”**, vận hành trọn gói trên **Cloudflare Pages + Cloudflare Workers Paid ($5/tháng)**:
- **Đăng nhập Google (Miễn phí)**:
  - Nhân viên Sales đăng nhập Google khi tạo đơn trên `/`, hệ thống tự lưu `created_by_email`.
  - Vào `/admin`: **Admin** xem được **tất cả các đơn**, cập nhật trạng thái xử lý & cấp quyền Admin cho email khác; **tài khoản thường** chỉ xem được **các đơn do chính mình tạo**.
- **Thông báo Telegram**: Tự động gửi tin nhắn báo đơn mới vào nhóm Telegram của từng phòng (Admin cài trong nút răng cưa → Nhóm Telegram) kèm nút mở chi tiết phiếu. `TELEGRAM_CHAT_ID` là nhóm chung dự phòng.

---

## Hướng dẫn cấu hình Google Sign-In & Phân quyền

### 1. Tạo Google OAuth Client ID (Miễn phí, 2 phút)
1. Vào [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials).
2. Chọn **Create Credentials → OAuth client ID** (nếu chưa có OAuth consent screen thì chọn **External**, điền App name `Miyako Home`, lưu lại ở chế độ Testing hoặc Publish).
3. Application type: **Web application**.
4. Mục **Authorized JavaScript origins**, thêm tất cả domain web của bạn:
   - `https://miyako-packing-web.pages.dev`
   - `https://form.tenmiencuaban.vn` *(nếu dùng Custom Domain)*
   - `http://localhost:5173` và `http://localhost:8787` *(nếu test local)*
5. Bấm **Create** → copy **Client ID** (dạng `123456789-xxxx.apps.googleusercontent.com`).

### 2. Điền vào `wrangler.jsonc`
Mở `wrangler.jsonc`, mục `"vars"`:
- `"GOOGLE_CLIENT_ID"`: dán Client ID vừa tạo.
- `"ADMIN_EMAILS"`: điền email Admin mặc định (cách nhau bằng dấu phẩy `,`, ví dụ `"smon24690@gmail.com"`). Sau khi đăng nhập `/admin`, bạn có thể bấm nút **Phân quyền Admin** ngay trên giao diện để thêm/xóa các email Admin khác.

### 3. Chạy Migration DB & Đặt Secret bảo mật
```bash
# Cập nhật bảng DB mới trên Cloudflare D1
npm run db:migrate:remote

# Đặt khóa bí mật ký cookie đăng nhập (nhập 1 chuỗi ngẫu nhiên dài bất kỳ)
npx wrangler secret put SESSION_SECRET
```

### 4. Đẩy lên GitHub để tự động Deploy
```bash
git add .
git commit -m "Add Google Sign-In and role-based access control"
git push
```
