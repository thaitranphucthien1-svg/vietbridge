# Phúc Thiện AI — bản web cho iPhone

Dịch thuật Anh ⇄ Việt và giải bài tập tiếng Anh bằng AI **chạy ngay trên iPhone** (WebGPU), miễn phí, không tài khoản, không máy chủ AI. Sau khi tải mô hình lần đầu, dùng được khi không có mạng.

Tác giả: ThS. BS. Thái Trần Phúc Thiện

**Mở trên iPhone:** https://thaitranphucthien1-svg.github.io/vietbridge/

## Cài như ứng dụng
1. Mở link trên bằng **Safari** (cần iOS 26 trở lên).
2. Bấm **Chia sẻ** → **Thêm vào MH chính** → bật "Mở dưới dạng ứng dụng web" → **Thêm**.
3. Mở Phúc Thiện AI từ Màn hình chính → **Cá nhân → Quản lý mô hình AI** → tải **Qwen3 1.7B** (≈1 GB, dùng Wi-Fi, để màn hình sáng đến khi xong).
4. Bật chế độ máy bay để thử dùng ngoại tuyến.

## Công nghệ
- AI: Qwen3 0.6B / 1.7B / 4B (Apache-2.0), lượng tử 4-bit, chạy bằng WebLLM (Apache-2.0) trên WebGPU, trong Web Worker.
- OCR: Tesseract.js (tiếng Việt + Anh) chạy trên máy. PDF: pdf.js. Word: JSZip.
- Lưu trữ: IndexedDB trên máy. Ngoại tuyến: Service Worker.
- Thư viện được tải về thư mục `vendor/` khi build (`scripts/vendor.sh`) và đăng lên GitHub Pages tự động mỗi lần đẩy mã (`.github/workflows/pages.yml`).

## Giới hạn
- Cần iOS 26+ (WebGPU). Mô hình 4B có thể bị Safari đóng trên máy 6 GB RAM.
- iOS không cho web app nhận nội dung từ nút Chia sẻ của ứng dụng khác; hãy sao chép rồi bấm Dán, hoặc dùng Chụp ảnh/Tài liệu.
- Kết quả AI có thể sai ở câu khó: đọc phần giải thích, dùng mức "Chính xác cao" và chạy "Kiểm thử độ chính xác" để biết tỷ lệ đúng thực tế.
