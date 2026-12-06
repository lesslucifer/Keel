# Keel — việc nào đọc skill nào

Mọi skill của Keel nằm trong thư mục Keel của app, dưới `~/.keel/app/plugin/skills/`. Đọc thẳng tệp, không cài gì vào dự án.

| Việc | Tệp |
|---|---|
| Lập kế hoạch epic hoặc WU, viết báo cáo kết quả | `~/.keel/app/plugin/skills/keel-plan/SKILL.md` và `~/.keel/app/plugin/skills/keel-write/SKILL.md` |
| Quy trình: nhánh, cổng, ghi chú git, ký duyệt, bộ kiểm thử | `~/.keel/app/plugin/skills/keel-workflow/SKILL.md` |
| Review mã nhiều vòng | `~/.keel/app/plugin/skills/keel-code-review/SKILL.md` |
| Dọn tài liệu đã xong vào tầng thấp hơn | `~/.keel/app/plugin/skills/keel-distill/SKILL.md` |
| Điều phối worker (router) | `~/.keel/app/plugin/skills/keel-router/SKILL.md`, cộng `project-router` của dự án nếu có |
| Trang tài liệu HTML có bình luận | skill `htmldoc` của Claude Code |

Sau khi viết hay sửa một trang hoặc tệp dữ liệu trong `docs/`, chạy `keel verify-doc <đường dẫn>`; cuối lượt chạy `keel verify-doc` cho cả cây. Tài liệu đỏ thì sửa ngay trong lượt đó.

Git hook gọi `~/.keel/bin/keel` trước PATH. Liên kết hỏng thì mở app Keel để sửa.
