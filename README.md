# 📅 Lịch Nhắc Thông Minh — Desktop App + Cloud 24/7 (Gmail & Zalo)

Ứng dụng máy tính Windows hỗ trợ 3 chức năng quản lý thời gian cá nhân và **tự động gửi thông báo 24/7 về Gmail & Zalo điện thoại ngay cả khi bạn tắt máy tính**.

---

## ✨ 3 Chức năng chính

1. **🗓️ Chức năng 1 — Thời khóa biểu hàng tuần (`CÓ THÔNG BÁO 24/7`)**
   - Tự tạo, sửa, xóa và nhập nhanh nhiều mốc thời gian công việc từ **Thứ 2 → Chủ Nhật**.
   - Xem trực quan dạng **Lưới 7 ngày** hoặc **Danh sách chi tiết**, hiển thị mốc thời gian kế tiếp và đếm ngược.
   - Khi tới mốc thời gian mới (hoặc trước 5/10/15/30/60 phút tùy chọn), Cloud tự động gửi thông báo về **Gmail & Zalo** trên điện thoại.

2. **✅ Chức năng 2 — Checklist công việc hàng ngày theo tháng (`CHỈ THEO DÕI, KHÔNG THÔNG BÁO`)**
   - Tạo danh sách **`n` công việc** không giới hạn cho từng tháng (hỗ trợ nút **Chép danh sách từ tháng trước**).
   - Bảng tự động hiển thị đầy đủ **Ngày (01–28/29/30/31)** và **Thứ (T2–CN)** theo tháng/năm bạn chọn.
   - **Tô màu nổi bật toàn bộ cột & các ô checkbox của ngày Chủ Nhật (CN)**.
   - **Biểu đồ tròn (Pie Chart)** tự động thống kê tỷ lệ và số ô **Đã làm / Chưa làm** theo tháng ngay khi bạn tick (có chế độ xem *Cả tháng* hoặc *Đến hôm nay*).
   - Đảm bảo **không bao giờ gửi thông báo** ở chức năng này.

3. **🚨 Chức năng 3 — Nhắc hẹn các mốc Deadline tháng sắp tới (`CÓ THÔNG BÁO 24/7`)**
   - Tạo danh sách deadline với ngày/giờ hạn chót, mức ưu tiên (Cao / Trung bình / Thấp), ghi chú.
   - Chọn nhiều mốc nhắc hẹn tự động cho mỗi deadline (trước 7 ngày, 3 ngày, 1 ngày, 6 giờ, 3 giờ, 1 giờ, 30 phút, đúng giờ hoặc số phút tùy chỉnh).
   - Khi bạn tick **Hoàn thành**, Cloud sẽ tự động ngừng gửi các nhắc hẹn còn lại.

---

## 🛠️ Yêu cầu & Cài đặt

- Windows với **Python 3.10+** và Microsoft Edge hoặc Google Chrome.
- Cài thư viện phụ thuộc:

```bash
pip install -r requirements.txt
```

## 🚀 Cách mở ứng dụng trên máy tính Windows

- **Cách khuyên dùng (không hiện cửa sổ đen):** Nhấp đúp vào file **`Mo_App.vbs`**.
- **Hoặc:** Nhấp đúp vào file **`Mo_App.bat`** (hoặc chạy `python app.py`).

Ứng dụng sẽ tự động mở dưới dạng một **cửa sổ app độc lập** (dùng Microsoft Edge hoặc Google Chrome ở chế độ Desktop App). Khi bạn đóng cửa sổ app, tiến trình nền sẽ tự tắt gọn gàng.

> Toàn bộ dữ liệu được lưu tự động tại `data/app_data.json` (kèm file dự phòng `data/app_data.backup.json`). Thư mục `data/` không được tải lên GitHub để đảm bảo an toàn cho thông tin cá nhân và mã bí mật của bạn.

---

## ☁️ Cài đặt thông báo 24/7 (Tắt máy tính vẫn báo Gmail & Zalo)

