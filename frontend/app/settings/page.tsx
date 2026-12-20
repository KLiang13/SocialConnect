'use client';

import { useEffect, useState, type FC, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Image01, Lock01, Monitor01, Sun, User01 } from '@untitledui/icons';
import { Avatar } from '@/components/base/avatar/avatar';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
import { ApiError, request, type Profile } from '../identity/api';
import { notifyAuthChange } from '../identity/auth-sync';
import {
  AppearanceSection, PasswordSection, PhotosSection, ProfileSection, SessionsSection, type Session, type Sessions,
} from './sections';

type Key = 'profile' | 'photos' | 'appearance' | 'password' | 'sessions';
const nav: { key: Key; label: string; hint: string; icon: FC<{ className?: string }> }[] = [
  { key: 'profile', label: 'Hồ sơ', hint: 'Tên, giới thiệu, thành phố', icon: User01 },
  { key: 'photos', label: 'Ảnh', hint: 'Ảnh đại diện và ảnh bìa', icon: Image01 },
  { key: 'appearance', label: 'Giao diện', hint: 'Sáng, tối hoặc theo thiết bị', icon: Sun },
  { key: 'password', label: 'Mật khẩu', hint: 'Đổi mật khẩu đăng nhập', icon: Lock01 },
  { key: 'sessions', label: 'Phiên đăng nhập', hint: 'Thiết bị đang đăng nhập', icon: Monitor01 },
];

