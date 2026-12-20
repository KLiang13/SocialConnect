'use client';

import { useCallback, useEffect, useState, type FC, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell01, Bookmark, ChevronRight, Flag01, Home02, LogOut01, MessageChatCircle, Plus,
  SearchLg, Settings01, ShieldTick, User01, Users01, Users03, File05,
} from '@untitledui/icons';
import { Button as AriaButton, Dialog as AriaDialog, DialogTrigger as AriaDialogTrigger, Popover as AriaPopover } from 'react-aria-components';
import { NavList } from '@/components/application/app-navigation/base-components/nav-list';
import type { NavItemType } from '@/components/application/app-navigation/config';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { SocialConnectLogo, SocialConnectMark } from '@/components/foundations/logo/socialconnect-logo';
import { initials } from '@/utils/initials';
import { request } from './identity/api';
import { notifyAuthChange, watchAuthChange } from './identity/auth-sync';
import Messenger from './messages/messenger';
import Notifications from './notifications/page';
import Settings from './settings/page';
import { MobileMenu } from './ui/mobile-menu';
import { HeaderPopup } from './ui/popup';

type Me = { displayName: string; username: string; role: 'user' | 'admin' };
type Entry = { href: string; label: string; icon: FC<{ className?: string }> };

const entries: Entry[] = [
  { href: '/', label: 'Trang chủ', icon: Home02 },
  { href: '/friends', label: 'Kết nối', icon: Users01 },
  { href: '/groups', label: 'Nhóm', icon: Users03 },
  { href: '/pages', label: 'Trang', icon: File05 },
  { href: '/saved', label: 'Bài viết đã lưu', icon: Bookmark },
  { href: '/reports', label: 'Báo cáo của tôi', icon: Flag01 },
];
const adminEntry: Entry = { href: '/admin/reports', label: 'Quản trị báo cáo', icon: ShieldTick };
const bare = ['/login', '/register', '/stories/'];

