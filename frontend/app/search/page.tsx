'use client';

import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SearchLg } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { NativeSelect } from '@/components/base/select/select-native';
import { initials } from '@/utils/initials';
import { ApiError, request } from '../identity/api';
import PostCard, { type Post } from '../posts/card';

type Hit = { kind: 'user'; item: { id: string; username: string; displayName: string } } |
  { kind: 'post'; item: Post } |
  { kind: 'group' | 'page'; item: { id: string; name: string } };
type Page = { data: Hit[]; page: { nextCursor: string | null } };
const row = 'flex items-center gap-3 rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary outline-focus-ring transition hover:bg-primary_hover focus-visible:outline-2';

export default function SearchPage() {
  // useSearchParams cần Suspense để build tĩnh không lỗi.
  return <Suspense fallback={null}><Search /></Suspense>;
}

function Search() {
  const params = useSearchParams();
  const [term, setTerm] = useState('');
  const [type, setType] = useState('user');
  const [query, setQuery] = useState<{ term: string; type: string } | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function fetchPage(q: { term: string; type: string }, cursor?: string) {
    setBusy(true); setError('');
    try {
      const params = new URLSearchParams({ q: q.term, type: q.type });
      if (cursor) params.set('cursor', cursor);
      const result = await request<Page>('/search?' + params);
      setPage(previous => cursor && previous ? { ...result, data: [...previous.data, ...result.data] } : result);
    } catch (e) {
      if (e instanceof ApiError && e.status === 410) setPage(null);
      setError(e instanceof Error ? e.message : 'Không thể tìm kiếm.');
    } finally { setBusy(false); }
  }

  // Ô tìm kiếm trên header điều hướng tới /search?q=…; mỗi lần q đổi thì chạy lại truy vấn.
  const urlTerm = params.get('q')?.trim() ?? '';
  const lastUrlTerm = useRef('');
  useEffect(() => {
    if (urlTerm.length < 2 || urlTerm === lastUrlTerm.current) return;
    lastUrlTerm.current = urlTerm;
    const q = { term: urlTerm, type };
    setTerm(urlTerm); setQuery(q); setPage(null);
    void fetchPage(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlTerm]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = { term: term.trim(), type };
    setQuery(q); setPage(null);
    void fetchPage(q);
  }

  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10">
    <h1 className="text-display-xs font-semibold text-primary">Tìm kiếm</h1>
    <form className="flex flex-col gap-4 rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary sm:flex-row sm:items-end" onSubmit={submit}>
      <Input label="Từ khóa" icon={SearchLg} value={term} onChange={setTerm} minLength={2} maxLength={80} isRequired hideRequiredIndicator className="flex-1" />
      <NativeSelect label="Loại kết quả" value={type} onChange={e => setType(e.target.value)} className="sm:w-44"
        options={[{ label: 'Người dùng', value: 'user' }, { label: 'Bài viết', value: 'post' }, { label: 'Nhóm', value: 'group' }, { label: 'Trang', value: 'page' }]} />
      <Button type="submit" size="md" isDisabled={busy}>Tìm kiếm</Button>
    </form>
    {busy && <div role="status" className="py-6"><LoadingIndicator size="md" label="Đang tìm…" /></div>}
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {page?.data.length === 0 && <EmptyState size="md" className="py-10">
      <EmptyState.Header><EmptyState.FeaturedIcon icon={SearchLg} color="brand" /></EmptyState.Header>
      <EmptyState.Content><EmptyState.Title>Không tìm thấy kết quả.</EmptyState.Title></EmptyState.Content>
    </EmptyState>}
    <ul className="flex flex-col gap-3">{page?.data.map(hit => <li key={hit.item.id}>
      {hit.kind === 'user' ? <Link href={'/u/' + hit.item.username} className={row}><Avatar size="lg" initials={initials(hit.item.displayName)} /><span className="text-md font-medium text-primary">{hit.item.displayName} · <span className="text-tertiary">@{hit.item.username}</span></span></Link>
        : hit.kind === 'post' ? <PostCard post={hit.item} open />
        : <Link href={(hit.kind === 'group' ? '/groups/' : '/pages/') + encodeURIComponent(hit.item.id)} className={row}><Avatar size="lg" initials={initials(hit.item.name)} /><span className="text-md font-medium text-primary">{hit.item.name}</span></Link>}
    </li>)}</ul>
    {page?.page.nextCursor && query && <Button color="secondary" isDisabled={busy}
      onPress={() => void fetchPage(query, page.page.nextCursor!)}>Xem thêm kết quả</Button>}
  </div>;
}
