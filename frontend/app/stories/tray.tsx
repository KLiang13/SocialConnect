'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import type { Audience, Story, StoryBucket, StoryPage } from './types';

type Intent = { body: string; audience: Audience; file: File | null; key: string; mediaId?: string };

export default function StoryTray() {
  const [page, setPage] = useState<StoryPage<StoryBucket>>();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<Audience>('friends');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const intent = useRef<Intent | null>(null);

  const reload = useCallback(async (clear = false, cursor?: string) => {
    const current = ++generation.current;
    if (clear) setPage(undefined);
    try {
      const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
      const next = await request<StoryPage<StoryBucket>>('/stories/tray' + query);
      if (current === generation.current) {
        setPage(previous => cursor && previous ? { ...next, data: [...previous.data, ...next.data] } : next);
      }
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) window.location.replace('/login');
      else setError(e instanceof Error ? e.message : 'Không thể tải tin.');
    }
  }, []);
  useEffect(() => {
    void reload();
    return () => { generation.current++; intent.current = null; };
  }, [reload]);
  useLiveAccess(event => {
    if (event === 'access.changed' || event === 'refresh') void reload(event === 'access.changed');
  });

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = body.trim();
    if (busy || (!text && !file)) return;
    const old = intent.current;
    const attempt = old?.body === text && old.file === file && old.audience === audience
      ? old : { body: text, audience, file, key: crypto.randomUUID() };
    intent.current = attempt;
    setBusy(true); setError('');
    try {
      if (attempt.file && !attempt.mediaId) {
        const upload = new FormData();
        upload.set('file', attempt.file); upload.set('purpose', 'story');
        attempt.mediaId = (await request<{ data: { id: string } }>('/media', 'POST', upload)).data.id;
      }
      if (intent.current !== attempt) return;
      const { data } = await request<{ data: Story }>('/stories', 'POST', {
        audience: attempt.audience, body: attempt.body, mediaId: attempt.mediaId,
      }, { 'Idempotency-Key': attempt.key });
      window.location.assign('/stories/' + encodeURIComponent(data.id));
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể đăng tin.'); }
    finally { setBusy(false); }
  }

  return <section aria-label="Tin">
    <div className="edge-controls">
      <h2>Tin</h2>
      <button type="button" aria-expanded={open} disabled={busy} onClick={() => {
        if (open) { setBody(''); setFile(null); setAudience('friends'); intent.current = null; }
        setError(''); setOpen(!open);
      }}>{open ? 'Đóng tạo tin' : 'Tạo tin'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!page && !error && <p role="status">Đang tải tin…</p>}
    {open && <form onSubmit={create}>
      <label>Nội dung tin<textarea value={body} maxLength={500} disabled={busy} onChange={e => setBody(e.target.value)} /></label>
      <label>Ảnh hoặc video cho tin<input type="file" disabled={busy} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
        onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
      <label>Đối tượng xem tin<select value={audience} disabled={busy} onChange={e => setAudience(e.target.value as Audience)}>
        <option value="friends">Bạn bè</option><option value="public">Công khai</option><option value="only_me">Chỉ mình tôi</option>
      </select></label>
      <button disabled={busy || (!body.trim() && !file)}>{busy ? 'Đang đăng…' : 'Đăng tin'}</button>
    </form>}
    {page?.data.length === 0 && <p>Chưa có tin đang hoạt động.</p>}
    <ul className="story-strip">{page?.data.map(bucket => {
      const story = bucket.stories.find(item => !item.viewed) ?? bucket.stories[0];
      if (!story) return null;
      return <li key={bucket.owner.id}><Link href={'/stories/' + encodeURIComponent(story.id)}>
        <strong>{bucket.owner.displayName}</strong><span>{bucket.allViewed ? 'Đã xem' : 'Tin mới'}</span>
      </Link></li>;
    })}</ul>
    {page?.page.nextCursor && <button type="button" onClick={() => void reload(false, page.page.nextCursor ?? undefined)}>Xem thêm tin</button>}
  </section>;
}
