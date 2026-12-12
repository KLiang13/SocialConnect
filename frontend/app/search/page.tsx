'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import PostCard, { type Post } from '../posts/card';

type Hit = { kind: 'user'; item: { id: string; username: string; displayName: string } } |
  { kind: 'post'; item: Post } |
  { kind: 'group' | 'page'; item: { id: string; name: string } };
type Page = { data: Hit[]; page: { nextCursor: string | null } };

export default function Search() {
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

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = { term: term.trim(), type };
    setQuery(q); setPage(null);
    void fetchPage(q);
  }

  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>Tìm kiếm</h1>
    <form className="identity-form" onSubmit={submit}>
      <label>Từ khóa<input value={term} onChange={e => setTerm(e.target.value)} minLength={2} maxLength={80} required /></label>
      <label>Loại kết quả<select value={type} onChange={e => setType(e.target.value)}>
        <option value="user">Người dùng</option><option value="post">Bài viết</option>
        <option value="group">Nhóm</option><option value="page">Trang</option>
      </select></label>
      <button type="submit" disabled={busy}>Tìm kiếm</button>
    </form>
    {busy && <p role="status">Đang tìm…</p>}
    {error && <p role="alert">{error}</p>}
    {page?.data.length === 0 && <p>Không tìm thấy kết quả.</p>}
    <ul className="edge-list">{page?.data.map(hit => <li key={hit.item.id}>
      {hit.kind === 'user' ? <Link href={'/u/' + hit.item.username}>{hit.item.displayName} · @{hit.item.username}</Link>
        : hit.kind === 'post' ? <><PostCard post={hit.item}/><Link href={'/posts/' + hit.item.id}>Mở bài viết</Link></>
        : <Link href={(hit.kind === 'group' ? '/groups/' : '/pages/') + encodeURIComponent(hit.item.id)}>{hit.item.name}</Link>}
    </li>)}</ul>
    {page?.page.nextCursor && query && <button type="button" disabled={busy}
      onClick={() => void fetchPage(query, page.page.nextCursor!)}>Xem thêm kết quả</button>}
  </section></main>;
}
