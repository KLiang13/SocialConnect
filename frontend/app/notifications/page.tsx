'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';

const labels = {
  friend_request: 'đã gửi lời mời kết bạn', friend_accept: 'đã chấp nhận lời mời kết bạn',
  post_reaction: 'đã bày tỏ cảm xúc về bài viết', post_comment: 'đã bình luận',
  comment_reply: 'đã trả lời bình luận', post_share: 'đã chia sẻ bài viết',
  group_request: 'đã gửi yêu cầu tham gia nhóm', group_approve: 'đã duyệt yêu cầu tham gia nhóm',
};
type Notice = { id: string; kind: keyof typeof labels; actor: { displayName: string };
  readAt: string | null; createdAt: string; link: string };
type Page = { data: Notice[]; page: { nextCursor: string | null } };

export default function Notifications() {
  const [page, setPage] = useState<Page | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [unread, setUnread] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const path = '/notifications?unread=' + unread;

  async function reload(clear = false) {
    const current = ++generation.current;
    if (clear) { setPage(null); setCount(null); }
    try {
      const [next, counter] = await Promise.all([request<Page>(path), request<{ data: { count: number } }>('/notifications/unread-count')]);
      if (current === generation.current) { setPage(next); setCount(counter.data.count); setError(''); }
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) window.location.replace('/login');
      else setError(e instanceof Error ? e.message : 'Không thể tải thông báo.');
    }
  }

  useEffect(() => { void reload(true); return () => { generation.current++; }; }, [path]);
  useLiveAccess(event => { void reload(event === 'access.changed'); });

  async function mark(id?: string) {
    if (busy) return;
    setBusy(true);
    try {
      await request(id ? '/notifications/' + id + '/read' : '/notifications/read-all', 'PUT');
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật thông báo.'); }
    finally { setBusy(false); }
  }

  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>Thông báo{count ? ' (' + count + ' chưa đọc)' : ''}</h1>
    <div className="edge-controls">
      <button type="button" aria-pressed={!unread} onClick={() => setUnread(false)}>Tất cả</button>
      <button type="button" aria-pressed={unread} onClick={() => setUnread(true)}>Chưa đọc</button>
      <button type="button" disabled={busy || !count} onClick={() => void mark()}>Đánh dấu đã đọc tất cả</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!page && !error && <p role="status">Đang tải…</p>}
    {page?.data.length === 0 && <p>Chưa có thông báo.</p>}
    <ul className="edge-list">{page?.data.map(notice => <li key={notice.id}>
      <Link href={notice.link}>{notice.actor.displayName} {labels[notice.kind]}</Link>
      <time dateTime={notice.createdAt}>{new Date(notice.createdAt).toLocaleString('vi-VN')}</time>
      {!notice.readAt && <button type="button" disabled={busy} onClick={() => void mark(notice.id)}>Đánh dấu đã đọc</button>}
    </li>)}</ul>
    {page?.page.nextCursor && <button type="button" disabled={busy} onClick={async () => {
      const current = generation.current;
      setBusy(true);
      try {
        const next = await request<Page>(path + '&cursor=' + encodeURIComponent(page.page.nextCursor!));
        if (current === generation.current) setPage({ ...next, data: [...page.data, ...next.data] });
      } catch (e) { setError(e instanceof Error ? e.message : 'Không thể tải thêm.'); }
      finally { setBusy(false); }
    }}>Xem thêm thông báo</button>}
  </section></main>;
}
