'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { SocialConnectMark } from '@/components/foundations/logo/socialconnect-logo';
import Smoke from '../ui/smoke';
import { notifyAuthChange } from './auth-sync';

export default function IdentityForm({ signup = false, embedded = false }: { signup?: boolean; embedded?: boolean }) {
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
        notifyAuthChange();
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
  const card = (
      <section className="w-full max-w-md rounded-2xl bg-primary/90 p-6 shadow-xl ring-1 ring-secondary backdrop-blur-md sm:p-8">
        <SocialConnectMark className="mx-auto size-12" />
        <h1 className="mt-6 text-center text-display-xs font-semibold text-primary">{title}</h1>
        <p className="mt-2 text-center text-md text-tertiary">
          {signup ? 'Chỉ mất một phút. Dùng email và mật khẩu từ 12 ký tự.' : 'Chào mừng trở lại. Nhập thông tin để tiếp tục.'}
        </p>
        <form method="post" className="mt-8 flex flex-col gap-5" onSubmit={submit} aria-busy={busy}>
          {signup && <>
            <Input label="Tên hiển thị" name="displayName" autoComplete="name" maxLength={80} isRequired hideRequiredIndicator />
            <Input label="Tên người dùng" name="username" autoComplete="username" pattern="[a-z0-9_]{3,30}" isRequired hideRequiredIndicator />
          </>}
          <Input label="Email" name="email" type="email" autoComplete="email" maxLength={254} isRequired hideRequiredIndicator />
          <Input label="Mật khẩu" name="password" type="password" minLength={signup ? 12 : 1} maxLength={256}
            autoComplete={signup ? 'new-password' : 'current-password'} isRequired hideRequiredIndicator />
          {error && <p role="alert" className="rounded-lg bg-error-primary px-3.5 py-3 text-sm font-medium text-error-primary ring-1 ring-error_subtle ring-inset">{error}</p>}
          <Button type="submit" size="lg" isDisabled={busy} isLoading={busy} showTextWhileLoading>{busy ? 'Đang xử lý…' : title}</Button>
        </form>
        <p className="mt-6 text-center text-sm text-tertiary">
          <Link href={signup ? '/login' : '/register'} className="font-semibold text-brand-secondary hover:text-brand-secondary_hover">
            {signup ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}
          </Link>
        </p>
      </section>
  );
  // embedded: nằm trong bố cục của trang chủ, không tự dựng <main> và nền khói
  if (embedded) return card;
  return (
    <main className="relative isolate flex min-h-dvh items-center justify-center px-4 py-12">
      <Smoke />
      {card}
    </main>
  );
}
