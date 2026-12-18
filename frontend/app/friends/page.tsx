'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, request, type Profile } from '../identity/api';

import { Community, Avatar, Icon } from '../../components/community/Community';
import s from '../../components/community/community.module.css';

type Peer = Pick<Profile, 'id' | 'username' | 'displayName' | 'avatarMediaId'>;
type Tab = 'friends' | 'incoming' | 'outgoing' | 'suggestions' | 'blocks';
type Page = { data: (Peer | { peer: Peer })[]; page: { nextCursor: string | null } };
const labels: Record<Tab, string> = {
  friends: 'Bạn bè', incoming: 'Lời mời đến', outgoing: 'Lời mời đã gửi',
  suggestions: 'Gợi ý', blocks: 'Đã chặn',
};
const paths: Record<Tab, string> = {
  friends: '', incoming: '/friends/requests?direction=incoming',
  outgoing: '/friends/requests?direction=outgoing', suggestions: '/friends/suggestions', blocks: '/blocks',
};

export default function Friends() {
  const [id, setID] = useState('');
  const [tab, setTab] = useState<Tab>('friends');
  const [items, setItems] = useState<Peer[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const path = tab === 'friends' ? '/users/' + id + '/friends' : paths[tab];

  function fault(e: unknown) {
    if (e instanceof ApiError && e.status === 401) window.location.replace('/login');
    else setError(e instanceof Error ? e.message : 'Không thể tải dữ liệu.');
  }

  useEffect(() => {
    let active = true;
    request<{ data: Profile }>('/me').then(r => { if (active) setID(r.data.id); })
      .catch(e => { if (active) { fault(e); setLoading(false); } });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true); setItems([]); setCursor(null); setError('');
    request<Page>(path).then(result => {
      if (active) {
        setItems(result.data.map(item => 'peer' in item ? item.peer : item));
        setCursor(result.page.nextCursor);
      }
    }).catch(e => { if (active) fault(e); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, path, revision]);

  async function act(url: string, method: string) {
    if (busy) return;
    setBusy(true); setError('');
    try { await request(url, method); setRevision(value => value + 1); }
    catch (e) { fault(e); }
    finally { setBusy(false); }
  }

  async function chat(peerId: string) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const {data} = await request<{data:{id:string}}>('/conversations/direct', 'POST', {peerId});
      window.location.assign('/messages/' + data.id);
    } catch (e) { fault(e); setBusy(false); }
  }

  async function more() {
    if (!cursor || busy) return;
    setBusy(true); setError('');
    try {
      const result = await request<Page>(path + (path.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor));
      setItems(old => {
        const ids = new Set(old.map(item => item.id));
        return [...old, ...result.data.map(item => 'peer' in item ? item.peer : item).filter(item => !ids.has(item.id))];
      });
      setCursor(result.page.nextCursor);
    } catch (e) { fault(e); }
    finally { setBusy(false); }
  }

  return <Community>
    <h1>Kết nối</h1>
    <nav aria-label="Danh sách kết nối" className={s.tabs}>
      {(Object.keys(labels) as Tab[]).map(key =>
        <button key={key} type="button" aria-pressed={key === tab} disabled={busy}
          onClick={() => { setLoading(true); setTab(key); if (key === tab) setRevision(v => v + 1); }}>{labels[key]}</button>)}
    </nav>
    {loading && <p role="status">Đang tải…</p>}
    {error && <p role="alert">{error} <button onClick={() => window.location.reload()}>Thử lại</button></p>}
    {!loading && !error && items.length === 0 && <div className={s.empty}><Icon name="people"/><p>Danh sách trống.</p>{tab === 'friends' && <Link href="/search">Tìm bạn trên PTIT Social →</Link>}</div>}
    <ul className={s.list}>{items.map(peer => <li className={s.row} key={peer.id}>
      {tab === 'blocks' ? <span>{peer.displayName} · @{peer.username}</span> : <Link className={s.mini} href={'/u/' + peer.username}><Avatar person={peer}/><span>{peer.displayName}<small>@{peer.username}</small></span></Link>}
      <div className={s.actions}>
        {tab === 'incoming' && <button className={s.primary} type="button" disabled={busy} onClick={() => void act('/friends/' + peer.id, 'PUT')}>Chấp nhận</button>}
        {(tab === 'incoming' || tab === 'outgoing') && <button type="button" disabled={busy} onClick={() => void act('/friends/requests/' + peer.id, 'DELETE')}>{tab === 'incoming' ? 'Từ chối' : 'Hủy lời mời'}</button>}
        {tab === 'suggestions' && <button className={s.primary} type="button" disabled={busy} onClick={() => void act('/friends/requests/' + peer.id, 'POST')}>Kết bạn</button>}
        {tab === 'friends' && <>
          <button type="button" disabled={busy} className={s.message} onClick={() => void chat(peer.id)}><Icon name="chat"/> Nhắn tin</button>
          <button type="button" disabled={busy} onClick={() => {
            if (window.confirm('Hủy kết bạn với ' + peer.displayName + '?')) void act('/friends/' + peer.id, 'DELETE');
          }}>Hủy kết bạn</button>
        </>}
        {tab === 'blocks' && <button type="button" disabled={busy} onClick={() => void act('/blocks/' + peer.id, 'DELETE')}>Bỏ chặn</button>}
      </div>
    </li>)}</ul>
    {cursor && <button type="button" disabled={busy} onClick={() => void more()}>Xem thêm</button>}
  </Community>;
}