export default function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [term, setTerm] = useState('');
  const [me, setMe] = useState<Me | null>(null);
  const [resolved, setResolved] = useState(false);
  const [unread, setUnread] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pages, setPages] = useState<{ id: string; name: string }[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number }>();
  const chromeless = bare.some(prefix => pathname === prefix.replace(/\/$/, '') || pathname.startsWith(prefix));

  useEffect(() => watchAuthChange(() => window.location.replace('/')), []);

  const [thread, setThread] = useState<string>();
  const loadMe = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/v1/me', { cache: 'no-store', signal });
      if (response.ok) setMe((await response.json()).data);
      // Chỉ coi là đăng xuất khi server từ chối phiên; lỗi mạng/5xx tạm thời giữ nguyên shell để popup đang mở không bị gỡ.
      else if (response.status === 401 || response.status === 403) setMe(null);
    } catch { /* giữ nguyên phiên hiện tại khi lỗi mạng */ }
    finally { if (!signal?.aborted) setResolved(true); }
  }, []);
  useEffect(() => {
    if (chromeless) return;
    const controller = new AbortController();
    void loadMe(controller.signal);
    return () => controller.abort();
  }, [chromeless, loadMe]);

  const loadUnread = useCallback(async () => {
    try { setUnread((await request<{ data: { count: number } }>('/notifications/unread-count')).data.count); }
    catch { /* The badge is advisory; the notifications page reports real errors. */ }
  }, []);
  // Polling instead of a WebSocket: the server caps each user at 5 live sockets and Feed/Stories already hold theirs.
  useEffect(() => {
    if (!me || chromeless) return;
    void loadUnread();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void loadUnread(); }, 30000);
    return () => clearInterval(timer);
  }, [me, chromeless, pathname, loadUnread]);

  // Danh sách Trang do người dùng quản lý, hiển thị trong menu tài khoản để chuyển nhanh.
  useEffect(() => {
    if (!me || chromeless) return;
    request<{ data: { id: string; name: string }[] }>('/pages?mine=true').then(result => setPages(result.data)).catch(() => setPages([]));
  }, [me, chromeless, pathname]);

  async function logout() {
    setBusy(true); setError('');
    try {
      const csrf = await fetch('/api/v1/auth/csrf', { cache: 'no-store' });
      if (!csrf.ok) throw new Error();
      const { data } = await csrf.json();
      const response = await fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': data.token } });
      if (!response.ok) throw new Error();
      notifyAuthChange();
      window.location.replace('/login');
    } catch { setError('Không thể đăng xuất. Vui lòng thử lại.'); }
    finally { setBusy(false); }
  }

  function search(e: FormEvent) {
    e.preventDefault();
    const q = term.trim();
    if (q.length >= 2) router.push('/search?q=' + encodeURIComponent(q));
  }

  // Guests and auth screens render bare content; every other route gets the full shell.
  if (chromeless || (resolved && !me)) return <div className="min-h-dvh bg-secondary">{children}</div>;

  const all = me?.role === 'admin' ? [...entries, adminEntry] : entries;
  const isCurrent = (href: string) => href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/');
  const activeUrl = all.find(entry => isCurrent(entry.href))?.href;
  const items: NavItemType[] = all.map(entry => ({
    label: entry.label, href: entry.href, icon: entry.icon,
  }));

  const sidebar = <aside className="flex h-full w-full max-w-full flex-col overflow-auto bg-primary pt-5 lg:w-72 lg:border-r lg:border-secondary">
    <nav aria-label="Điều hướng chính"><NavList activeUrl={activeUrl} items={items} /></nav>
  </aside>;

  return <div className="min-h-dvh bg-secondary">
    <header className="fixed inset-x-0 top-0 z-30 flex h-16 items-center justify-between gap-1 border-b border-secondary bg-primary px-2 sm:gap-2 sm:px-5">
      <div className="flex items-center gap-1">
        <MobileMenu>{sidebar}</MobileMenu>
        <Link href="/" aria-label="SocialConnect, về trang chủ" className="rounded-lg outline-focus-ring focus-visible:outline-2 focus-visible:outline-offset-2 max-[380px]:hidden"><SocialConnectMark className="sm:hidden" /><SocialConnectLogo className="max-sm:hidden" /></Link>
      </div>
      <Link href="/search" aria-label="Tìm kiếm" className="flex size-11 shrink-0 items-center justify-center rounded-full text-fg-secondary outline-focus-ring hover:bg-secondary focus-visible:outline-2 sm:hidden">
        <SearchLg aria-hidden="true" className="size-5" />
      </Link>
      <form role="search" onSubmit={search} className="hidden min-w-0 flex-1 sm:block sm:max-w-md">
        <Input aria-label="Tìm kiếm" placeholder="Tìm kiếm" icon={SearchLg} size="sm" value={term} onChange={setTerm} minLength={2} maxLength={80} />
      </form>
      <nav aria-label="Tài khoản và thông báo" className="flex items-center gap-1 sm:gap-2">
        <Button href="/posts/new" size="sm" iconLeading={Plus} aria-label="Tạo bài viết"><span className="max-sm:hidden">Tạo mới</span></Button>
        <HeaderPopup label="Tin nhắn" icon={MessageChatCircle} size="sm:max-w-5xl sm:h-[min(46rem,calc(100dvh-3rem))]" scroll={false}
          onOpenChange={open => { if (!open) setThread(undefined); }}>
          {() => <Messenger embedded id={thread} key={thread ?? 'inbox'} onOpen={setThread} />}
        </HeaderPopup>
        <HeaderPopup label="Thông báo" icon={Bell01} placement="end" size="sm:max-w-md sm:h-[min(36rem,calc(100dvh-6rem))]"
          badge={unread > 0 ? (unread > 99 ? '99+' : unread) : undefined}>
          {close => <Notifications embedded onNavigate={close} onCount={setUnread} />}
        </HeaderPopup>
        <HeaderPopup label="Cài đặt" icon={Settings01} size="sm:max-w-3xl sm:h-[min(40rem,calc(100dvh-3rem))]" scroll={false}
          isOpen={settingsOpen} anchor={anchor} onOpenChange={open => { setSettingsOpen(open); if (!open) void loadMe(); }}>
          {() => <Settings embedded />}
        </HeaderPopup>
        <AriaDialogTrigger>
          <AriaButton aria-label="Tài khoản" className="ml-1 flex size-11 cursor-pointer items-center justify-center rounded-full outline-focus-ring transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2">
            <Avatar size="md" initials={initials(me?.displayName ?? '')} alt={me?.displayName} />
          </AriaButton>
          <AriaPopover placement="bottom end" offset={8} className="w-80 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-2xl bg-primary p-2 shadow-xl ring-1 ring-secondary entering:animate-in entering:fade-in entering:zoom-in-95 exiting:animate-out exiting:fade-out exiting:zoom-out-95">
            <AriaDialog aria-label="Menu tài khoản" className="flex flex-col gap-1 outline-hidden">
              {({ close }) => <>
                {me && <div className="flex flex-col gap-1 rounded-xl bg-secondary p-2 shadow-xs ring-1 ring-secondary">
                  <Link href={'/u/' + me.username} onClick={close} className="flex items-center gap-3 rounded-lg p-2 outline-focus-ring hover:bg-tertiary focus-visible:outline-2">
                    <Avatar size="md" initials={initials(me.displayName)} alt={me.displayName} />
                    <span className="flex min-w-0 flex-col"><strong className="truncate text-md font-semibold text-primary">{me.displayName}</strong>
                      <span className="text-xs text-tertiary">Trang cá nhân</span></span>
                  </Link>
                  {pages.map(item => <Link key={item.id} href={'/pages/' + encodeURIComponent(item.id)} onClick={close} className="flex items-center gap-3 rounded-lg border-t border-secondary p-2 outline-focus-ring hover:bg-tertiary focus-visible:outline-2">
                    <Avatar size="md" initials={initials(item.name)} alt={item.name} />
                    <span className="flex min-w-0 flex-col"><strong className="truncate text-md font-semibold text-primary">{item.name}</strong>
                      <span className="text-xs text-tertiary">Trang</span></span>
                  </Link>)}
                  <Link href="/pages" onClick={close} className="mt-1 flex items-center justify-center gap-2 rounded-lg bg-tertiary px-3 py-2 text-sm font-semibold text-primary outline-focus-ring hover:bg-quaternary focus-visible:outline-2">
                    <Users01 aria-hidden="true" className="size-4" />Xem tất cả Trang
                  </Link>
                </div>}
                <button type="button" className={'flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left text-md font-semibold text-primary outline-focus-ring hover:bg-secondary focus-visible:outline-2'} onClick={event => {
                  const box = event.currentTarget.closest('[role="dialog"]')?.getBoundingClientRect();
                  const rect = document.querySelector('[aria-label="Tài khoản"]')?.getBoundingClientRect();
                  if (rect) setAnchor({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
                  else if (box) setAnchor({ x: box.right, y: box.top });
                  close(); setSettingsOpen(true);
                }}>
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tertiary text-fg-secondary"><Settings01 aria-hidden="true" className="size-5" /></span>
                  <span className="flex-1">Cài đặt và quyền riêng tư</span><ChevronRight aria-hidden="true" className="size-5 text-fg-quaternary" />
                </button>
                <Link href="/reports" onClick={close} className={'flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left text-md font-semibold text-primary outline-focus-ring hover:bg-secondary focus-visible:outline-2'}>
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tertiary text-fg-secondary"><Flag01 aria-hidden="true" className="size-5" /></span>
                  <span className="flex-1">Báo cáo của tôi</span><ChevronRight aria-hidden="true" className="size-5 text-fg-quaternary" />
                </Link>
                <button type="button" disabled={busy} onClick={() => void logout()} className={'flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left text-md font-semibold text-primary outline-focus-ring hover:bg-secondary focus-visible:outline-2 disabled:opacity-60'}>
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tertiary text-fg-secondary"><LogOut01 aria-hidden="true" className="size-5" /></span>
                  <span className="flex-1">{busy ? 'Đang đăng xuất…' : 'Đăng xuất'}</span>
                </button>
              </>}
            </AriaDialog>
          </AriaPopover>
        </AriaDialogTrigger>
      </nav>
    </header>
    <div className="flex pt-16">
      <div className="hidden w-72 shrink-0 lg:block" aria-hidden="true" />
      <div className="hidden lg:fixed lg:top-16 lg:bottom-0 lg:left-0 lg:flex">{sidebar}</div>
      <main className="min-w-0 flex-1">
        {error && <p role="alert" className="m-4 rounded-lg bg-error-secondary px-4 py-3 text-sm text-error-primary">{error}</p>}
        {children}
      </main>
    </div>
  </div>;
}