### Phần A — Bật Gmail Cloud 24/7 miễn phí (Google Apps Script, làm 1 lần ~2 phút)

1. Mở ứng dụng, vào mục **☁️ Cài đặt Cloud 24/7**.
2. Bấm nút **📋 Sao chép mã Cloud Script** (mã bảo mật `SYNC_SECRET` của bạn đã được điền sẵn tự động).
3. Truy cập [https://script.google.com](https://script.google.com) và đăng nhập bằng tài khoản Gmail của bạn.
4. Bấm **Dự án mới (New project)** ➔ xóa toàn bộ code mặc định ➔ dán đoạn mã vừa sao chép vào ➔ nhấn **Ctrl + S** để lưu (đặt tên tùy ý, ví dụ `LichNhac247`).
5. Trên thanh công cụ phía trên, chọn hàm **`caiDatTuDong`** ➔ bấm **Run (Chạy)**.
   - Google sẽ hỏi quyền gửi Gmail và chạy tự động ➔ bấm **Review permissions** ➔ chọn tài khoản Gmail của bạn ➔ nếu hiện *"Google hasn't verified this app"* thì bấm **Advanced** ➔ **Go to LichNhac247 (unsafe)** ➔ **Allow**.
6. Bấm nút **Deploy** (góc trên phải) ➔ **New deployment**:
   - Biểu tượng bánh răng *Select type*: chọn **Web app**
   - *Execute as*: chọn **Me (Tôi)**
   - *Who has access*: chọn **Anyone (Bất kỳ ai)**
   - Bấm **Deploy** ➔ Sao chép đường dẫn **Web app URL** (có dạng `https://script.google.com/macros/s/.../exec`).
7. Quay lại App máy tính ➔ dán URL vào ô **Google Apps Script Web App URL** ➔ bấm **💾 Lưu cài đặt & Đồng bộ lên Cloud 24/7**.
8. Bấm **🚀 Gửi thử Gmail + Zalo** để kiểm tra thông báo nổ ngay trên điện thoại!

### Phần B — Bật thêm thông báo qua Zalo điện thoại (Miễn phí qua Zalo Bot)

1. Mở [https://bot.zaloplatforms.com](https://bot.zaloplatforms.com) và đăng nhập bằng tài khoản Zalo của bạn.
2. Tạo một Bot cá nhân mới ➔ sao chép **Bot Token** được cấp.
3. Mở ứng dụng Zalo trên điện thoại, quét mã QR / mở khung chat với Bot bạn vừa tạo rồi gửi một tin nhắn bất kỳ (ví dụ: `Hi`).
4. Quay lại mục **☁️ Cài đặt Cloud 24/7** trong App máy tính:
   - Bật công tắc **💬 Thông báo qua Zalo**
   - Dán **Zalo Bot Token**
   - Bấm nút **🔍 Lấy Chat ID** — ứng dụng sẽ tự động tìm và điền **Zalo Chat ID** của bạn!
   - Bấm **💬 Gửi thử Zalo trực tiếp** để kiểm tra ngay.
   - Cuối cùng bấm **💾 Lưu cài đặt & Đồng bộ lên Cloud 24/7** để máy chủ Google lưu cấu hình Zalo và gửi tự động 24/7 ngay cả khi máy tính đã tắt!

---

## 🔒 Bảo mật & Hạn mức

- Dữ liệu đồng bộ lên Cloud được bảo vệ bằng **Mã bảo mật đồng bộ (Sync Secret)** riêng của bạn.
- Google Apps Script miễn phí hỗ trợ **100 email Gmail/ngày** và **20.000 lượt gọi API Zalo/ngày**, quá dư dả cho lịch làm việc & deadline cá nhân.
- Chỉ dữ liệu của **Chức năng 1 (Thời khóa biểu)** và **Chức năng 3 (Deadline)** được đưa vào bộ thông báo Cloud.
