'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Compass03, Globe01, Home02, Lock01, Plus, SearchLg, Users03 } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Avatar } from '@/components/base/avatar/avatar';
import { Badge, BadgeWithIcon } from '@/components/base/badges/badges';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { NativeSelect } from '@/components/base/select/select-native';
import { TextArea } from '@/components/base/textarea/textarea';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import PostCard, { type Post } from '../posts/card';

type Summary = { id: string; name: string; visibility: 'public' | 'private'; membershipState: 'pending' | 'active' | 'banned' | null; myRole?: string | null };
type Page<T> = { data: T[]; page: { nextCursor: string | null } };
type View = 'feed' | 'discover' | 'mine' | 'create';

const roleLabel: Record<string, string> = { admin: 'Quản trị viên', moderator: 'Điều hành viên', member: 'Thành viên' };
const groupPath = (id: string) => '/groups/' + encodeURIComponent(id);
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Không thể xử lý yêu cầu.';
// /feed không có bộ lọc nhóm nên lọc phía client; gom tối đa vài trang để lần tải đầu không bị trống.
const FEED_TARGET = 10;
const FEED_MAX_PAGES = 5;

const navItems: { id: Exclude<View, 'create'>; label: string; icon: typeof Home02 }[] = [
  { id: 'feed', label: 'Bảng tin', icon: Home02 },
  { id: 'discover', label: 'Khám phá', icon: Compass03 },
  { id: 'mine', label: 'Nhóm của bạn', icon: Users03 },
];

