'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Image01 } from '@untitledui/icons';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { SocialConnectLogo } from '@/components/foundations/logo/socialconnect-logo';
import { initials } from '@/utils/initials';
import Feed from './posts/feed';
import StoryTray from './stories/tray';
import IdentityForm from './identity/form';
import Smoke from './ui/smoke';

type Profile = { displayName: string; username: string; role: 'user' | 'admin' };

export default function Home() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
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

  if (!loading && !profile) return <main className="relative isolate flex min-h-dvh flex-col">
    <Smoke />
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-10 px-4 py-12 lg:flex-row lg:justify-between lg:gap-16">
      <div className="flex max-w-md flex-col items-center gap-4 text-center lg:items-start lg:text-left">
        <SocialConnectLogo />
        <h1 className="text-display-sm font-semibold text-primary">Kết nối với bạn bè, nhóm và những điều bạn quan tâm.</h1>
        <p className="text-md text-tertiary">Đăng nhập để xem bảng tin, nhắn tin và chia sẻ khoảnh khắc cùng mọi người.</p>
      </div>
      <div className="flex w-full max-w-md flex-col items-center gap-4">
        <IdentityForm embedded />
        {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
      </div>
    </div>
    <footer className="px-4 py-6 text-center text-sm text-tertiary">
      <Link href="/register" className="font-semibold hover:text-primary">Tạo tài khoản mới</Link>
    </footer>
  </main>;

  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10">
    {loading ? <div role="status" className="py-16"><LoadingIndicator type="line-simple" size="md" label="Đang tải…" /></div> : profile && <>
      <h1 className="sr-only">Trang chủ</h1>
      <Link href="/posts/new" className="flex items-center gap-3 rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary outline-focus-ring transition hover:bg-primary_hover focus-visible:outline-2 focus-visible:outline-offset-2">
        <Avatar size="md" initials={initials(profile.displayName)} alt={profile.displayName} />
        <span className="flex-1 rounded-full bg-secondary px-4 py-2.5 text-md text-quaternary">{profile.displayName.trim().split(/\s+/).pop()} ơi, bạn đang nghĩ gì thế?</span>
        <Image01 aria-hidden="true" className="size-6 text-fg-success-primary" />
      </Link>
      <StoryTray /><Feed />
    </>}
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
  </div>;
}
