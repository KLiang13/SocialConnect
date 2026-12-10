'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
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
  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>Bài viết đã lưu</h1>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Đang tải…</p>}
    {!busy && !error && items.length === 0 && <p>Chưa có bài viết đã lưu.</p>}
    <ul className="edge-list">{items.map(post => <li key={post.id}>
      <PostCard post={post} /><Link href={'/posts/' + post.id}>Mở bài viết</Link>
    </li>)}</ul>
    {cursor && <button type="button" disabled={busy} onClick={() => void more()}>Xem thêm</button>}
  </section></main>;
}
