'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell01 } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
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

/** `embedded` renders inside the header popup: no page chrome, links close the popup, the unread count is reported upward. */
export default function Notifications({ embedded = false, onNavigate, onCount }: { embedded?: boolean; onNavigate?: () => void; onCount?: (count: number) => void }) {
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
      if (current === generation.current) { setPage(next); setCount(counter.data.count); setError(''); onCount?.(counter.data.count); }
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

  return <div className={embedded ? 'flex w-full flex-col gap-4 p-4' : 'mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10'}>
    {embedded ? <p role="status" className="text-sm text-tertiary">{count ? count + ' thông báo chưa đọc' : 'Bạn đã đọc hết thông báo.'}</p>
      : <h1 className="text-display-xs font-semibold text-primary">{'Thông báo' + (count ? ' (' + count + ' chưa đọc)' : '')}</h1>}
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" color={!unread ? 'primary' : 'secondary'} aria-pressed={!unread} onPress={() => setUnread(false)}>Tất cả</Button>
      <Button size="sm" color={unread ? 'primary' : 'secondary'} aria-pressed={unread} onPress={() => setUnread(true)}>Chưa đọc</Button>
      <Button size="sm" color="tertiary" className="ml-auto" isDisabled={busy || !count} onPress={() => void mark()}>Đánh dấu đã đọc tất cả</Button>
    </div>
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {!page && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải…" /></div>}
    {page?.data.length === 0 && <EmptyState size="md" className="py-10">
      <EmptyState.Header><EmptyState.FeaturedIcon icon={Bell01} color="brand" /></EmptyState.Header>
      <EmptyState.Content><EmptyState.Title>Chưa có thông báo.</EmptyState.Title></EmptyState.Content>
    </EmptyState>}
    <ul className={cx('flex flex-col divide-y divide-secondary overflow-hidden rounded-xl bg-primary', !embedded && 'shadow-xs ring-1 ring-secondary')}>{page?.data.map(notice =>
      <li key={notice.id} className={cx('flex items-center gap-3 p-4', !notice.readAt && 'bg-brand-primary')}>
        <Avatar size="lg" initials={initials(notice.actor.displayName)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Link href={notice.link} onClick={onNavigate} className="text-md text-secondary hover:underline"><strong className="font-semibold text-primary">{notice.actor.displayName}</strong> {labels[notice.kind]}</Link>
          <time dateTime={notice.createdAt} className="text-sm text-tertiary">{new Date(notice.createdAt).toLocaleString('vi-VN')}</time>
        </div>
        {!notice.readAt && <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void mark(notice.id)}>Đánh dấu đã đọc</Button>}
      </li>)}</ul>
    {page?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={async () => {
      const current = generation.current;
      setBusy(true);
      try {
        const next = await request<Page>(path + '&cursor=' + encodeURIComponent(page.page.nextCursor!));
        if (current === generation.current) setPage({ ...next, data: [...page.data, ...next.data] });
      } catch (e) { setError(e instanceof Error ? e.message : 'Không thể tải thêm.'); }
      finally { setBusy(false); }
    }}>Xem thêm thông báo</Button>}
  </div>;
}
