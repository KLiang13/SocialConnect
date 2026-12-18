'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, request } from '../../app/identity/api';
import { useLiveAccess } from '../../app/identity/live';
import s from './community.module.css';

const icons = {
  home: 'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
  compass: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M16 8l-3 5-5 3 3-5z',
  people: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 4q6 3 0 7 M17 15q5 1 5 6',
  bell: 'M5 10a7 7 0 0 1 14 0q0 4 2 7H3q2-3 2-7 M10 21q2 2 4 0',
  chat: 'M21 11a9 9 0 0 1-12 9l-6 1 1-6A9 9 0 1 1 21 11 M8 11h.1 M12 11h.1 M16 11h.1',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
};
export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={icons[name]} /></svg>;
}

export function Avatar({ person }: {person: {displayName: string; avatarMediaId?: string | null}}) {
  const [failed, setFailed] = useState('');
  const id = person.avatarMediaId;
  return <span className={s.avatar} aria-hidden>{id && id !== failed
    ? <img alt="" src={'/api/v1/media/' + id} onError={() => setFailed(id)} />
    : person.displayName.trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toUpperCase()}</span>;
}

type Group = {id: string; name: string; visibility: 'public' | 'private'};
type Suggestion = {id: string; username: string; displayName: string; avatarMediaId: string | null};
type Preview = { id: string; link: string; actor: Suggestion; kind: string; readAt: string | null };

export function RightSidebar({ suggestions = true }: { suggestions?: boolean }) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [peers, setPeers] = useState<Suggestion[]>([]);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState('loading');
  useEffect(() => {
    let active = true;
    setState('loading');
    Promise.all([request<{data:Group[]}>('/groups?limit=4'),
      suggestions ? request<{data:Suggestion[]}>('/friends/suggestions?limit=3') : null])
      .then(([g,p]) => { if (active) { setGroups(g.data); setPeers(p?.data ?? []); setState('ready'); } })
      .catch(e => { if (active) setState(e instanceof ApiError && e.status === 401 ? 'guest' : 'error'); });
    return () => { active = false; };
  }, [retry, suggestions]);
  if (state === 'guest') return null;
  return <aside className={s.rail} aria-label="Gợi ý cộng đồng">
    <section className={s.panel}>
      <div className={s.sectionTitle}><strong>Nhóm</strong><Link href="/groups">Tìm nhóm →</Link></div>
      {state === 'loading' ? <p>Đang tải…</p> : state === 'error' ?
        <button onClick={() => setRetry(n => n+1)}>Thử tải lại</button> :
        groups.length ? groups.map(g => <Link className={s.mini} key={g.id} href={'/groups/'+g.id}>
          <span className={s.tile}><Icon name="book"/></span><span>{g.name}<small>{g.visibility === 'public' ? 'Công khai' : 'Riêng tư'}</small></span>
        </Link>) : <p>Chưa có nhóm để hiển thị.</p>}
    </section>
    {state === 'ready' && suggestions && <section className={s.panel}>
      <div className={s.sectionTitle}><strong>Gợi ý kết bạn</strong><Link href="/friends">Bạn bè →</Link></div>
      {peers.length ? peers.map(p => <Link className={s.mini} key={p.id} href={'/u/'+p.username}>
        <Avatar person={p}/><span>{p.displayName}<small>@{p.username}</small></span>
      </Link>) : <p>Chưa có gợi ý kết bạn.</p>}
    </section>}
  </aside>;
}

export function NotificationMenu() {
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Preview[]>();
  const [error, setError] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  async function refresh() {
    const id = ++generation.current;
    try {
      const [counter, notices] = await Promise.all([request<{data:{count:number}}>('/notifications/unread-count'),
        open ? request<{data:Preview[]}>('/notifications?limit=4') : null]);
      if (generation.current === id) { setCount(counter.data.count); setItems(notices?.data); setError(false); }
    } catch {
      if (generation.current === id) { setItems(undefined); setCount(0); setError(true); }
    }
  }
  useLiveAccess(event => { if (event === 'access.changed') setItems(undefined); void refresh(); });
  useEffect(() => {
    void refresh();
    function outside(e: PointerEvent) { if (!root.current?.contains(e.target as Node)) setOpen(false); }
    document.addEventListener('pointerdown', outside);
    return () => { generation.current++; document.removeEventListener('pointerdown', outside); };
  }, [open]);
  return <div className={s.menu} ref={root} onKeyDown={e => {
    if (e.key === 'Escape') { setOpen(false); button.current?.focus(); }
  }}>
    <button ref={button} aria-expanded={open} aria-label={'Thông báo, '+count+' chưa đọc'} onClick={() => setOpen(!open)}>
      <Icon name="bell"/>{count > 0 && <b>{count}</b>}
    </button>
    {open && <section className={s.pop}>
      <div className={s.sectionTitle}><strong>Thông báo</strong><Link href="/notifications">Xem tất cả →</Link></div>
      {error ? <button onClick={refresh}>Thử tải lại</button> : !items ? <p>Đang tải…</p> :
        items.length ? items.map(n => <Link key={n.id} className={s.mini} href={n.link}>
          <Avatar person={n.actor}/><span>{n.actor.displayName}<small>{noticeLabels[n.kind]}</small></span>
        </Link>) : <p>Chưa có thông báo.</p>}
    </section>}
  </div>;
}

export const noticeLabels: Record<string,string> = {
  friend_request: 'đã gửi lời mời kết bạn', friend_accept: 'đã chấp nhận lời mời kết bạn',
  post_reaction: 'đã bày tỏ cảm xúc về bài viết', post_comment: 'đã bình luận',
  comment_reply: 'đã trả lời bình luận', post_share: 'đã chia sẻ bài viết',
  group_request: 'đã gửi yêu cầu tham gia nhóm', group_approve: 'đã duyệt yêu cầu tham gia nhóm',
};

export function CommunityHeader() {
  const path = usePathname();
  return <header className={s.header}><div>
      <Link href="/" className={s.brand}><svg width="31" height="31" viewBox="0 0 32 32" aria-hidden><path fill="currentColor" d="M3 2h16a11 11 0 0 1 0 22h-5L3 31V2Z"/><path stroke="white" fill="none" strokeWidth="3.5" d="M10 21V9h8a4 4 0 1 1 0 8h-5"/></svg>PTIT <span>Social</span></Link>
      <nav aria-label="Cộng đồng">
        {([['/', 'home','Trang chủ'],['/search','compass','Khám phá'],['/friends','people','Bạn bè'],['/messages','chat','Tin nhắn']] as const)
          .map(([href,icon,title]) => <Link key={href} href={href} aria-label={title} aria-current={path === href || path.startsWith(href + '/') ? 'page' : undefined}>
            <Icon name={icon}/><span>{title}</span></Link>)}
        {path === '/notifications' ? <Link href={path} aria-current="page" aria-label="Thông báo"><Icon name="bell"/></Link> : <NotificationMenu/>}
      </nav>
    </div></header>;
}

export function Community({ children }: {children: ReactNode}) {
  return <div className={s.surface}>
    <CommunityHeader/>
    <div className={s.layout}>
      <main className={s.main}>{children}</main>
      <RightSidebar suggestions/>
    </div>
  </div>;
}
