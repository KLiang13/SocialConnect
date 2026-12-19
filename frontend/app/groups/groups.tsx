'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import PostCard, { type Post } from '../posts/card';
import GroupManagement, { type ManagementTab } from './management';
import ReportButton from '../reports/report-button';
import { ArrowLeft, Clock, Globe01, Lock01, Users01 } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Tabs } from '@/components/application/tabs/tabs';
import { Avatar } from '@/components/base/avatar/avatar';
import { Badge, BadgeWithIcon } from '@/components/base/badges/badges';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { NativeSelect } from '@/components/base/select/select-native';
import { TextArea } from '@/components/base/textarea/textarea';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
import { CoverNet } from '../ui/cover';

type Summary = { id: string; name: string; visibility: 'public' | 'private'; membershipState: 'pending' | 'active' | 'banned' | null; myRole?: string | null };
type Group = Summary & { description: string; createdAt?: string; memberCount?: number; permissions: { canJoin: boolean; canLeave: boolean; canPost: boolean;
  canModerate: boolean; canEdit: boolean; canArchive: boolean; canReport: boolean } };
type Member = { user: { id: string; username: string; displayName: string }; role: string };
type GroupTab = 'discussion' | 'about' | 'people' | 'admin';
const roleLabel: Record<string, string> = { admin: 'Quản trị viên', moderator: 'Điều hành viên', member: 'Thành viên' };
type Page<T> = { data: T[]; page: { nextCursor: string | null } };
type Data<T> = { data: T };
const groupPath = (id: string) => '/groups/' + encodeURIComponent(id);
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Không thể xử lý yêu cầu.';

