'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, request } from '../../identity/api';
import { useLiveAccess } from '../../identity/live';
import ReportButton from '../../reports/report-button';
import type { Story, StoryBucket, StoryPage, StoryUser } from '../types';

const unavailable = 'Tin đã hết hạn hoặc bạn không còn quyền xem.';
const storyURL = (id: string) => '/stories/' + encodeURIComponent(id);

export default function StoryViewer({ id }: { id: string }) {
  const router = useRouter();
  const path = storyURL(id);
  const [story, setStory] = useState<Story>();
  const [order, setOrder] = useState<string[]>([]);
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
      if (current === generation.current) setOrder(tray?.data.flatMap(row => row.stories.map(item => item.id)) ?? []);
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setStory(undefined); setOrder([]); setViewers(undefined);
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
      setStory(undefined); setOrder([]); setViewers(undefined); setError(unavailable);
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

  return <main className="story-screen" onKeyDown={event => {
    if (!story || event.target instanceof HTMLVideoElement) return;
    if (event.key === 'ArrowLeft' && previous) router.push(storyURL(previous));
    if (event.key === 'ArrowRight' && next) router.push(storyURL(next));
  }}>
    <section className="starter-card story-viewer">
      <Link href="/">Đóng tin</Link>
      {!story && !error && <p role="status">Đang tải tin…</p>}
      {error && <p role="alert">{error}</p>}
      {story && <>
        <h1>Tin của {story.author.displayName}</h1>
        <ReportButton kind="story" id={story.id} />
        <progress aria-label="Tiến độ xem tin" max={1} value={progress} />
        <div className="story-content" onMouseEnter={() => setOverlayPaused(true)} onMouseLeave={() => setOverlayPaused(false)}>
          {story.media && (hasVideo ? <video ref={video} src={story.media.url} controls playsInline muted
            onTimeUpdate={event => {
              const element = event.currentTarget;
              if (Number.isFinite(element.duration) && element.duration > 0) setProgress(element.currentTime / element.duration);
            }} onEnded={() => setProgress(1)} /> : <img src={story.media.url} alt="Ảnh trong tin" />)}
          {story.body && <p>{story.body}</p>}
        </div>
        <nav className="edge-controls" aria-label="Điều hướng tin">
          {previous && <Link href={storyURL(previous)}>Tin trước</Link>}
          <button type="button" onClick={() => setPaused(!paused)}>{paused ? 'Tiếp tục xem' : 'Tạm dừng'}</button>
          {next && <Link href={storyURL(next)}>Tin tiếp theo</Link>}
        </nav>
        {owner && <div className="edge-controls">
          <button type="button" disabled={busy} onClick={() => viewers ? setViewers(undefined) : void loadViewers()}>
            {viewers ? 'Đóng danh sách người xem' : 'Người xem' + ' (' + story.viewCount + ')'}
          </button>
          <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>Xóa tin</button>
        </div>}
        {confirmDelete && <div role="group" aria-label="Xác nhận xóa tin">
          <p>Bạn muốn xóa tin này?</p>
          <button type="button" disabled={busy} onClick={() => void remove()}>Xác nhận xóa</button>
          <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>Hủy</button>
        </div>}
        {actionError && <p role="alert">{actionError}</p>}
        {viewers && <section aria-label="Danh sách người xem">
          <ul className="edge-list">{viewers.data.map(user => <li key={user.id}>
            <Link href={'/u/' + encodeURIComponent(user.username)}>{user.displayName}</Link>
          </li>)}</ul>
          {viewers.data.length === 0 && <p>Chưa có người xem.</p>}
          {viewers.page.nextCursor && <button type="button" disabled={busy}
            onClick={() => void loadViewers(viewers.page.nextCursor ?? undefined)}>Xem thêm người xem</button>}
        </section>}
      </>}
    </section>
  </main>;
}
