'use client';

import { useEffect, useState } from 'react';
import { Home02 } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Button } from '@/components/base/buttons/button';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import PostCard, { type Post } from './card';

type Page = { data: Post[]; page: { nextCursor: string | null } };

export default function Feed() {
  const [mode, setMode] = useState('ranked');
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    request<Page>('/feed?mode=' + mode).then(result => { if (active) setPage(result); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không thể tải bảng tin.'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [mode, revision]);

  // Đổi chế độ xem thì xóa danh sách cũ; làm mới do sự kiện realtime thì giữ nguyên danh sách để
  // các thẻ bài (và popup bình luận/chia sẻ đang mở bên trong) không bị gỡ khỏi DOM giữa chừng.
  function reload(value = mode, keepList = false) {
    if (!keepList) setPage(null);
    setBusy(true); setError('');
    setMode(value); setRevision(old => old + 1);
  }

  useLiveAccess(event => { if (event === 'access.changed' || event === 'refresh') reload(mode, true); });

  async function more() {
    if (!page?.page.nextCursor || busy) return;
    setBusy(true); setError('');
    try {
      const next = await request<Page>('/feed?mode=' + mode + '&cursor=' + encodeURIComponent(page.page.nextCursor));
      setPage({ ...next, data: [...page.data, ...next.data] });
    } catch (e) {
      if (e instanceof ApiError && e.status === 410) setPage(null);
      setError(e instanceof Error ? e.message : 'Không thể tải thêm.');
    } finally { setBusy(false); }
  }

  return <section aria-label="Bảng tin" className="flex flex-col gap-4">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-semibold text-primary">Bảng tin</h2>
      <div className="flex gap-2">
        <Button size="sm" color={mode === 'ranked' ? 'primary' : 'secondary'} aria-pressed={mode === 'ranked'} onPress={() => reload('ranked')}>Xếp hạng</Button>
        <Button size="sm" color={mode === 'latest' ? 'primary' : 'secondary'} aria-pressed={mode === 'latest'} onPress={() => reload('latest')}>Mới nhất</Button>
      </div>
    </div>
    {mode === 'ranked'}
    {busy && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải bảng tin…" /></div>}
    {error && <div className="flex flex-col items-start gap-3"><p role="alert" className="text-sm text-error-primary">{error}</p><Button size="sm" color="secondary" onPress={() => reload()}>Tải lại bảng tin</Button></div>}
    {!busy && !error && page?.data.length === 0 && <EmptyState size="md" className="py-10">
      <EmptyState.Header><EmptyState.FeaturedIcon icon={Home02} color="brand" /></EmptyState.Header>
      <EmptyState.Content><EmptyState.Title>Chưa có bài viết trong bảng tin.</EmptyState.Title></EmptyState.Content>
    </EmptyState>}
    <ul className="flex flex-col gap-4">{page?.data.map(post => <li key={post.id}><PostCard post={post} open /></li>)}</ul>
    {page?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void more()}>Xem thêm bài viết</Button>}
  </section>;
}
