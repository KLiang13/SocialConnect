'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, request, type Profile } from '../identity/api';
import { ThemeControl } from './theme-control';

type Session = { id: string; deviceLabel: string; createdAt: string; isCurrent: boolean };
type Sessions = { data: Session[]; page: { nextCursor: string | null } };

export default function Settings() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [sessions, setSessions] = useState<Sessions | null>(null);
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

  function remove(purpose: 'avatar' | 'cover') {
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
      window.location.replace('/login');
    });
  }

  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>Cài đặt tài khoản</h1>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {!profile && !error && <p role="status">Đang tải…</p>}
    {profile && <>
      <ThemeControl />
      <form className="identity-form" onSubmit={save}>
        <h2>Hồ sơ</h2>
        <label>Tên hiển thị<input name="displayName" defaultValue={profile.displayName} maxLength={80} required /></label>
        <label>Giới thiệu<textarea name="bio" defaultValue={profile.bio} maxLength={500} /></label>
        <label>Thành phố<input name="city" defaultValue={profile.city} maxLength={100} /></label>
        <button type="submit" disabled={busy}>Lưu hồ sơ</button>
      </form>
      {(['avatar', 'cover'] as const).map((purpose) => {
        const id = purpose === 'avatar' ? profile.avatarMediaId : profile.coverMediaId;
        const name = purpose === 'avatar' ? 'Ảnh đại diện' : 'Ảnh bìa';
        return <section key={purpose}>
          <h2>{name}</h2>
          {id && <><img className="profile-photo" src={'/api/v1/media/' + id} alt={name} />
            <button type="button" disabled={busy} onClick={() => remove(purpose)}>Gỡ {name.toLowerCase()}</button></>}
          <label className="identity-form">Chọn {name.toLowerCase()}
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => {
              const file = e.target.files?.[0];
              if (file) attach(purpose, file);
              e.target.value = '';
            }} />
          </label>
        </section>;
      })}
      <form className="identity-form" onSubmit={password}>
        <h2>Đổi mật khẩu</h2>
        <label>Mật khẩu hiện tại<input name="oldPassword" type="password" autoComplete="current-password" required /></label>
        <label>Mật khẩu mới<input name="newPassword" type="password" autoComplete="new-password" minLength={12} required /></label>
        <button type="submit" disabled={busy}>Đổi mật khẩu</button>
      </form>
      <section>
        <h2>Phiên đăng nhập</h2>
        <ul>{sessions?.data.map(session => <li key={session.id}>
          {session.isCurrent ? 'Phiên hiện tại' : session.deviceLabel || 'Phiên đăng nhập'} · {new Date(session.createdAt).toLocaleString('vi-VN')}{' '}
          <button type="button" disabled={busy} onClick={() => void run(async () => {
            await request('/auth/sessions/' + session.id, 'DELETE');
            if (session.isCurrent) window.location.replace('/login');
            else setSessions(await request<Sessions>('/auth/sessions'));
          }, 'Đã thu hồi phiên.')}>Thu hồi</button>
        </li>)}</ul>
        {sessions?.page.nextCursor && <button type="button" disabled={busy} onClick={() => void run(async () => {
          const cursor = sessions.page.nextCursor;
          if (!cursor) return;
          const next = await request<Sessions>('/auth/sessions?cursor=' + encodeURIComponent(cursor));
          setSessions({ data: [...sessions.data, ...next.data], page: next.page });
        })}>Hiện thêm phiên</button>}
        <button type="button" disabled={busy} onClick={() => void run(async () => {
          await request('/auth/logout-all', 'POST'); window.location.replace('/login');
        })}>Đăng xuất mọi phiên</button>
      </section>
    </>}
  </section></main>;
}
