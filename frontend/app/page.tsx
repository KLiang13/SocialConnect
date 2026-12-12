'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Feed from './posts/feed';
import StoryTray from './stories/tray';

type Profile = { displayName: string; username: string; role: 'user' | 'admin' };

export default function Home() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch('/api/v1/me', { cache: 'no-store', signal: controller.signal });
        if (response.ok) setProfile((await response.json()).data);
        else if (response.status !== 401) throw new Error();
      } catch {
        if (!controller.signal.aborted) setError('Không thể tải thông tin tài khoản.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, []);

  async function logout() {
    setBusy(true);
    setError('');
    try {
      const csrf = await fetch('/api/v1/auth/csrf', { cache: 'no-store' });
      if (!csrf.ok) throw new Error();
      const { data } = await csrf.json();
      const response = await fetch('/api/v1/auth/logout', {
        method: 'POST',
        headers: { 'X-CSRF-Token': data.token },
      });
      if (!response.ok) throw new Error();
      setProfile(null);
    } catch {
      setError('Không thể đăng xuất. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="starter"><section className="starter-card">
    <p className="brand">SocialConnect</p>
    {loading ? <p role="status">Đang tải…</p> : profile
      ? <><h1>Xin chào, {profile.displayName}</h1><p>@{profile.username}</p>
        <p><Link href={"/u/" + profile.username}>Hồ sơ</Link> · <Link href="/settings">Cài đặt</Link> · <Link href="/friends">Kết nối</Link> · <Link href="/groups">Nhóm</Link> · <Link href="/pages">Trang</Link></p>
        <p><Link href="/posts/new">Tạo bài viết</Link> · <Link href="/saved">Bài viết đã lưu</Link> · <Link href="/search">Tìm kiếm</Link> · <Link href="/notifications">Thông báo</Link> · <Link href="/messages">Tin nhắn</Link></p>
        <p><Link href="/reports">Báo cáo của tôi</Link>{profile.role === 'admin' && <> · <Link href="/admin/reports">Quản trị báo cáo</Link></>}</p>
        <button type="button" disabled={busy} onClick={logout}>Đăng xuất</button><StoryTray /><Feed /></>
      : <><h1>Chào mừng bạn</h1><p><Link href="/login">Đăng nhập</Link> · <Link href="/register">Tạo tài khoản</Link></p></>}
    {error && <p role="alert">{error}</p>}
  </section></main>;
}
