'use client';

import DialogShell from '../ui/dialog-shell';
import PostView from './[id]/view';

/** Popup chứa bài viết đầy đủ: bình luận, cảm xúc, chỉnh sửa. Dùng lại PostView của trang chi tiết. */
export default function PostDialog({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  return <DialogShell title={title} onClose={onClose}><PostView id={id} embedded /></DialogShell>;
}