export default function GroupsHome() {
  const [view, setView] = useState<View>('feed');
  const [query, setQuery] = useState('');
  const [joined, setJoined] = useState<Page<Summary>>();
  const [directory, setDirectory] = useState<Page<Summary>>();
  const [feed, setFeed] = useState<Page<Post>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const intent = useRef<{ payload: string; key: string } | null>(null);

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
    setError(errorText(e));
  }, []);

  useEffect(() => {
    request<Page<Summary>>('/groups?mine=true').then(setJoined).catch(fail);
  }, [fail, revision]);

  useEffect(() => {
    const current = ++generation.current;
    setError('');
    if (view === 'create') return;
    if (view === 'feed') {
      loadFeed().then(page => { if (current === generation.current) setFeed(page); }).catch(e => { if (current === generation.current) fail(e); });
    } else {
      setDirectory(undefined);
      request<Page<Summary>>('/groups?mine=' + (view === 'mine')).then(page => { if (current === generation.current) setDirectory(page); })
        .catch(e => { if (current === generation.current) fail(e); });
    }
    return () => { generation.current++; };
  }, [view, revision, fail]);

  useLiveAccess(event => { if (event === 'access.changed' || event === 'refresh') setRevision(old => old + 1); });

  async function loadFeed(start?: Page<Post>): Promise<Page<Post>> {
    const posts = start ? [...start.data] : [];
    let cursor = start ? start.page.nextCursor : '';
    let added = 0;
    for (let i = 0; i < FEED_MAX_PAGES && cursor !== null && added < FEED_TARGET; i++) {
      const page = await request<Page<Post>>('/feed?mode=latest' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      const fromGroups = page.data.filter(post => post.group);
      posts.push(...fromGroups); added += fromGroups.length;
      cursor = page.page.nextCursor;
    }
    return { data: posts, page: { nextCursor: cursor } };
  }

  async function moreFeed() {
    if (!feed?.page.nextCursor || busy) return;
    setBusy(true); setError('');
    try { setFeed(await loadFeed(feed)); } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function moreDirectory() {
    if (!directory?.page.nextCursor || busy) return;
    setBusy(true);
    try {
      const next = await request<Page<Summary>>('/groups?mine=' + (view === 'mine') + '&cursor=' + encodeURIComponent(directory.page.nextCursor));
      setDirectory({ ...next, data: [...directory.data, ...next.data] });
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? '').trim();
    const payload = { name: value('name'), slug: value('slug'), description: value('description'), visibility: value('visibility') };
    setBusy(true); setError('');
    try {
      // Giữ Idempotency-Key cho cùng một nội dung để bấm lại/thử lại không tạo nhóm trùng.
      const draft = JSON.stringify(payload);
      const attempt = intent.current?.payload === draft ? intent.current : { payload: draft, key: crypto.randomUUID() };
      intent.current = attempt;
      const result = await request<{ data: { id: string } }>('/groups', 'POST', payload, { 'Idempotency-Key': attempt.key });
      intent.current = null;
      window.location.assign(groupPath(result.data.id));
    } catch (e) { fail(e); setBusy(false); }
  }

  const needle = query.trim().toLocaleLowerCase('vi-VN');
  const match = (item: Summary) => !needle || item.name.toLocaleLowerCase('vi-VN').includes(needle);
  const joinedShown = useMemo(() => (joined?.data ?? []).filter(match), [joined, needle]); // eslint-disable-line react-hooks/exhaustive-deps
  const directoryShown = (directory?.data ?? []).filter(match);
  const panel = 'rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary flex flex-col gap-3';

  const sidebar = <aside aria-label="Nhóm" className="flex flex-col gap-4 bg-primary px-4 py-4 lg:fixed lg:top-16 lg:bottom-0 lg:left-72 lg:w-80 lg:overflow-y-auto lg:border-r lg:border-secondary">
    <h1 className="text-display-xs font-semibold text-primary">Nhóm</h1>
    <Input aria-label="Tìm kiếm nhóm" placeholder="Tìm kiếm nhóm" icon={SearchLg} value={query} onChange={setQuery} />
    <nav aria-label="Mục nhóm" className="grid grid-cols-3 gap-1 lg:grid-cols-1">
      {navItems.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => setView(id)}
        className={cx('flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg px-1 py-2 text-center text-sm font-semibold outline-focus-ring transition focus-visible:outline-2 lg:flex-row lg:gap-3 lg:px-3 lg:py-2.5 lg:text-left lg:text-md',
          view === id ? 'bg-brand-primary text-brand-secondary' : 'text-secondary hover:bg-primary_hover')}>
        <span className={cx('flex size-9 items-center justify-center rounded-full', view === id ? 'bg-brand-solid text-white' : 'bg-secondary text-fg-quaternary')}><Icon aria-hidden="true" className="size-5" /></span>
        {label}
      </button>)}
    </nav>
    <Button iconLeading={Plus} color={view === 'create' ? 'primary' : 'secondary'} onPress={() => setView('create')}>Tạo nhóm mới</Button>
    <section aria-label="Nhóm bạn đã tham gia" className="hidden flex-col gap-1 border-t border-secondary pt-4 lg:flex">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-md font-semibold text-primary">Nhóm bạn đã tham gia</h2>
        <Button size="sm" color="link-color" onPress={() => setView('mine')}>Xem tất cả</Button>
      </div>
      {!joined && !error && <div role="status" className="py-4"><LoadingIndicator size="sm" label="Đang tải…" /></div>}
      {joined && joinedShown.length === 0 && <p className="py-2 text-sm text-tertiary">{needle ? 'Không có nhóm khớp.' : 'Bạn chưa tham gia nhóm nào.'}</p>}
      <ul>{joinedShown.map(item => <li key={item.id}>
        <Link href={groupPath(item.id)} className="flex items-center gap-3 rounded-lg p-2 outline-focus-ring hover:bg-primary_hover focus-visible:outline-2">
          <Avatar size="md" initials={initials(item.name)} alt="" />
          <span className="min-w-0"><span className="block truncate text-sm font-semibold text-primary">{item.name}</span>
            <span className="block truncate text-xs text-tertiary">{item.membershipState === 'pending' ? 'Chờ duyệt' : roleLabel[item.myRole ?? 'member']}</span></span>
        </Link></li>)}</ul>
    </section>
  </aside>;

  const groupCards = <>
    {!directory && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải nhóm…" /></div>}
    {directory && directoryShown.length === 0 && <EmptyState size="md" className="py-10">
      <EmptyState.Header><EmptyState.FeaturedIcon icon={Globe01} color="brand" /></EmptyState.Header>
      <EmptyState.Content><EmptyState.Title>{needle ? 'Không có nhóm khớp.' : 'Không có nhóm.'}</EmptyState.Title></EmptyState.Content>
    </EmptyState>}
    <ul className="grid gap-4 sm:grid-cols-2">{directoryShown.map(item => <li key={item.id} className="overflow-hidden rounded-xl bg-primary shadow-xs ring-1 ring-secondary">
      <div className="h-20 cover-art" aria-hidden="true" />
      <div className="flex flex-col gap-3 p-4">
        <Link href={groupPath(item.id)} className="truncate text-md font-semibold text-primary hover:underline">{item.name}</Link>
        <div className="flex flex-wrap items-center gap-2">
          <BadgeWithIcon type="pill-color" color="gray" size="sm" iconLeading={item.visibility === 'public' ? Globe01 : Lock01}>{item.visibility === 'public' ? 'Công khai' : 'Riêng tư'}</BadgeWithIcon>
          {item.membershipState === 'active' && <Badge type="pill-color" color="success" size="sm">{roleLabel[item.myRole ?? 'member']}</Badge>}
          {item.membershipState === 'pending' && <Badge type="pill-color" color="warning" size="sm">Chờ duyệt</Badge>}
        </div>
        <Button href={groupPath(item.id)} size="sm" color="secondary">Xem nhóm</Button>
      </div>
    </li>)}</ul>
    {directory?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void moreDirectory()}>Xem thêm nhóm</Button>}
  </>;

  return <div className="lg:pl-80">
    {sidebar}
    <div className="mx-auto flex w-full max-w-170 flex-col gap-4 px-4 py-5 lg:py-6">
      {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
      {view === 'feed' && <section aria-label="Hoạt động mới đây" className="flex flex-col gap-4">
        <h2 className="text-md font-semibold text-secondary">Hoạt động mới đây</h2>
        {!feed && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải bài viết…" /></div>}
        {feed?.data.length === 0 && <EmptyState size="md" className="py-10">
          <EmptyState.Header><EmptyState.FeaturedIcon icon={Users03} color="brand" /></EmptyState.Header>
          <EmptyState.Content><EmptyState.Title>Chưa có hoạt động từ nhóm của bạn.</EmptyState.Title>
            <EmptyState.Description>Tham gia nhóm trong mục Khám phá để thấy bài viết ở đây.</EmptyState.Description></EmptyState.Content>
          <EmptyState.Footer><Button color="secondary" onPress={() => setView('discover')}>Khám phá nhóm</Button></EmptyState.Footer>
        </EmptyState>}
        <ul className="flex flex-col gap-4">{feed?.data.map(post => <li key={post.id}><PostCard post={post} open /></li>)}</ul>
        {feed?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void moreFeed()}>Xem thêm bài viết</Button>}
      </section>}
      {(view === 'discover' || view === 'mine') && <section aria-label={view === 'mine' ? 'Nhóm của bạn' : 'Khám phá'} className="flex flex-col gap-4">
        <h2 className="text-md font-semibold text-secondary">{view === 'mine' ? 'Nhóm của bạn' : 'Khám phá'}</h2>
        {groupCards}
      </section>}
      {view === 'create' && <form className={panel} onSubmit={create} aria-label="Tạo nhóm mới">
        <h2 className="text-lg font-semibold text-primary">Tạo nhóm mới</h2>
        <Input label="Tên nhóm" name="name" isRequired hideRequiredIndicator minLength={3} maxLength={100} />
        <Input label="Mã nhóm" name="slug" isRequired hideRequiredIndicator pattern="[a-z0-9_\-]{3,50}" />
        <TextArea label="Mô tả nhóm" name="description" maxLength={2000} />
        <NativeSelect label="Quyền riêng tư" name="visibility" options={[{ label: 'Công khai', value: 'public' }, { label: 'Riêng tư', value: 'private' }]} />
        <div className="flex justify-end gap-2">
          <Button color="secondary" onPress={() => setView('feed')}>Hủy</Button>
          <Button type="submit" isDisabled={busy}>Lưu nhóm</Button>
        </div>
      </form>}
    </div>
  </div>;
}
