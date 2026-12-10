# 01 — Đặc tả sản phẩm và phạm vi

## Mục tiêu
SocialConnect là social web app đa người dùng, desktop/mobile, tương tác và lưu dữ liệu thật, mô phỏng các luồng Facebook quen thuộc cho demo/portfolio/đồ án và triển khai nhỏ. Không tái tạo hệ thống nội bộ/thuật toán độc quyền Facebook, logo, ảnh hoặc tài sản có bản quyền của Meta. Sản phẩm dùng tiếng Việt mặc định, tên route/API tiếng Anh, thiết kế có thể i18n sau nhưng không xây hệ dịch nhiều ngôn ngữ v1.

**Phạm vi nghiệm thu v1:** người A đăng ký, tìm/kết bạn B, đăng nội dung có ảnh/video, B nhìn thấy theo quyền, phản hồi, chia sẻ/lưu, chat realtime, thông báo, Story, nhóm/trang, báo cáo và admin xử lý. Người C không được phép đọc dữ liệu kín kể cả gọi API trực tiếp. State còn đúng sau restart. UI nhất quán, không nút chết trong scope.

### Tác nhân
- Guest: đăng ký/đăng nhập, không xem feed/profile/content (v1 không public web index).
- User ACTIVE: tự quản lý hồ sơ/tài khoản, giao tiếp, tham gia cộng đồng. Friend/follower là relationship, không phải loại tài khoản.
- Chủ sở hữu / quản trị / moderator nhóm: vai trò theo group; admin/editor Page là vai trò theo page. Admin hệ thống là quyền tách riêng. Không mặc nhiên cấp admin hệ thống quyền đọc DM.
- Suspended: mọi session bị từ chối, không xuất hiện nội dung mới/đang hiển thị cho người khác theo visibility; admin vẫn được xem mục báo cáo tương ứng để kiểm duyệt.

## Feature catalog (ID dùng xuyên tài liệu)
| ID | Phạm vi bắt buộc | Ưu tiên | Phase |
|---|---|---|---|
| F01 | Đăng ký email/password, login, logout, session, đổi mật khẩu, quản lý session khác | core | P1 |
| F02 | Profile: username, tên, bio, avatar, cover, thành phố, ngày tham gia, theme | core | P1 |
| F03 | Friend request gửi/hủy/chấp nhận/từ chối, unfriend, follow/unfollow, block/unblock, gợi ý bạn bè | core | P2 |
| F04 | Post text/ảnh/video, audience public/friends/only_me, edit/delete, permalink | core | P3 |
| F05 | Reaction (like/love/care/haha/wow/sad/angry), comment + reply một tầng, edit/delete, share trực tiếp, bookmark | core | P3 |
| F06 | Home feed ranked/latest, profile feed, search người/bài/nhóm/trang, infinite cursor list | core | P4 |
| F07 | Notification persisted + unread/read/all, realtime và reload | core | P5 |
| F08 | Messenger direct/group: text/ảnh/video, reply, read receipt, typing, presence, thêm/rời nhóm, reconnect | core | P5 |
| F09 | Story ảnh/video/text, audience public/friends/only_me, 24h, viewer list owner | full | P6 |
| F10 | Groups public/private, join request/approve, roles, group posts, leave/remove/ban | full | P7 |
| F11 | Pages: create/edit, admin/editor, follow/unfollow, publish public post | full | P7 |
| F12 | Report user/post/comment/story/group/page/message; admin queue, resolve/dismiss, hide/suspend/restore, audit | full | P8 |
| F13 | Responsive shell, dark mode, keyboard, lỗi/empty/loading, locale VI, no dead buttons | cross | P0–P9 |
| F14 | Security, migration/seed, test, Docker, docs, restart and observability | cross | P0–P9 |

### Ngoài phạm vi (không hiển thị action giả)
Marketplace, ads, Reels riêng, livestream, gọi thoại/video, thanh toán, game, login social, email verify/reset qua nhà cung cấp, E2EE, web push, contact sync, public crawler indexing, fanout hàng triệu người, native app, machine learning ranking, data export/hard-delete account self-service, location sharing, tag/mention phức tạp, polling/event, multi-level reply vô hạn. Có thể thêm sau; không tạo bảng placeholder. Page/group vẫn phải hoạt động thật. Thông báo realtime trong web, không push khi offline; offline xem lại DB.

### SLO nghiệm thu nhỏ (không tuyên bố production-scale)
- Fixture 10k posts, 500 users, 30k reactions; feed 20 items, search 20 items, chat 30 items. Ghi EXPLAIN ANALYZE và p95 benchmark local với cấu hình máy; mục tiêu API list p95 ≤ 500ms tại 10 concurrent clients, không tính upload/network ngoài. Nếu không đạt, report FAIL và giải thích, không làm giả.
- Realtime khi hai browser online localhost: mục tiêu 95% event ≤ 2s (10 mẫu trở lên); DB authoritative, client reconnect catch-up. Không cam kết tuyệt đối delivery tức thời.
- Responsive 390, 768, 1440px; không overflow ngang; tab order, focus, contrast text ≥4.5:1 trừ ngoại lệ WCAG; có reduced-motion.
