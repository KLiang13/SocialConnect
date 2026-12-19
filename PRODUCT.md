# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Người dùng Việt Nam dùng mạng xã hội trên desktop và mobile: kết bạn, đăng bài ảnh/video, nhắn tin realtime, xem Story, tham gia nhóm và Page. Vai trò khác: chủ/moderator nhóm, admin/editor Page, admin hệ thống xử lý báo cáo. Demo/portfolio/đồ án và triển khai nhỏ.

## Product Purpose
Social web app đa người dùng, dữ liệu thật, mô phỏng các luồng mạng xã hội quen thuộc (profile, bạn bè, feed, bài viết, reaction/comment, Messenger, Story, nhóm, Page, báo cáo/admin). Thành công: người A kết bạn B, đăng nội dung, B thấy theo quyền, chat realtime, báo cáo và admin xử lý; người C không đọc được dữ liệu kín.

## Capabilities and Constraints
- Tiếng Việt mặc định (lang="vi"); route/API tiếng Anh. Light + dark. Responsive desktop/mobile.
- Next.js 16 + React 19 + TypeScript (frontend), Go backend; frontend chỉ là UI, không thêm module/API giả.
- Không nút chết: control chỉ hiện khi API và quyền hoạt động.
- Không dùng logo/ảnh/tài sản của Meta; không clone Facebook.
- design/tokens.json là nguồn token, sinh tokens.generated.css (make spec kiểm drift).
- Ngoài phạm vi v1: không public web index cho guest.

## Brand Commitments
Tên SocialConnect. Người dùng quyết định (2026-12-19): danh tính thị giác mới hoàn toàn, bỏ look Facebook-clone; cho phép viết lại cấu trúc component tự do (e2e Playwright có thể phải cập nhật).

## Product Principles
- Quyền riêng tư nhìn thấy được: audience, vai trò, trạng thái hiện rõ trên từng nội dung.
- Mọi trạng thái đều thiết kế: loading, empty, error, không có quyền, offline.
- Nhanh và quen tay: mô hình điều hướng mạng xã hội dùng ngay không cần học.
- Tin cậy khi kiểm duyệt: báo cáo và quyết định admin minh bạch, có dấu vết.

## Accessibility & Inclusion
Phím tắt/keyboard, focus rõ, touch target ≥44px, tương phản AA, hỗ trợ reduced motion.
