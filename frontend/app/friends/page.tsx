'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Users01 } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Tabs } from '@/components/application/tabs/tabs';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { initials } from '@/utils/initials';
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
const tabItems = (Object.keys(labels) as Tab[]).map(key => ({ id: key, label: labels[key] }));

export default function Friends() {
  const [id, setID] = useState('');
  const [tab, setTab] = useState<Tab>('friends');
  const [items, setItems] = useState<Peer[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  // Gợi ý đã gửi lời mời trong phiên này: giữ người đó trên danh sách để còn hủy, chỉ ẩn khi tải lại trang.
  const [sent, setSent] = useState<Set<string>>(new Set());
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
    setLoading(true); setItems([]); setCursor(null); setError(''); setSent(new Set());
    request<Page>(path).then(result => {
      if (active) {
        setItems(result.data.map(item => 'peer' in item ? item.peer : item));
        setCursor(result.page.nextCursor);
      }
    }).catch(e => { if (active) fault(e); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, path, revision]);

  async function act(url: string, method: string, onDone?: () => void) {
    if (busy) return;
    setBusy(true); setError('');
    try { await request(url, method); if (onDone) onDone(); else setRevision(value => value + 1); }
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

  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10">
    <h1 className="text-display-xs font-semibold text-primary">Kết nối</h1>
    <Tabs selectedKey={tab} onSelectionChange={key => { setLoading(true); setTab(key as Tab); if (key === tab) setRevision(v => v + 1); }}>
      <Tabs.List type="button-brand" size="sm" aria-label="Danh sách kết nối" items={tabItems} className="flex-wrap">
        {item => <Tabs.Item id={item.id} label={item.label} isDisabled={busy} />}
      </Tabs.List>
    </Tabs>
    {loading && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải…" /></div>}
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {!loading && !error && items.length === 0 && <EmptyState size="md" className="py-10">
      <EmptyState.Header><EmptyState.FeaturedIcon icon={Users01} color="brand" /></EmptyState.Header>
      <EmptyState.Content><EmptyState.Title>Danh sách trống.</EmptyState.Title></EmptyState.Content>
    </EmptyState>}
    <ul className="flex flex-col gap-3">{items.map(peer => <li key={peer.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary">
      <Avatar size="lg" initials={initials(peer.displayName)} />
      {tab === 'blocks'
        ? <span className="min-w-0 flex-1 text-md font-medium text-primary">{peer.displayName} · @{peer.username}</span>
        : <Link href={'/u/' + peer.username} className="min-w-0 flex-1 truncate text-md font-semibold text-primary hover:underline">{peer.displayName}<span className="block text-sm font-normal text-tertiary">@{peer.username}</span></Link>}
      <div className="flex flex-wrap gap-2">
        {tab === 'incoming' && <Button size="sm" isDisabled={busy} onPress={() => void act('/friends/' + peer.id, 'PUT')}>Chấp nhận</Button>}
        {(tab === 'incoming' || tab === 'outgoing') && <Button size="sm" color="secondary-destructive" isDisabled={busy} onPress={() => void act('/friends/requests/' + peer.id, 'DELETE')}>{tab === 'incoming' ? 'Từ chối' : 'Hủy lời mời'}</Button>}
        {tab === 'suggestions' && (sent.has(peer.id)
          ? <Button size="sm" color="secondary-destructive" isDisabled={busy} onPress={() => void act('/friends/requests/' + peer.id, 'DELETE', () => setSent(old => { const next = new Set(old); next.delete(peer.id); return next; }))}>Hủy lời mời</Button>
          : <Button size="sm" isDisabled={busy} onPress={() => void act('/friends/requests/' + peer.id, 'POST', () => setSent(old => new Set(old).add(peer.id)))}>Kết bạn</Button>)}
        {tab === 'friends' && <Button size="sm" color="secondary-destructive" isDisabled={busy} onPress={() => void act('/friends/' + peer.id, 'DELETE')}>Hủy kết bạn</Button>}
        {tab === 'blocks' && <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void act('/blocks/' + peer.id, 'DELETE')}>Bỏ chặn</Button>}
      </div>
    </li>)}</ul>
    {cursor && <Button color="secondary" isDisabled={busy} onPress={() => void more()}>Xem thêm</Button>}
  </div>;
}