/** `embedded` renders inside the header popup, whose title replaces the page heading. */
export default function Settings({ embedded = false }: { embedded?: boolean }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [sessions, setSessions] = useState<Sessions | null>(null);
  const [active, setActive] = useState<Key>('profile');
  // Phones show either the list or one section; from sm up both panes are always visible.
  const [detail, setDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    Promise.all([request<{ data: Profile }>('/me'), request<Sessions>('/auth/sessions')])
      .then(([self, list]) => { if (live) { setProfile(self.data); setSessions(list); } })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) window.location.replace('/login');
        else setError(e instanceof Error ? e.message : 'Không thể tải cài đặt.');
      });
    return () => { live = false; };
  }, []);

  async function run(action: () => Promise<void>, success = '') {
    if (busy) return;
    setBusy(true); setError(''); setStatus('');
    try { await action(); setStatus(success); }
    catch (e) {
      if (e instanceof ApiError && e.status === 401 && e.message === 'Cần đăng nhập') window.location.replace('/login');
      else setError(e instanceof Error ? e.message : 'Thao tác thất bại.');
    } finally { setBusy(false); }
  }

  function choose(key: Key) { setActive(key); setDetail(true); setStatus(''); setError(''); }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      const { data } = await request<{ data: Profile }>('/me', 'PATCH', Object.fromEntries(fields));
      setProfile(data);
    }, 'Đã lưu hồ sơ.');
  }

  function attach(purpose: 'avatar' | 'cover', file: File) {
    void run(async () => {
      const form = new FormData();
      form.set('purpose', purpose);
      form.set('file', file);
      const uploaded = await request<{ data: { id: string } }>('/media', 'POST', form);
      const result = await request<{ data: Profile }>('/me', 'PATCH', { [purpose + 'MediaId']: uploaded.data.id });
      setProfile(result.data);
    }, 'Đã cập nhật ảnh.');
  }

  function detach(purpose: 'avatar' | 'cover') {
    void run(async () => {
      const result = await request<{ data: Profile }>('/me', 'PATCH', { [purpose + 'MediaId']: null });
      setProfile(result.data);
    }, 'Đã gỡ ảnh.');
  }

  function password(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      await request('/auth/password', 'POST', Object.fromEntries(fields));
      notifyAuthChange();
      window.location.replace('/login');
    });
  }

  function revoke(session: Session) {
    void run(async () => {
      await request('/auth/sessions/' + session.id, 'DELETE');
      if (session.isCurrent) { notifyAuthChange(); window.location.replace('/login'); }
      else setSessions(await request<Sessions>('/auth/sessions'));
    }, 'Đã thu hồi phiên.');
  }

  function more() {
    void run(async () => {
      const cursor = sessions?.page.nextCursor;
      if (!sessions || !cursor) return;
      const next = await request<Sessions>('/auth/sessions?cursor=' + encodeURIComponent(cursor));
      setSessions({ data: [...sessions.data, ...next.data], page: next.page });
    });
  }

  function logoutAll() {
    void run(async () => { await request('/auth/logout-all', 'POST'); notifyAuthChange(); window.location.replace('/login'); });
  }

  const current = nav.find(item => item.key === active) ?? nav[0];
  const body = !profile ? null : {
    profile: <ProfileSection profile={profile} busy={busy} onSave={save} />,
    photos: <PhotosSection profile={profile} busy={busy} onPick={attach} onRemove={detach} />,
    appearance: <AppearanceSection />,
    password: <PasswordSection busy={busy} onSubmit={password} />,
    sessions: <SessionsSection sessions={sessions} busy={busy} onRevoke={revoke} onMore={more} onLogoutAll={logoutAll} />,
  }[active];

  const layout = <div className={cx('flex min-h-0 w-full flex-1', embedded ? 'h-full' : 'h-[40rem] max-h-[calc(100dvh-10rem)] overflow-hidden rounded-2xl bg-primary ring-1 ring-secondary')}>
    <nav aria-label="Mục cài đặt" className={cx('flex w-full shrink-0 flex-col gap-1 overflow-y-auto bg-secondary p-3 sm:w-64 sm:border-r sm:border-secondary', detail && 'max-sm:hidden')}>
      {profile && <div className="mb-2 flex items-center gap-3 px-2 py-3">
        <Avatar size="lg" src={profile.avatarMediaId ? '/api/v1/media/' + profile.avatarMediaId : null} initials={initials(profile.displayName)} alt="" />
        <span className="flex min-w-0 flex-col"><strong className="truncate text-md font-semibold text-primary">{profile.displayName}</strong><span className="truncate text-sm text-tertiary">@{profile.username}</span></span>
      </div>}
      {nav.map(item => <button key={item.key} type="button" aria-current={item.key === active ? 'page' : undefined} onClick={() => choose(item.key)}
        className={cx('flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left outline-focus-ring transition focus-visible:outline-2 motion-reduce:transition-none',
          item.key === active ? 'sm:bg-brand-primary sm:text-fg-brand-primary' : 'hover:bg-tertiary')}>
        <item.icon aria-hidden="true" className={cx('size-5 shrink-0', item.key === active ? 'text-fg-brand-primary max-sm:text-fg-secondary' : 'text-fg-quaternary')} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cx('text-sm font-semibold', item.key === active ? 'text-brand-secondary max-sm:text-primary' : 'text-primary')}>{item.label}</span>
          <span className="truncate text-xs text-tertiary sm:hidden">{item.hint}</span>
        </span>
        <ChevronRight aria-hidden="true" className="size-5 text-fg-quaternary sm:hidden" />
      </button>)}
    </nav>
    <section aria-labelledby="settings-title" className={cx('relative min-w-0 flex-1 flex-col overflow-y-auto p-5 sm:p-7', detail ? 'flex' : 'max-sm:hidden sm:flex')}>
      <div className="mb-5 flex flex-col gap-1">
        <button type="button" onClick={() => setDetail(false)} className="-ml-2 mb-1 flex min-h-11 w-fit cursor-pointer items-center gap-1 rounded-lg px-2 text-sm font-semibold text-secondary outline-focus-ring hover:bg-secondary focus-visible:outline-2 sm:hidden">
          <ChevronLeft aria-hidden="true" className="size-5" />Cài đặt
        </button>
        <h2 id="settings-title" className="text-xl font-semibold text-primary">{current.label}</h2>
        <p className="text-sm text-tertiary">{current.hint}</p>
      </div>
      <div aria-live="polite">
        {status && <p role="status" className="mb-5 rounded-lg bg-success-primary px-3.5 py-3 text-sm font-medium text-success-primary ring-1 ring-success_subtle ring-inset">{status}</p>}
        {error && <p role="alert" className="mb-5 rounded-lg bg-error-primary px-3.5 py-3 text-sm font-medium text-error-primary ring-1 ring-error_subtle ring-inset">{error}</p>}
      </div>
      {!profile && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải…" /></div>}
      <div className="flex max-w-xl flex-1 flex-col">{body}</div>
    </section>
  </div>;

  return embedded ? layout : <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-8 lg:py-10">
    <h1 className="text-display-xs font-semibold text-primary">Cài đặt tài khoản</h1>
    {layout}
  </div>;
}
