'use client';

import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import styles from './home-navigation.module.css';

const links = [
  ['/', 'Trang chủ'], ['/friends', 'Kết nối'], ['/groups', 'Nhóm'],
  ['/pages', 'Trang'], ['/search', 'Tìm kiếm'], ['/notifications', 'Thông báo'],
  ['/messages', 'Tin nhắn'], ['/settings', 'Cài đặt'],
  ['/posts/new', 'Tạo bài viết'], ['/saved', 'Bài viết đã lưu'],
  ['/reports', 'Báo cáo của tôi'],
];

export default function HomeNavigation({ profile, busy, logout }: {
  profile: { username: string; role: 'user' | 'admin' };
  busy: boolean;
  logout: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return <div className={styles.shell}>
    <nav className={styles.routes} aria-label="Điều hướng chính">
      {links.map(([href, label]) => <Link key={href} href={href} aria-current={href === '/' ? 'page' : undefined}>{label}</Link>)}
      {profile.role === 'admin' && <Link href="/admin/reports">Quản trị báo cáo</Link>}
    </nav>
    <div className={styles.account} onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button type="button" ref={trigger} aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(!open)}>Tài khoản</button>
      <div id={id} className={styles.accountActions} hidden={!open}>
        <Link href={'/u/' + profile.username}>Hồ sơ</Link>
        <button type="button" disabled={busy} onClick={logout}>{busy ? 'Đang đăng xuất…' : 'Đăng xuất'}</button>
      </div>
    </div>
  </div>;
}