export default function Groups({ id }: { id: string }) {
  const [managementTab, setManagementTab] = useState<ManagementTab>();
  const [tab, setTab] = useState<GroupTab>('discussion');
  const [group, setGroup] = useState<Group>();
  const [posts, setPosts] = useState<Page<Post>>();
  const [members, setMembers] = useState<Page<Member>>();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const generation = useRef(0);
  const intent = useRef<{ payload: string; key: string } | null>(null);
  const path = groupPath(id);
  const reload = useCallback(async (clear = false) => {
    const current = ++generation.current;
    if (clear) { setGroup(undefined); setPosts(undefined); setMembers(undefined); }
    try {
      const { data } = await request<Data<Group>>(path);
      const [feed, people] = await Promise.all([
        data.visibility === 'public' || data.membershipState === 'active' ? request<Page<Post>>(path + '/posts') : undefined,
        data.membershipState === 'active' ? request<Page<Member>>(path + '/members') : undefined,
      ]);
      if (current !== generation.current) return;
      setGroup(data); setPosts(feed); setMembers(people);
      if (current === generation.current) { setError(''); setLoaded(true); }
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setGroup(undefined); setPosts(undefined); setMembers(undefined); setError(errorText(e));
    }
  }, [path]);
  useEffect(() => { void reload(true); return () => { generation.current++; }; }, [reload]);
  useLiveAccess(event => {
    if (event === 'access.changed' || event === 'refresh') void reload(event === 'access.changed');
  }, loaded);

  async function mutate(url: string, method: string, payload?: object) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (payload) {
        const draft = JSON.stringify(payload);
        const attempt = intent.current?.payload === draft ? intent.current : { payload: draft, key: crypto.randomUUID() };
        intent.current = attempt;
        await request<Data<{ id: string }>>(url, method, payload, { 'Idempotency-Key': attempt.key });
        intent.current = null;
        setBody('');
      } else {
        await request(url, method);
      }
      await reload(url.endsWith('/membership'));
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  async function more<T>(url: string, page: Page<T>, update: (value: Page<T>) => void) {
    if (!page.page.nextCursor || busy) return;
    const current = generation.current;
    setBusy(true);
    try {
      const next = await request<Page<T>>(url + (url.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(page.page.nextCursor));
      if (current === generation.current) update({ ...next, data: [...page.data, ...next.data] });
    } catch (e) { if (current === generation.current) setError(errorText(e)); }
    finally { setBusy(false); }
  }

  const panel = 'rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary flex flex-col gap-3';
  const vis = (v: Summary['visibility']) => <BadgeWithIcon type="pill-color" color="gray" size="sm" iconLeading={v === 'public' ? Globe01 : Lock01}>{v === 'public' ? 'Công khai' : 'Riêng tư'}</BadgeWithIcon>;
  const cover = 'cover-art';
  const count = (n?: number) => n === undefined ? '' : ' · ' + n.toLocaleString('vi-VN') + ' thành viên';
  const canSee = group && (group.visibility === 'public' || group.membershipState === 'active');
  const tabItems = group ? [
    { id: 'discussion', label: 'Thảo luận' }, { id: 'about', label: 'Giới thiệu' }, { id: 'people', label: 'Mọi người' },
    ...(group.permissions.canModerate ? [{ id: 'admin', label: 'Quản trị' }] : []),
  ] : [];
  const current: GroupTab = tabItems.some(item => item.id === tab) ? tab : 'discussion';

  return <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-0 pb-10 sm:px-4 lg:pt-4">
    <Button href="/groups" size="sm" color="link-gray" iconLeading={ArrowLeft} className="self-start px-4 sm:px-0">Danh sách nhóm</Button>
    {error && <p role="alert" className="px-4 text-sm text-error-primary sm:px-0">{error}</p>}
    {group ? <>
      <section aria-label="Thông tin nhóm" className="overflow-hidden bg-primary shadow-xs ring-1 ring-secondary sm:rounded-xl">
        <div className={cx('relative h-40 overflow-hidden sm:h-64', cover)} aria-hidden="true"><CoverNet /></div>
        <div className="flex flex-col gap-4 px-4 pt-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <h1 className="truncate text-display-xs font-semibold text-primary sm:text-display-sm">{group.name}</h1>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-tertiary">
                {group.visibility === 'public' ? <Globe01 aria-hidden="true" className="size-4" /> : <Lock01 aria-hidden="true" className="size-4" />}
                {'Nhóm ' + (group.visibility === 'public' ? 'công khai' : 'riêng tư') + count(group.memberCount)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {group.permissions.canJoin && <Button isDisabled={busy} onPress={() => void mutate(path + '/membership', 'PUT')}>
                {group.visibility === 'private' ? 'Yêu cầu tham gia' : 'Tham gia nhóm'}
              </Button>}
              {group.permissions.canLeave && <Button color="secondary-destructive" isDisabled={busy} onPress={() => void mutate(path + '/membership', 'DELETE')}>
                {group.membershipState === 'pending' ? 'Hủy yêu cầu' : 'Rời nhóm'}
              </Button>}
              {group.permissions.canReport && <ReportButton kind="group" id={group.id} />}
            </div>
          </div>
          {members && members.data.length > 0 && <ul className="flex -space-x-2" aria-label="Thành viên nổi bật">{members.data.slice(0, 12).map(({ user }) => <li key={user.id} title={user.displayName}>
            <Avatar size="sm" initials={initials(user.displayName)} alt={user.displayName} border /></li>)}</ul>}
          {group.membershipState === 'pending' && <p className="text-sm text-tertiary">Đang chờ quản trị viên duyệt.</p>}
          <Tabs selectedKey={current} onSelectionChange={key => setTab(key as GroupTab)}>
            <Tabs.List type="underline" size="sm" aria-label="Mục của nhóm" items={tabItems}>
              {item => <Tabs.Item id={item.id} label={item.label} />}
            </Tabs.List>
          </Tabs>
        </div>
      </section>

      <div className={cx('grid items-start gap-4 px-4 sm:px-0', current === 'discussion' && 'lg:grid-cols-[minmax(0,1fr)_22rem]')}>
        {current === 'discussion' && <>
          <div className="flex flex-col gap-4">
            {group.permissions.canPost && <form className={panel} onSubmit={event => {
              event.preventDefault();
              if (body.trim()) void mutate('/posts', 'POST', { body: body.trim(), groupId: id, audience: 'group' });
            }}>
              <TextArea label="Nội dung bài viết nhóm" placeholder="Bạn viết gì đi…" value={body} maxLength={5000} onChange={setBody} />
              <Button type="submit" className="self-end" isDisabled={busy || !body.trim()}>Đăng vào nhóm</Button>
            </form>}
            {posts ? <section aria-label="Bài viết nhóm" className="flex flex-col gap-4">
              <h2 className="sr-only">Bài viết</h2>
              {posts.data.length === 0 && <p className="text-sm text-tertiary">Chưa có bài viết.</p>}
              <ul className="flex flex-col gap-4">{posts.data.map(post => <li key={post.id}><PostCard post={post} open /></li>)}</ul>
              {posts.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void more(path + '/posts', posts, setPosts)}>Xem thêm bài viết</Button>}
            </section> : <p className={panel + ' text-sm text-tertiary'}>Chỉ thành viên được xem bài viết trong nhóm riêng tư.</p>}
          </div>
          <aside aria-label="Giới thiệu nhóm" className={panel + ' lg:sticky lg:top-20'}><AboutBlock group={group} count={count} /></aside>
        </>}
        {current === 'about' && <section className={panel + ' max-w-2xl'} aria-label="Giới thiệu"><h2 className="text-lg font-semibold text-primary">Giới thiệu</h2><AboutBlock group={group} count={count} /></section>}
        {current === 'people' && (members ? <section aria-label="Thành viên nhóm" className={panel}>
          <h2 className="text-lg font-semibold text-primary">Thành viên{count(group.memberCount)}</h2>
          <ul className="grid gap-3 sm:grid-cols-2">{members.data.map(({ user, role }) => <li key={user.id} className="flex items-center gap-3 rounded-lg bg-secondary p-3">
            <Avatar size="md" initials={initials(user.displayName)} alt={user.displayName} />
            <div className="min-w-0 flex-1"><Link href={'/u/' + encodeURIComponent(user.username)} className="block truncate text-md font-semibold text-primary hover:underline">{user.displayName}</Link>
              <span className="text-sm text-tertiary">{roleLabel[role] ?? role}</span></div>
          </li>)}</ul>
          {members.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void more(path + '/members', members, setMembers)}>Xem thêm thành viên</Button>}
        </section> : <p className={panel + ' text-sm text-tertiary'}>Chỉ thành viên được xem danh sách thành viên.</p>)}
        {current === 'admin' && group.permissions.canModerate && <div className="max-w-3xl"><GroupManagement group={group} tab={managementTab} onTabChange={setManagementTab} refresh={() => void reload()} /></div>}
      </div>
    </> : !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải nhóm…" /></div>}
  </div>;
}

function AboutBlock({ group, count }: { group: Group; count: (n?: number) => string }) {
  const rows = group.visibility === 'public'
    ? [{ icon: Globe01, title: 'Công khai', text: 'Bất kỳ ai cũng có thể thấy mọi người trong nhóm và những gì họ đăng.' }]
    : [{ icon: Lock01, title: 'Riêng tư', text: 'Chỉ thành viên mới thấy bài viết và danh sách thành viên.' }];
  return <>
    {group.description ? <p className="text-md whitespace-pre-wrap text-secondary">{group.description}</p> : <p className="text-sm text-tertiary">Nhóm chưa có mô tả.</p>}
    <ul className="flex flex-col gap-3">{rows.map(({ icon: Icon, title, text }) => <li key={title} className="flex gap-3">
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-fg-quaternary" />
      <div><p className="text-sm font-semibold text-primary">{title}</p><p className="text-sm text-tertiary">{text}</p></div></li>)}
      {group.memberCount !== undefined && <li className="flex gap-3"><Users01 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-fg-quaternary" />
        <p className="text-sm text-secondary">{count(group.memberCount).replace(' · ', '')}</p></li>}
      {group.createdAt && <li className="flex gap-3"><Clock aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-fg-quaternary" />
        <p className="text-sm text-secondary">Tạo ngày {new Date(group.createdAt).toLocaleDateString('vi-VN')}</p></li>}
    </ul>
  </>;
}
