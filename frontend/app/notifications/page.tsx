'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';

import { Community, Avatar, Icon, noticeLabels as labels } from '../../components/community/Community';
import s from '../../components/community/community.module.css';
type Notice = { id: string; kind: keyof typeof labels; actor: { displayName: string; avatarMediaId: string | null };
  readAt: string | null; createdAt: string; link: string };
type Page = { data: Notice[]; page: { nextCursor: string | null } };

function timestamp(value: string) {
  const minutes = Math.floor((Date.now() - Date.parse(value)) / 60000);
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return minutes + ' phút trước';
  if (minutes < 1440) return Math.floor(minutes/60) + ' giờ trước';
  return new Date(value).toLocaleDateString('vi-VN', {day:'numeric', month:'long', year:'numeric'});
}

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

  return <Community>
    <h1>Thông báo <span className={s.muted}>{count ? ' (' + count + ' chưa đọc)' : ''}</span></h1>
    <div className={s.tabs + " " + s.filters}>
      <button type="button" aria-pressed={!unread} onClick={() => setUnread(false)}>Tất cả</button>
      <button type="button" aria-pressed={unread} onClick={() => setUnread(true)}>Chưa đọc</button>
      <button type="button" disabled={busy || !count} onClick={() => void mark()}>Đánh dấu đã đọc tất cả</button>
    </div>
    {error && <p role="alert">{error} <button disabled={busy} onClick={() => void reload(true)}>Tải lại</button></p>}
    {!page && !error && <p role="status">Đang tải…</p>}
    {page?.data.length === 0 && <div className={s.empty}><Icon name="bell"/><p>Chưa có thông báo.</p></div>}
    <ul className={s.list}>{page?.data.map(notice => <li key={notice.id} className={s.notice + (notice.readAt ? '' : ' ' + s.unread)}>
      <Avatar person={notice.actor}/><div className={s.details}>
      <Link href={notice.link}>{notice.actor.displayName} {labels[notice.kind]}</Link>
      <time dateTime={notice.createdAt} title={new Date(notice.createdAt).toLocaleString('vi-VN')}>{timestamp(notice.createdAt)}</time></div>
      {!notice.readAt && <button className={s.dot} aria-label="Đánh dấu đã đọc" title="Đánh dấu đã đọc" type="button" disabled={busy} onClick={() => void mark(notice.id)} />}
    </li>)}</ul>
    {page?.page.nextCursor && <button type="button" disabled={busy} onClick={async () => {
      const current = generation.current;
      setBusy(true);
      try {
        const next = await request<Page>(path + '&cursor=' + encodeURIComponent(page.page.nextCursor!));
        if (current === generation.current) setPage({ ...next, data: Array.from(new Map([...page.data, ...next.data].map(n => [n.id,n])).values()) });
      } catch (e) { if (current === generation.current) setError(e instanceof Error ? e.message : 'Không thể tải thêm.'); }
      finally { setBusy(false); }
    }}>Xem thêm thông báo</button>}
  </Community>;
}
