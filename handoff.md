# Handoff

## 1. Cập nhật lần cuối
- 2026-12-19, Claude (Sonnet 5.5), nhánh `main`, commit gần nhất khi bắt đầu: `49130d9` (wip snapshot). Thay đổi redesign chưa commit.

## 2. Mục tiêu
Thiết kế lại toàn bộ giao diện frontend (danh tính mới, bỏ look Facebook-clone), giữ nguyên API, logic và route.

## 3. Hiện trạng
- Xong: tokens mới, hệ thống CSS, app shell (rail + bottom nav), viết lại auth, home/feed/story, post card, profile, messenger, notifications, friends/search/saved/settings, nhóm/Page/báo cáo/admin, story viewer.
- `tsc --noEmit` pass; detector Impeccable không báo lỗi; đã chụp ảnh bằng Edge với API giả (desktop, mobile, dark).
- NOT RUN: toàn bộ e2e Playwright (`tools/*_browser_e2e.cjs`), `make spec`, build Docker `--no-cache`, dùng thử với dữ liệu thật.

## 4. Đã làm trong session này
- Header cố định (logo, Tin nhắn, Thông báo, Cài đặt, avatar) thay cho mục account ở cuối sidebar; ba mục trên mở popup zoom từ nút bấm (`frontend/app/ui/popup.tsx`, `frontend/app/ui/mobile-menu.tsx`, `frontend/app/shell.tsx`). `Messenger`, `Notifications`, `Settings` có prop `embedded`; route `/messages`, `/notifications`, `/settings` vẫn giữ làm deep link. Đã chụp thử desktop/mobile với API giả, `tsc` pass; e2e chưa chạy (assert điều hướng sidebar tới 3 mục này sẽ lệch).
- `design/tokens.json` → `frontend/app/tokens.generated.css` (sinh lại bằng generator).
- `frontend/app/globals.css`, `frontend/app/screens.css` (mới), `frontend/app/shell.tsx` (mới), `frontend/app/ui/{icon,avatar,page-header}.tsx` (mới), `frontend/app/layout.tsx`.
- Xóa `frontend/app/home-navigation.*` (shell thay thế).
- Viết lại/sửa JSX các màn hình trong `frontend/app/**`; `PRODUCT.md`, `docs/design/ui-redesign.html`.

- Bảng tin/nhóm (2026-12-19): `frontend/app/posts/card.tsx` viết lại theo layout mạng xã hội (tên ▸ nhóm, thời gian tương đối, icon đối tượng, thanh đếm, thanh Thích/Bình luận/Chia sẻ; Thích gọi `PUT/DELETE /posts/{id}/reaction`). `frontend/app/groups/groups.tsx` có cover, tab Thảo luận/Giới thiệu/Mọi người/Quản trị, cột Giới thiệu, lưới danh sách nhóm. Mới: `frontend/utils/relative-time.ts`. `tsc` pass; chưa chụp ảnh/e2e.

- Popup bài viết (`posts/post-dialog.tsx`, `ui/dialog-shell.tsx`) và popup Chia sẻ (`posts/share-dialog.tsx`: chú thích + đối tượng + Chia sẻ ngay + sao chép liên kết). Cảm xúc chỉ còn nút Thích dạng icon (`ReactionPicker` trong `comments.tsx`); ô bình luận ghim đáy popup. e2e cũ tìm nút "Đăng bài chia sẻ"/dropdown cảm xúc sẽ lệch.

- Trang `/groups` (2026-12-19): viết lại theo mẫu người dùng đưa — `frontend/app/groups/home.tsx` (mới): cột trái Nhóm (tìm kiếm, Bảng feed/Khám phá/Nhóm của bạn, Tạo nhóm mới, Nhóm đã tham gia), cột giữa "Hoạt động mới đây". Không có API feed theo nhóm nên lấy `/feed?mode=latest` rồi lọc bài có `group` (tối đa 5 trang/lần). Bỏ dòng "Lần hoạt động gần nhất" vì API không có dữ liệu. `groups.tsx` giờ chỉ còn trang chi tiết nhóm (`id` bắt buộc). `tsc` pass; chưa chụp ảnh/e2e (e2e cũ tìm `<details>` "Tạo nhóm" sẽ lệch).

