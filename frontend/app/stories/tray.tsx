'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ChevronRight, Plus, XClose } from '@untitledui/icons';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { TextArea } from '@/components/base/textarea/textarea';
import { NativeSelect } from '@/components/base/select/select-native';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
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

  const list = useRef<HTMLUListElement>(null);
  const toggle = () => {
    if (open) { setBody(''); setFile(null); setAudience('friends'); intent.current = null; }
    setError(''); setOpen(!open);
  };

  return <section aria-label="Tin" className="flex flex-col gap-3 rounded-xl bg-primary p-3 shadow-xs ring-1 ring-secondary">
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {!page && !error && <p role="status" className="text-sm text-tertiary">Đang tải tin…</p>}
    {page?.data.length === 0 ? <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" color="secondary" iconLeading={open ? XClose : Plus} aria-expanded={open} isDisabled={busy} onPress={toggle}>
        {open ? 'Đóng' : 'Tạo tin'}
      </Button>
      <p className="text-sm text-tertiary">Chưa có tin đang hoạt động.</p>
    </div> : <div className="relative">
      <ul ref={list} className="flex snap-x gap-2 overflow-x-auto scroll-smooth pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <li className="shrink-0 snap-start">
          <button type="button" aria-expanded={open} disabled={busy} onClick={toggle}
            className="flex h-52 w-28 flex-col overflow-hidden rounded-xl bg-secondary text-center ring-1 ring-secondary outline-focus-ring transition hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60">
            <span className="flex flex-1 items-center justify-center bg-gradient-to-br from-brand-secondary to-brand-primary">
              <span className="flex size-10 items-center justify-center rounded-full bg-brand-solid text-white ring-4 ring-bg-secondary">{open ? <XClose className="size-5" /> : <Plus className="size-5" />}</span>
            </span>
            <span className="px-2 py-3 text-sm font-semibold text-primary">{open ? 'Đóng' : 'Tạo tin'}</span>
          </button>
        </li>
        {page?.data.map(bucket => {
          const story = bucket.stories.find(item => !item.viewed) ?? bucket.stories[0];
          if (!story) return null;
          const media = bucket.stories.find(item => item.media)?.media;
          return <li key={bucket.owner.id} className="shrink-0 snap-start">
            <Link href={'/stories/' + encodeURIComponent(story.id)} className="group relative flex h-52 w-28 flex-col justify-between overflow-hidden rounded-xl bg-gradient-to-br from-brand-solid to-gray-900 p-2 text-white ring-1 ring-secondary outline-focus-ring focus-visible:outline-2 focus-visible:outline-offset-2">
              {media && (media.mimeType.startsWith('video/')
                ? <video className="absolute inset-0 size-full object-cover transition group-hover:scale-105" src={media.url} muted playsInline preload="metadata" />
                : <img className="absolute inset-0 size-full object-cover transition group-hover:scale-105" src={media.url} alt="" />)}
              {!media && story.body && <span className="absolute inset-0 line-clamp-6 p-3 pt-14 text-sm font-medium break-words">{story.body}</span>}
              <span className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/70" />
              <Avatar size="md" initials={initials(bucket.owner.displayName)} alt={bucket.owner.displayName}
                className={cx('relative', bucket.allViewed ? 'ring-2 ring-white/60' : 'ring-4 ring-brand')} />
              <strong className="relative line-clamp-2 text-sm font-semibold">{bucket.owner.displayName}</strong>
            </Link>
          </li>;
        })}
      </ul>
      {page && page.data.length > 3 && <button type="button" aria-label="Xem tin tiếp theo" onClick={() => list.current?.scrollBy({ left: 240 })}
        className="absolute top-1/2 right-1 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-primary shadow-lg ring-1 ring-secondary outline-focus-ring hover:bg-secondary focus-visible:outline-2 md:flex">
        <ChevronRight className="size-5" /></button>}
    </div>}
    {open && <form onSubmit={create} className="flex flex-col gap-4 rounded-lg bg-secondary p-4">
      <TextArea label="Nội dung tin" value={body} maxLength={500} isDisabled={busy} onChange={setBody} />
      <label className="flex flex-col gap-1.5 text-sm font-medium text-secondary">Ảnh hoặc video cho tin
        <input type="file" disabled={busy} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
          onChange={e => setFile(e.target.files?.[0] ?? null)}
          className="rounded-lg bg-primary text-sm text-tertiary ring-1 ring-primary file:mr-3 file:cursor-pointer file:border-0 file:bg-secondary file:px-3.5 file:py-2.5 file:text-sm file:font-semibold file:text-secondary" />
      </label>
      <NativeSelect label="Đối tượng xem tin" value={audience} disabled={busy} onChange={e => setAudience(e.target.value as Audience)}
        options={[{ label: 'Bạn bè', value: 'friends' }, { label: 'Công khai', value: 'public' }, { label: 'Chỉ mình tôi', value: 'only_me' }]} />
      <Button type="submit" isDisabled={busy || (!body.trim() && !file)} isLoading={busy} showTextWhileLoading>{busy ? 'Đang đăng…' : 'Đăng tin'}</Button>
    </form>}
    {page?.page.nextCursor && <Button size="sm" color="secondary" onPress={() => void reload(false, page.page.nextCursor ?? undefined)}>Xem thêm tin</Button>}
  </section>;
}
