'use client';

import { useEffect, useState } from 'react';
import { Bookmark } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Button } from '@/components/base/buttons/button';
import { request } from '../identity/api';
import PostCard, { type Post } from '../posts/card';

type Page = { data: Post[]; page: { nextCursor: string | null } };

export default function SavedPosts() {
  const [items, setItems] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    request<Page>('/saved').then(result => {
      if (active) { setItems(result.data); setCursor(result.page.nextCursor); }
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không thể tải bài.'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);
  async function more() {
    if (busy || !cursor) return;
    setBusy(true); setError('');
    try {
      const result = await request<Page>('/saved?cursor=' + encodeURIComponent(cursor));
      setItems(old => [...old, ...result.data]); setCursor(result.page.nextCursor);
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể tải bài.'); }
    finally { setBusy(false); }
  }
  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10">
    <h1 className="text-display-xs font-semibold text-primary">Bài viết đã lưu</h1>
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {busy && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải…" /></div>}
    {!busy && !error && items.length === 0 && <EmptyState size="md" className="py-10">
      <EmptyState.Header><EmptyState.FeaturedIcon icon={Bookmark} color="brand" /></EmptyState.Header>
      <EmptyState.Content><EmptyState.Title>Chưa có bài viết đã lưu.</EmptyState.Title></EmptyState.Content>
    </EmptyState>}
    <ul className="flex flex-col gap-4">{items.map(post => <li key={post.id}><PostCard post={post} open /></li>)}</ul>
    {cursor && <Button color="secondary" isDisabled={busy} onPress={() => void more()}>Xem thêm</Button>}
  </div>;
}