- Trang hồ sơ `/u/[username]` (2026-12-19): viết lại layout theo mẫu — cover 16:5, avatar lớn đè cover, tên + đếm bạn bè/người theo dõi, nút hành động theo quan hệ, tab Bài viết/Giới thiệu/Bạn bè; cột trái Giới thiệu + lưới 9 bạn bè (sticky), cột phải ô "Bạn đang nghĩ gì?" (chỉ chủ hồ sơ) + bài viết từ `GET /users/{id}/posts`. File: `frontend/app/u/[username]/profile.tsx`, `sections.tsx` (mới). `tsc` pass, detector sạch; chưa chụp ảnh/e2e. Bỏ nút "Trang chủ" trên cover (shell đã có điều hướng). Không làm Reels/Ảnh/quảng cáo vì không có API.

- Trang `/posts/[id]` (2026-12-19): bài có ảnh/video dùng bố cục xem ảnh — sân khấu đen bên trái (`posts/[id]/stage.tsx`, chuyển ảnh bằng nút/phím mũi tên), panel bên phải gồm tác giả, nội dung, Thích/Bình luận/Chia sẻ, bình luận cuộn riêng, ô nhập ghim đáy; xếp dọc trên điện thoại. Bài chỉ có chữ và popup giữ bố cục cũ. `PostCard` có thêm prop `hideMedia`, `flat`. `tsc` pass, detector sạch; chưa chụp ảnh/e2e. Không làm mục sắp xếp "Phù hợp nhất" vì API không có.

- Popup Cài đặt (2026-12-19): thiết kế lại thành hai ngăn — danh sách mục bên trái (Hồ sơ, Ảnh, Giao diện, Mật khẩu, Phiên đăng nhập), nội dung một mục bên phải; điện thoại là danh sách → chi tiết có nút quay lại. Chủ đề chọn bằng 3 ô xem trước (radio). File: `frontend/app/settings/page.tsx` (logic + layout), `settings/sections.tsx` (mới), `settings/theme-control.tsx`, `shell.tsx` (size popup, `scroll={false}`). API và hành vi giữ nguyên. `tsc` pass, detector sạch; chưa chụp ảnh/e2e (e2e cũ tìm tiêu đề "Hồ sơ"/"Đổi mật khẩu" trong cùng một cuộn sẽ lệch).

## 5. Bước tiếp theo
1. Bật Docker, chạy `make e2e` và sửa các assert lệch markup nếu có (thay đổi chủ ý: nút mật khẩu dùng `aria-label`, nav chính ở bottom bar trên mobile chỉ có 5 mục).
2. Dùng thử với dữ liệu seed (`make seed`) trên desktop và mobile, đặc biệt Messenger, Nhóm/Page, admin report.
3. Rà các trạng thái hiếm (lỗi API, không có quyền) trên từng màn hình.

## 6. Quyết định đã chốt
- Hướng “chuẩn mạng xã hội, sạch và tinh”, teal + san hô; system font; icon SVG vẽ tay (không thêm dependency).
- Shell dựng ở `layout.tsx` (client), tự ẩn trên /login, /register, /stories/*, và khi chưa đăng nhập.

## 7. Lỗi / rủi ro / việc bị chặn
- Chưa chạy e2e nên chưa biết assert nào lệch. Preview dùng API giả, chưa kiểm với dữ liệu thật.
- `docs/09-IMPLEMENTATION.md` và `design/*-reference.html` vẫn mô tả giao diện cũ.

## 8. Cách chạy
- `docker compose up -d --build` (xem README), kiểm tra `npm --prefix frontend run typecheck`.
- Sinh token: `uv run python tools/generate_starter.py`.
- Biến môi trường: không thêm biến mới.
