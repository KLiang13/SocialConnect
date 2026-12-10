'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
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

  function reload(value = mode) {
    setPage(null); setBusy(true); setError('');
    setMode(value); setRevision(old => old + 1);
  }

  useLiveAccess(event => { if (event === 'access.changed' || event === 'refresh') reload(); });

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

  return <section aria-label="Bảng tin">
    <h2>Bảng tin</h2>
    <div className="edge-controls">
      <button type="button" aria-pressed={mode === 'ranked'} onClick={() => reload('ranked')}>Xếp hạng</button>
      <button type="button" aria-pressed={mode === 'latest'} onClick={() => reload('latest')}>Mới nhất</button>
    </div>
    {mode === 'ranked' && <p>Xếp hạng xét tối đa 500 bài phù hợp trong 14 ngày. Chọn Mới nhất để xem các bài cũ hơn.</p>}
    {busy && <p role="status">Đang tải bảng tin…</p>}
    {error && <><p role="alert">{error}</p><button type="button" onClick={() => reload()}>Tải lại bảng tin</button></>}
    {!busy && !error && page?.data.length === 0 && <p>Chưa có bài viết trong bảng tin.</p>}
    <ul className="edge-list">{page?.data.map(post => <li key={post.id}>
      <PostCard post={post} /><Link href={'/posts/' + post.id}>Mở bài viết</Link>
    </li>)}</ul>
    {page?.page.nextCursor && <button type="button" disabled={busy} onClick={() => void more()}>Xem thêm bài viết</button>}
  </section>;
}
