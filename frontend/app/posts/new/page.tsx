'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Image01, Lock01, Users01, Globe01, X } from '@untitledui/icons';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { NativeSelect } from '@/components/base/select/select-native';
import { initials } from '@/utils/initials';
import { request } from '../../identity/api';

const AUDIENCES = [
  { label: 'Công khai', value: 'public', icon: Globe01 },
  { label: 'Bạn bè', value: 'friends', icon: Users01 },
  { label: 'Chỉ mình tôi', value: 'only_me', icon: Lock01 },
];

export default function NewPost() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState('friends');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const previous = useRef<{ content: string; key: string } | null>(null);
  const uploaded = useRef<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/me', { cache: 'no-store', signal: controller.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (j) setName(j.data.displayName); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  // Tạo URL xem trước cho tệp đã chọn và thu hồi khi đổi tệp để không rò bộ nhớ.
  useEffect(() => {
    if (!file) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(next: File | null) { uploaded.current = null; setFile(next); }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const text = body.trim();
    if (!text && !file) { setError('Hãy nhập nội dung hoặc thêm tệp.'); return; }
    setBusy(true); setError('');
    try {
      const mediaIds: string[] = [];
      if (file) {
        if (!uploaded.current) {
          const upload = new FormData();
          upload.set('purpose', 'post'); upload.set('file', file);
          uploaded.current = (await request<{ data: { id: string } }>('/media', 'POST', upload)).data.id;
        }
        mediaIds.push(uploaded.current);
      }
      const content = JSON.stringify({ body: text, audience, mediaIds });
      const key = previous.current?.content === content ? previous.current.key : crypto.randomUUID();
      previous.current = { content, key };
      const { data } = await request<{ data: { id: string } }>('/posts', 'POST', { body: text, audience, mediaIds }, { 'Idempotency-Key': key });
      window.location.assign('/posts/' + data.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đăng bài.');
    } finally { setBusy(false); }
  }

  const AudienceIcon = AUDIENCES.find(a => a.value === audience)?.icon ?? Users01;

  return <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:py-10">
    <form className="flex flex-col gap-4" aria-busy={busy} onSubmit={submit}>
      <h1 className="text-xl font-semibold text-primary">Tạo bài viết</h1>
      <div className="flex items-center gap-3">
        <Avatar size="md" initials={initials(name)} alt={name} />
        <p className="text-md font-semibold text-primary">{name}</p>
      </div>
      <NativeSelect aria-label="Đối tượng xem" name="audience" value={audience} onChange={e => setAudience(e.target.value)}
        options={AUDIENCES.map(({ label, value }) => ({ label, value }))} />
      <textarea aria-label="Nội dung bài viết" name="body" maxLength={5000} rows={5} value={body} onChange={e => setBody(e.target.value)}
        placeholder={(name.trim().split(/\s+/).pop() ?? '') + ' ơi, bạn đang nghĩ gì thế?'}
        className="w-full resize-none rounded-xl bg-primary p-3 text-md text-primary ring-1 ring-primary outline-focus-ring placeholder:text-placeholder focus-visible:outline-2" />
      <input ref={picker} type="file" hidden disabled={busy} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
        onChange={e => { choose(e.target.files?.[0] ?? null); e.target.value = ''; }} />
      <button type="button" disabled={busy} onClick={() => picker.current?.click()}
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); choose(e.dataTransfer.files[0] ?? null); }}
        className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed border-primary px-4 py-8 text-center outline-focus-ring transition hover:bg-primary_hover focus-visible:outline-2 motion-reduce:transition-none">
        <Image01 aria-hidden="true" className="size-6 text-fg-quaternary" />
        <span className="text-sm font-semibold text-primary">{file ? file.name : 'Thêm ảnh hoặc video'}</span>
        <span className="text-xs text-tertiary">hoặc kéo và thả</span>
      </button>
      {file && <Button type="button" size="sm" color="link-gray" iconLeading={X} onPress={() => choose(null)}>Bỏ tệp đã chọn</Button>}
      {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
      <Button type="submit" size="lg" isDisabled={busy || (!body.trim() && !file)} isLoading={busy} showTextWhileLoading>{busy ? 'Đang đăng…' : 'Đăng'}</Button>
    </form>
    <aside aria-label="Bản xem trước" className="flex flex-col gap-3 lg:pt-12">
      <h2 className="text-md font-semibold text-primary">Bản xem trước</h2>
      <article className="flex flex-col gap-3 rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary">
        <header className="flex items-center gap-3">
          <Avatar size="md" initials={initials(name)} alt="" />
          <div>
            <p className="text-sm font-semibold text-primary">{name}</p>
            <p className="flex items-center gap-1 text-xs text-tertiary">Vừa xong · <AudienceIcon aria-hidden="true" className="size-3.5" /></p>
          </div>
        </header>
        {body.trim() && <p className="whitespace-pre-wrap break-words text-md text-primary">{body}</p>}
        {file && previewUrl && (file.type.startsWith('video/')
          ? <video src={previewUrl} controls className="max-h-96 w-full rounded-lg bg-secondary" />
          : <img src={previewUrl} alt="Ảnh xem trước" className="max-h-96 w-full rounded-lg object-contain" />)}
      </article>
    </aside>
  </div>;
}
