# Quản Lý Chi Tiêu v5.0 — Engineering Light PWA

Ứng dụng quản lý thu chi cá nhân & quỹ tiết kiệm riêng theo phong cách kỹ thuật tối giản (giao diện sáng), hoạt động ngoại tuyến (Offline-first), đồng bộ thời gian thực qua Firebase Firestore + Đăng nhập Google, cài đặt thành app độc lập trên PC & điện thoại.

---

## 1. Tạo Firebase Project mới & Bật Đăng nhập Google

1. Truy cập [Firebase Console](https://console.firebase.google.com/) → **Create a project** (đặt tên ví dụ `chi-tieu-v5`).
2. Vào **Authentication → Sign-in method → Google** → bật **Enable** → chọn email hỗ trợ → **Save**.
3. Trong **Authentication → Settings → Authorized domains**:
   - Đã có sẵn `localhost`.
   - Khi deploy lên GitHub Pages, bấm **Add domain** và thêm `<ten-github-cua-ban>.github.io`.
4. Vào **Firestore Database → Create database** → chọn khu vực gần Việt Nam (ví dụ `asia-southeast1` Singapore) → chọn *Start in production mode*.
5. Mở tab **Firestore Database → Rules**, dán toàn bộ nội dung file [`firestore.rules`](./firestore.rules) vào và bấm **Publish**:
   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{userId}/{document=**} {
         allow read, write: if request.auth != null && request.auth.uid == userId;
       }
     }
   }
   ```
6. Vào **Project Settings (bánh răng) → General → Your apps → Web (`</>`)** → đăng ký Web App → copy đối tượng `firebaseConfig` và dán vào `DEFAULT_FIREBASE_CONFIG` trong file [`js/firebase-config.js`](./js/firebase-config.js) *(hoặc dán trực tiếp trong Tab "Dữ liệu & Hệ thống" trên giao diện app để thử ngay)*.

---

## 2. Deploy miễn phí lên GitHub Pages

1. Tạo một repository mới trên GitHub (ví dụ `chi-tieu-v5`, có thể để Public để dùng GitHub Pages miễn phí).
2. Đẩy toàn bộ **nội dung bên trong thư mục `v5-pwa/`** lên nhánh `main` của repository (sao cho `index.html`, `manifest.json`, `sw.js` nằm ở thư mục gốc của nhánh `main`):
   ```bash
   cd v5-pwa
   git init
   git add .
   git commit -m "Deploy Quan Ly Chi Tieu v5.0 PWA"
   git branch -M main
   git remote add origin https://github.com/<ten-github>/<ten-repo>.git
   git push -u origin main
   ```
3. Trên GitHub, vào **Settings → Pages**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `/ (root)` → bấm **Save**.
4. Chờ 1–2 phút, truy cập link dạng `https://<ten-github>.github.io/<ten-repo>/`.

> **Lưu ý:** Đừng quên thêm `<ten-github>.github.io` vào **Firebase → Authentication → Settings → Authorized domains** để nút Đăng nhập Google hoạt động trên link GitHub Pages.

---

## 3. Cài đặt App lên Máy tính & Điện thoại

- **Trên Máy tính (Chrome / Microsoft Edge):**
  1. Mở link GitHub Pages của bạn.
  2. Bấm nút **Cài App** trên thanh header hoặc biểu tượng **Install (màn hình có mũi tên)** ở góc phải thanh địa chỉ trình duyệt.
  3. App sẽ có icon riêng trên Desktop / Taskbar / Start Menu và chạy như phần mềm độc lập.
- **Trên Android (Chrome):**
  1. Mở link → bấm dấu `⋮` → **Cài đặt ứng dụng (Install app)** / **Thêm vào màn hình chính**.
- **Trên iPhone/iPad (Safari):**
  1. Mở link bằng Safari → bấm nút **Chia sẻ (Share)** → **Thêm vào MH chính (Add to Home Screen)**.

---

## 4. Kiểm tra Đồng bộ & Offline

1. Đăng nhập cùng 1 tài khoản Google trên PC và Điện thoại → thêm một giao dịch trên điện thoại sẽ xuất hiện ngay trên PC.
2. Tắt Wi-Fi/4G trên một thiết bị và nhập thử giao dịch → trạng thái góc trên chuyển sang **Ngoại tuyến (Cache)** nhưng app vẫn ghi bình thường; bật lại mạng sẽ tự đồng bộ lên Cloud.
3. Định kỳ vào Tab **Dữ liệu & Hệ thống → Xuất Backup JSON** để lưu một bản sao lưu vật lý trên máy tính.
