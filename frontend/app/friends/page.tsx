'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, request, type Profile } from '../identity/api';

type Peer = Pick<Profile, 'id' | 'username' | 'displayName'>;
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

  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>Kết nối</h1>
    <nav aria-label="Danh sách kết nối" className="edge-controls">
      {(Object.keys(labels) as Tab[]).map(key =>
        <button key={key} type="button" aria-pressed={key === tab} disabled={busy}
          onClick={() => { setLoading(true); setTab(key); if (key === tab) setRevision(v => v + 1); }}>{labels[key]}</button>)}
    </nav>
    {loading && <p role="status">Đang tải…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && items.length === 0 && <p>Danh sách trống.</p>}
    <ul className="edge-list">{items.map(peer => <li key={peer.id}>
      {tab === 'blocks' ? <span>{peer.displayName} · @{peer.username}</span> : <Link href={'/u/' + peer.username}>{peer.displayName}</Link>}
      <div className="edge-controls">
        {tab === 'incoming' && <button type="button" disabled={busy} onClick={() => void act('/friends/' + peer.id, 'PUT')}>Chấp nhận</button>}
        {(tab === 'incoming' || tab === 'outgoing') && <button type="button" disabled={busy} onClick={() => void act('/friends/requests/' + peer.id, 'DELETE')}>{tab === 'incoming' ? 'Từ chối' : 'Hủy lời mời'}</button>}
        {tab === 'suggestions' && <button type="button" disabled={busy} onClick={() => void act('/friends/requests/' + peer.id, 'POST')}>Kết bạn</button>}
        {tab === 'friends' && <button type="button" disabled={busy} onClick={() => void act('/friends/' + peer.id, 'DELETE')}>Hủy kết bạn</button>}
        {tab === 'blocks' && <button type="button" disabled={busy} onClick={() => void act('/blocks/' + peer.id, 'DELETE')}>Bỏ chặn</button>}
      </div>
    </li>)}</ul>
    {cursor && <button type="button" disabled={busy} onClick={() => void more()}>Xem thêm</button>}
  </section></main>;
}
