'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, request } from '../../identity/api';
import { useLiveAccess } from '../../identity/live';
import ReportButton from '../../reports/report-button';
import type { Story, StoryBucket, StoryPage, StoryUser } from '../types';
import { ChevronLeft, ChevronRight, PauseCircle, PlayCircle, XClose } from '@untitledui/icons';
import { Avatar } from '@/components/base/avatar/avatar';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Button } from '@/components/base/buttons/button';

const unavailable = 'Tin đã hết hạn hoặc bạn không còn quyền xem.';
const storyURL = (id: string) => '/stories/' + encodeURIComponent(id);

export default function StoryViewer({ id }: { id: string }) {
  const router = useRouter();
  const path = storyURL(id);
  const [story, setStory] = useState<Story>();
  const [order, setOrder] = useState<string[]>([]);
  const [buckets, setBuckets] = useState<StoryBucket[]>([]);
  const [viewers, setViewers] = useState<StoryPage<StoryUser>>();
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [paused, setPaused] = useState(false);
  const [overlayPaused, setOverlayPaused] = useState(false);
  const [visible, setVisible] = useState(true);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const generation = useRef(0);
  const marked = useRef(false);
  const video = useRef<HTMLVideoElement>(null);

  const reload = useCallback(async (clear = false) => {
    const current = ++generation.current;
    if (clear) { setStory(undefined); setViewers(undefined); setConfirmDelete(false); }
    try {
      const { data } = await request<{ data: Story }>(path);
      if (current !== generation.current) return;
      setStory(data); setError('');
      const tray = await request<StoryPage<StoryBucket>>('/stories/tray').catch(() => undefined);
      if (current === generation.current) {
        setOrder(tray?.data.flatMap(row => row.stories.map(item => item.id)) ?? []);
        setBuckets(tray?.data ?? []);
      }
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setStory(undefined); setOrder([]); setBuckets([]); setViewers(undefined);
      setError(e instanceof ApiError && e.status === 404 ? unavailable :
        e instanceof Error ? e.message : 'Không thể tải tin.');
    }
  }, [path]);
  useEffect(() => { void reload(); return () => { generation.current++; }; }, [reload]);
  useLiveAccess(event => {
    if (event === 'refresh' || event === 'access.changed') void reload(event === 'access.changed');
  });

  useEffect(() => {
    const track = () => setVisible(document.visibilityState === 'visible');
    track();
    document.addEventListener('visibilitychange', track);
    return () => document.removeEventListener('visibilitychange', track);
  }, []);

  const owner = story?.viewCount !== undefined;
  const expiresAt = story?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const expire = setTimeout(() => {
      generation.current++;
      setStory(undefined); setOrder([]); setBuckets([]); setViewers(undefined); setError(unavailable);
    }, Math.max(0, Date.parse(expiresAt) - Date.now()));
    return () => clearTimeout(expire);
  }, [expiresAt]);

  useEffect(() => {
    if (!visible || !story || owner || marked.current || story.viewed) return;
    marked.current = true;
    void request(path + '/view', 'PUT').catch((e: unknown) => {
      marked.current = false;
      if (e instanceof ApiError && e.status === 404) void reload(true);
    });
  }, [story, visible, owner, path, reload]);

  const playing = visible && !paused && !overlayPaused && !viewers && !confirmDelete;
  const hasVideo = story?.media?.mimeType.startsWith('video/') ?? false;
  const storyID = story?.id;
  useEffect(() => {
    if (!storyID || !playing || hasVideo) {
      video.current?.pause();
      return;
    }
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const delta = (now - last) / 5000;
      last = now;
      setProgress(previous => Math.min(1, previous + delta));
    }, 100);
    return () => clearInterval(timer);
  }, [storyID, playing, hasVideo]);
  useEffect(() => {
    if (hasVideo && playing) void video.current?.play().catch(() => undefined);
  }, [hasVideo, playing]);

  const index = order.indexOf(id);
  const previous = index > 0 ? order[index - 1] : undefined;
  const next = index >= 0 ? order[index + 1] : undefined;
  useEffect(() => {
    if (storyID && next && progress >= 1 && playing) router.replace(storyURL(next));
  }, [storyID, next, progress, playing, router]);

  async function loadViewers(cursor?: string) {
    if (!owner || busy) return;
    const current = generation.current;
    setBusy(true); setActionError('');
    try {
      const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
      const result = await request<StoryPage<StoryUser>>(path + '/viewers' + query);
      if (current === generation.current) {
        setViewers(previous => cursor && previous ? { ...result, data: [...previous.data, ...result.data] } : result);
      }
    } catch (e) {
      if (current === generation.current) setActionError(e instanceof Error ? e.message : unavailable);
    } finally { setBusy(false); }
  }

  async function remove() {
    if (!owner || busy || !confirmDelete) return;
    setBusy(true); setActionError('');
    try { await request(path, 'DELETE'); router.replace('/'); }
    catch (e) { setActionError(e instanceof Error ? e.message : unavailable); }
    finally { setBusy(false); setConfirmDelete(false); }
  }

  const current = buckets.find(row => row.stories.some(item => item.id === id));
  const slot = current?.stories.findIndex(item => item.id === id) ?? 0;
  const nav = 'flex size-10 items-center justify-center rounded-full bg-white/15 text-white outline-focus-ring backdrop-blur hover:bg-white/25 focus-visible:outline-2';

  return <main className="dark-mode flex min-h-dvh bg-black text-white" onKeyDown={event => {
    if (!story || event.target instanceof HTMLVideoElement) return;
    if (event.key === 'ArrowLeft' && previous) router.push(storyURL(previous));
    if (event.key === 'ArrowRight' && next) router.push(storyURL(next));
  }}>
    <aside aria-label="Danh sách tin" className="hidden w-80 shrink-0 flex-col gap-4 overflow-y-auto bg-secondary p-4 lg:flex">
      <div className="flex items-center gap-3">
        <Link href="/" aria-label="Đóng tin" className="flex size-10 items-center justify-center rounded-full bg-tertiary text-primary outline-focus-ring hover:bg-quaternary focus-visible:outline-2"><XClose className="size-5" /></Link>
        <h2 className="text-xl font-bold text-primary">Tin</h2>
      </div>
      <ul className="flex flex-col gap-1">{buckets.map(row => {
        const target = row.stories.find(item => !item.viewed) ?? row.stories[0];
        const fresh = row.stories.filter(item => !item.viewed).length;
        const active = row === current;
        return target && <li key={row.owner.id}><Link href={storyURL(target.id)} aria-current={active ? 'true' : undefined}
          className={cx('flex items-center gap-3 rounded-lg p-2 outline-focus-ring focus-visible:outline-2', active ? 'bg-tertiary' : 'hover:bg-tertiary')}>
          <Avatar size="lg" initials={initials(row.owner.displayName)} alt={row.owner.displayName} className={fresh ? 'ring-2 ring-brand ring-offset-2' : ''} />
          <span className="flex min-w-0 flex-col"><strong className="truncate text-sm font-semibold text-primary">{row.owner.displayName}</strong>
            <span className={cx('text-xs', fresh ? 'text-brand-secondary' : 'text-tertiary')}>{fresh ? fresh + ' thẻ mới' : 'Đã xem'}</span></span>
        </Link></li>;
      })}</ul>
    </aside>
    <section className="relative flex flex-1 flex-col items-center justify-center gap-3 p-2 sm:p-4">
      <Link href="/" aria-label="Đóng tin" className={cx(nav, 'absolute top-3 left-3 z-10 lg:hidden')}><XClose className="size-5" /></Link>
      {!story && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải tin…" /></div>}
      {error && <div className="flex flex-col items-center gap-4"><p role="alert" className="text-md text-error-primary">{error}</p><Button href="/" color="secondary">Về trang chủ</Button></div>}
      {story && <>
        <div className="flex w-full items-center justify-center gap-4">
          {previous ? <Link href={storyURL(previous)} aria-label="Tin trước" className={cx(nav, 'hidden sm:flex')}><ChevronLeft className="size-5" /></Link> : <span className="hidden size-10 sm:block" />}
          <article aria-label={'Tin của ' + story.author.displayName} className="relative flex aspect-[9/16] h-[min(calc(100dvh-5rem),56rem)] max-w-full flex-col overflow-hidden rounded-xl bg-gray-900 shadow-2xl"
            onMouseEnter={() => setOverlayPaused(true)} onMouseLeave={() => setOverlayPaused(false)}>
            {story.media && (hasVideo
              ? <video ref={video} className="absolute inset-0 size-full object-contain" src={story.media.url} playsInline muted
                onTimeUpdate={event => {
                  const element = event.currentTarget;
                  if (Number.isFinite(element.duration) && element.duration > 0) setProgress(element.currentTime / element.duration);
                }} onEnded={() => setProgress(1)} />
              : <img className="absolute inset-0 size-full object-contain" src={story.media.url} alt="Ảnh trong tin" />)}
            {!story.media && <div className="absolute inset-0 bg-gradient-to-br from-brand-solid to-gray-900" />}
            <div className="absolute inset-x-0 top-0 flex flex-col gap-3 bg-gradient-to-b from-black/60 to-transparent p-3 pb-8">
              <div role="progressbar" aria-label="Tiến độ xem tin" aria-valuemin={0} aria-valuemax={1} aria-valuenow={progress} className="flex gap-1">
                {(current?.stories ?? [story]).map((item, position) => <span key={item.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
                  <span className="block h-full bg-white" style={{ width: (position < slot ? 100 : position === slot ? progress * 100 : 0) + '%' }} />
                </span>)}
              </div>
              <div className="flex items-center gap-2">
                <Avatar size="md" initials={initials(story.author.displayName)} alt={story.author.displayName} />
                <Link href={'/u/' + encodeURIComponent(story.author.username)} className="min-w-0 truncate text-sm font-semibold hover:underline">{story.author.displayName}</Link>
                <span className="ml-auto flex items-center gap-1">
                  <button type="button" aria-label={paused ? 'Tiếp tục xem' : 'Tạm dừng'} onClick={() => setPaused(!paused)} className="flex size-8 items-center justify-center rounded-full outline-focus-ring hover:bg-white/20 focus-visible:outline-2">
                    {paused ? <PlayCircle className="size-5" /> : <PauseCircle className="size-5" />}</button>
                  <ReportButton kind="story" id={story.id} />
                </span>
              </div>
            </div>
            {story.body && <p className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 pt-16 text-md font-medium break-words whitespace-pre-wrap">{story.body}</p>}
          </article>
          {next ? <Link href={storyURL(next)} aria-label="Tin tiếp theo" className={cx(nav, 'hidden sm:flex')}><ChevronRight className="size-5" /></Link> : <span className="hidden size-10 sm:block" />}
        </div>
        {owner && <div className="flex flex-wrap items-center justify-center gap-2">
          <Button size="sm" color="secondary" isDisabled={busy} onPress={() => viewers ? setViewers(undefined) : void loadViewers()}>
            {viewers ? 'Đóng danh sách người xem' : 'Người xem (' + story.viewCount + ')'}
          </Button>
          <Button size="sm" color="secondary-destructive" isDisabled={busy} onPress={() => setConfirmDelete(true)}>Xóa tin</Button>
        </div>}
        {confirmDelete && <div role="group" aria-label="Xác nhận xóa tin" className="flex flex-wrap items-center gap-3 rounded-xl bg-error-primary p-4 ring-1 ring-error_subtle ring-inset">
          <p className="flex-1 text-md font-medium text-error-primary">Bạn muốn xóa tin này?</p>
          <Button size="sm" color="primary-destructive" isDisabled={busy} onPress={() => void remove()}>Xác nhận xóa</Button>
          <Button size="sm" color="secondary" isDisabled={busy} onPress={() => setConfirmDelete(false)}>Hủy</Button>
        </div>}
        {actionError && <p role="alert" className="text-sm text-error-primary">{actionError}</p>}
        {viewers && <section aria-label="Danh sách người xem" className="flex max-h-48 w-full max-w-sm flex-col gap-2 overflow-y-auto rounded-xl bg-secondary p-3">
          <ul className="flex flex-col gap-1">{viewers.data.map(user => <li key={user.id}>
            <Link href={'/u/' + encodeURIComponent(user.username)} className="text-md font-medium text-primary hover:underline">{user.displayName}</Link>
          </li>)}</ul>
          {viewers.data.length === 0 && <p className="text-sm text-tertiary">Chưa có người xem.</p>}
          {viewers.page.nextCursor && <Button size="sm" color="secondary" isDisabled={busy}
            onPress={() => void loadViewers(viewers.page.nextCursor ?? undefined)}>Xem thêm người xem</Button>}
        </section>}
      </>}
    </section>
  </main>;
}
