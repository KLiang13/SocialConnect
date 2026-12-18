'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';

export default function IdentityForm({ signup = false }: { signup?: boolean }) {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const csrf = await fetch('/api/v1/auth/csrf', { cache: 'no-store' });
      if (!csrf.ok) throw new Error();
      const { data } = await csrf.json();
      const response = await fetch('/api/v1/auth/' + (signup ? 'signup' : 'login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': data.token },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        window.location.assign('/');
        return;
      }
      const payload = await response.json();
      setError(payload.error?.message || 'Không thể xử lý yêu cầu.');
    } catch {
      setError('Không thể kết nối. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  const title = signup ? 'Tạo tài khoản' : 'Đăng nhập';
  return (
    <main className="starter">
      <section className="starter-card">
        <p className="brand">SocialConnect</p>
        <h1>{title}</h1>
        <form method="post" className="identity-form" onSubmit={submit} aria-busy={busy}>
          {signup && <>
            <label>Tên hiển thị<input name="displayName" autoComplete="name" maxLength={80} required /></label>
            <label>Tên người dùng<input name="username" autoComplete="username" autoCapitalize="none" pattern="[a-z0-9_]{3,30}" required /></label>
          </>}
          <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
          <label>Mật khẩu<input id="identity-password" name="password" type={visible ? 'text' : 'password'} minLength={signup ? 12 : 1} maxLength={256}
            autoComplete={signup ? 'new-password' : 'current-password'} required /></label>
          <button type="button" onClick={() => setVisible(!visible)} aria-pressed={visible} aria-controls="identity-password">
            {visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          </button>
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={busy}>{busy ? 'Đang xử lý…' : title}</button>
        </form>
        <p><Link href={signup ? '/login' : '/register'}>{signup ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}</Link></p>
      </section>
    </main>
  );
}
