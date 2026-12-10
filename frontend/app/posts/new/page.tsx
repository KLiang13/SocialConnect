'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { request } from '../../identity/api';

export default function NewPost() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const previous = useRef<{ content: string; key: string } | null>(null);
  const uploaded = useRef<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const body = String(form.get('body') ?? '').trim();
    const audience = String(form.get('audience'));
    const file = form.get('file');
    if (!body && (!(file instanceof File) || file.size === 0)) {
      setError('Hãy nhập nội dung hoặc thêm tệp.');
      return;
    }
    setBusy(true); setError('');
    try {
      const mediaIds: string[] = [];
      if (file instanceof File && file.size > 0) {
        if (!uploaded.current) {
          const upload = new FormData();
          upload.set('purpose', 'post'); upload.set('file', file);
          uploaded.current = (await request<{ data: { id: string } }>('/media', 'POST', upload)).data.id;
        }
        mediaIds.push(uploaded.current);
      }
      const content = JSON.stringify({ body, audience, mediaIds });
      const key = previous.current?.content === content ? previous.current.key : crypto.randomUUID();
      previous.current = { content, key };
      const { data } = await request<{ data: { id: string } }>('/posts', 'POST', { body, audience, mediaIds }, { 'Idempotency-Key': key });
      window.location.assign('/posts/' + data.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể đăng bài.');
    } finally { setBusy(false); }
  }

  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>Tạo bài viết</h1>
    {error && <p role="alert">{error}</p>}
    <form className="identity-form" aria-busy={busy} onSubmit={submit}>
      <label>Nội dung<textarea name="body" maxLength={5000} /></label>
      <label>Đối tượng xem<select name="audience" defaultValue="friends">
        <option value="public">Công khai</option><option value="friends">Bạn bè</option><option value="only_me">Chỉ mình tôi</option>
      </select></label>
      <label>Ảnh hoặc video<input name="file" type="file" disabled={busy} onChange={() => { uploaded.current = null; }} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" /></label>
      <button type="submit" disabled={busy}>{busy ? 'Đang đăng…' : 'Đăng bài'}</button>
    </form>
  </section></main>;
}
