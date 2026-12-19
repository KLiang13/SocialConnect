'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, File05, Plus } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Tabs } from '@/components/application/tabs/tabs';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { NativeSelect } from '@/components/base/select/select-native';
import { TextArea } from '@/components/base/textarea/textarea';
import { initials } from '@/utils/initials';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import PostCard, { type Post } from '../posts/card';
import DialogShell from '../ui/dialog-shell';
import { CoverNet } from '../ui/cover';
import CoverPattern from '../ui/cover-pattern';
import ReportButton from '../reports/report-button';

type Item = { id: string; name: string; slug: string };
type Detail = Item & { description: string; following: boolean; followerCount: number;
  permissions: { canFollow: boolean; canPublish: boolean; canManageMembers: boolean; canEdit: boolean; canArchive: boolean; canReport: boolean } };
type Member = { user: { id: string; displayName: string }; role: 'admin' | 'editor';
  permissions: { canRemove: boolean; canChangeRole: boolean } };
type List<T> = { data: T[]; page: { nextCursor: string | null } };
type Data<T> = { data: T };
const url = (id: string) => '/pages/' + encodeURIComponent(id);
const value = (fields: FormData, key: string) => String(fields.get(key) ?? '').trim();

export default function Pages({ id }: { id?: string }) {
  const [mine, setMine] = useState(false);
  const [directory, setDirectory] = useState<List<Item>>();
  const [page, setPage] = useState<Detail>();
  const [posts, setPosts] = useState<List<Post>>();
  const [members, setMembers] = useState<List<Member>>();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState<'posts' | 'manage'>('posts');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const generation = useRef(0);
  const intent = useRef<{ command: string; key: string } | null>(null);
  const path = id ? url(id) : '/pages';
  const listPath = '/pages?mine=' + mine;

  const reload = useCallback(async (clear = false) => {
    const current = ++generation.current;
    if (clear) { setPage(undefined); setMembers(undefined); setPosts(undefined); setDirectory(undefined); }
    try {
      if (!id) {
        const list = await request<List<Item>>(listPath);
        if (current === generation.current) setDirectory(list);
      } else {
        const { data } = await request<Data<Detail>>(path);
        const [feed, people] = await Promise.all([
          request<List<Post>>(path + '/posts'),
          data.permissions.canManageMembers ? request<List<Member>>(path + '/members') : undefined,
        ]);
        if (current !== generation.current) return;
        setPage(data); setPosts(feed); setMembers(people);
      }
      if (current === generation.current) { setLoaded(true); setError(''); }
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setPage(undefined); setPosts(undefined); setMembers(undefined);
      setError(e instanceof Error ? e.message : 'Không thể tải Trang.');
    }
  }, [id, listPath, path]);
  useEffect(() => { void reload(true); return () => { generation.current++; }; }, [reload]);
  useLiveAccess(event => {
    if (event === 'access.changed' || event === 'refresh') void reload(event === 'access.changed');
  }, loaded);

  async function mutate(endpoint: string, method: string, body?: object, onSuccess?: (id?: string) => void) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      let headers: Record<string, string> = {};
      if (method === 'POST') {
        const command = endpoint + JSON.stringify(body);
        const previous = intent.current;
        const attempt = previous?.command === command ? previous : { command, key: crypto.randomUUID() };
        intent.current = attempt;
        headers = { 'Idempotency-Key': attempt.key };
      }
      const response = await request<Data<{ id?: string }> | undefined>(endpoint, method, body, headers);
      intent.current = null;
      onSuccess?.(response?.data?.id);
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật Trang.'); }
    finally { setBusy(false); }
  }

  async function more<T>(endpoint: string, list: List<T>, update: (list: List<T>) => void) {
    if (busy || !list.page.nextCursor) return;
    const current = generation.current;
    setBusy(true);
    try {
      const next = await request<List<T>>(endpoint + (endpoint.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(list.page.nextCursor));
      if (current === generation.current) update({ ...next, data: [...list.data, ...next.data] });
    } catch (e) { if (current === generation.current) setError(e instanceof Error ? e.message : 'Không thể tải thêm.'); }
    finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const common = { name: value(fields, 'name'), description: value(fields, 'description') };
    if (id) void mutate(path, 'PATCH', common);
    else void mutate(path, 'POST', { ...common, slug: value(fields, 'slug') }, created => {
      if (created) window.location.assign(url(created));
    });
  }

  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    try {
      const { data } = await request<Data<{ id: string }>>('/users/lookup?username=' + encodeURIComponent(value(fields, 'username')));
      await mutate(path + '/members', 'POST', { userId: data.id, role: value(fields, 'role') }, () => form.reset());
    } catch (e) { setError(e instanceof Error ? e.message : 'Không tìm thấy người dùng.'); }
  }

  const panel = 'rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary flex flex-col gap-4';
  const manage = Boolean(page?.permissions.canEdit || page?.permissions.canArchive || members);
  const row = 'flex items-center gap-3 rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary';
  const detailsForm = <form className="mt-4 flex flex-col gap-4" onSubmit={save}>
    <Input label="Tên Trang" name="name" defaultValue={page?.name} minLength={3} maxLength={100} isRequired hideRequiredIndicator />
    {!id && <Input label="Mã Trang" name="slug" isRequired hideRequiredIndicator pattern="[a-z0-9_\-]{3,50}" />}
    <TextArea label="Mô tả Trang" name="description" defaultValue={page?.description} maxLength={2000} />
    <Button type="submit" className="self-start" isDisabled={busy}>{id ? 'Lưu thay đổi Trang' : 'Lưu Trang'}</Button>
  </form>;

  return <div className={id ? 'mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 pb-10 lg:pt-4' : 'mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10'}>
    <Button href={id ? '/pages' : '/'} size="sm" color="link-gray" iconLeading={ArrowLeft} className="self-start">{id ? 'Danh sách Trang' : 'SocialConnect'}</Button>
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {!id ? <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-display-sm text-primary">Trang</h1>
        <Button iconLeading={Plus} aria-label="Tạo Trang" onPress={() => { setError(''); setCreating(true); }}>Tạo Trang</Button>
      </div>
      <Tabs selectedKey={mine ? 'mine' : 'all'} onSelectionChange={key => setMine(key === 'mine')}>
        <Tabs.List type="button-brand" size="sm" aria-label="Phạm vi Trang" items={[{ id: 'all', label: 'Khám phá' }, { id: 'mine', label: 'Trang của tôi' }]}>
          {item => <Tabs.Item id={item.id} label={item.label} />}
        </Tabs.List>
      </Tabs>
      {creating && <DialogShell title="Tạo Trang" size="sm:max-w-lg" onClose={() => setCreating(false)}>
        <div className="flex flex-col gap-1 p-5 pt-1">
          {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
          {detailsForm}
        </div>
      </DialogShell>}
      {!directory && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải…" /></div>}
      {directory?.data.length === 0 && <EmptyState size="md" className="py-10">
        <EmptyState.Header><EmptyState.FeaturedIcon icon={File05} color="brand" /></EmptyState.Header>
        <EmptyState.Content><EmptyState.Title>Không có Trang.</EmptyState.Title></EmptyState.Content>
      </EmptyState>}
      <ul className="grid gap-4 sm:grid-cols-2">{directory?.data.map(item => <li key={item.id} className="group relative overflow-hidden rounded-xl bg-primary shadow-xs ring-1 ring-secondary transition hover:-translate-y-0.5 hover:shadow-lg motion-reduce:transition-none">
        <div aria-hidden="true" className="cover-art relative h-24"><CoverPattern id={item.id} /></div>
        <div className="flex items-end gap-3 px-4 pb-4">
          <span aria-hidden="true" className="relative -mt-8 flex size-16 shrink-0 items-center justify-center rounded-full bg-brand-secondary text-lg font-bold text-brand-secondary ring-4 ring-bg-primary">{initials(item.name)}</span>
          <div className="min-w-0 pb-1">
            <Link href={url(item.id)} className="block truncate text-md font-semibold text-primary after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-focus-ring">{item.name}</Link>
            <span className="block truncate text-sm text-tertiary">@{item.slug}</span>
          </div>
        </div></li>)}</ul>
      {directory?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void more(listPath, directory, setDirectory)}>Xem thêm Trang</Button>}
    </> : page ? <>
      <header aria-label="Trang" className="-mx-4 overflow-hidden bg-primary shadow-xs ring-1 ring-secondary sm:mx-0 sm:rounded-xl">
        <div className="relative h-36 cover-art overflow-hidden sm:aspect-[16/5] sm:h-auto"><CoverNet /></div>
        <div className="flex flex-col gap-4 px-4 sm:flex-row sm:items-end sm:gap-6 sm:px-8">
          <span className="relative z-10 -mt-14 flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-secondary text-display-md font-semibold text-brand-secondary ring-4 ring-bg-primary sm:-mt-20 sm:size-40 sm:text-display-lg">
            <span aria-hidden="true">{initials(page.name)}</span>
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:pb-1">
            <div className="min-w-0">
              <h1 className="text-display-xs font-semibold text-balance text-primary sm:text-display-sm">{page.name}</h1>
              <p className="text-md text-tertiary">@{page.slug}</p>
              <p className="mt-1 text-sm text-secondary"><span className="font-semibold text-primary">{page.followerCount}</span> người theo dõi</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {page.permissions.canFollow && <Button color={page.following ? 'secondary' : 'primary'} isDisabled={busy} onPress={() => void mutate(path + '/follow', page.following ? 'DELETE' : 'PUT')}>
                {page.following ? 'Bỏ theo dõi Trang' : 'Theo dõi Trang'}
              </Button>}
              {page.permissions.canReport && <ReportButton kind="page" id={page.id} />}
            </div>
          </div>
        </div>
        <div className="mt-4 border-t border-secondary px-4 sm:px-8">
          <Tabs selectedKey={tab} onSelectionChange={key => setTab(key as 'posts' | 'manage')}>
            <Tabs.List type="underline" size="sm" aria-label="Mục Trang" items={manage ? [{ id: 'posts', label: 'Bài viết' }, { id: 'manage', label: 'Quản lý Trang' }] : [{ id: 'posts', label: 'Bài viết' }]}>
              {item => <Tabs.Item id={item.id} label={item.label} />}
            </Tabs.List>
          </Tabs>
        </div>
      </header>
      {tab === 'manage' && manage ? <div className="flex max-w-2xl flex-col gap-4">
        {page.permissions.canEdit && <section className={panel}><h2 className="text-lg font-semibold text-primary">Chỉnh sửa Trang</h2>{detailsForm}</section>}
        {members && <section className={panel}>
          <h2 className="text-lg font-semibold text-primary">Quản lý thành viên Trang</h2>
          <form className="flex flex-col gap-4" onSubmit={addMember}>
            <Input label="Tên người dùng" name="username" isRequired hideRequiredIndicator pattern="[a-z0-9_]{3,30}" />
            <NativeSelect label="Vai trò" name="role" options={[{ label: 'Biên tập viên', value: 'editor' }, { label: 'Quản trị viên', value: 'admin' }]} />
            <Button type="submit" className="self-start" isDisabled={busy}>Thêm vào Trang</Button>
          </form>
          <ul className="flex flex-col gap-2">{members.data.map(member => {
            const endpoint = path + '/members/' + encodeURIComponent(member.user.id);
            return <li key={member.user.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-secondary p-3"><span className="min-w-0 flex-1 text-md font-medium text-primary">{member.user.displayName}</span>
              {member.permissions.canChangeRole && <NativeSelect label={'Vai trò của ' + member.user.displayName} size="sm" className="w-48" value={member.role} disabled={busy}
                onChange={event => void mutate(endpoint, 'PATCH', { role: event.target.value })}
                options={[{ label: 'Biên tập viên', value: 'editor' }, { label: 'Quản trị viên', value: 'admin' }]} />}
              {member.permissions.canRemove && <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void mutate(endpoint, 'DELETE')}>Gỡ khỏi Trang</Button>}
            </li>;
          })}</ul>
          {members.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void more(path + '/members', members, setMembers)}>Xem thêm thành viên</Button>}
        </section>}
        {page.permissions.canArchive && (confirmArchive
          ? <p className="flex flex-wrap items-center gap-2 text-md text-secondary">Lưu trữ Trang này? <Button size="sm" color="primary-destructive" isDisabled={busy} onPress={() => void mutate(path, 'DELETE', undefined, () => window.location.assign('/pages'))}>Xác nhận lưu trữ Trang</Button>
            <Button size="sm" color="secondary" onPress={() => setConfirmArchive(false)}>Hủy</Button></p>
          : <Button size="sm" color="secondary-destructive" className="self-start" onPress={() => setConfirmArchive(true)}>Lưu trữ Trang</Button>)}
      </div> : <div className="grid items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <section className={panel + ' lg:sticky lg:top-20'}>
          <h2 className="text-lg font-semibold text-primary">Giới thiệu</h2>
          <p className="text-md whitespace-pre-wrap text-secondary">{page.description || 'Trang chưa có mô tả.'}</p>
        </section>
        <div className="flex flex-col gap-4">
          {page.permissions.canPublish && <form className={panel} onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            const body = value(new FormData(form), 'body');
            if (body) void mutate('/posts', 'POST', { pageId: id, audience: 'public', body }, () => form.reset());
          }}>
            <TextArea label="Nội dung bài viết Trang" name="body" maxLength={5000} isRequired hideRequiredIndicator />
            <Button type="submit" className="self-start" isDisabled={busy}>Đăng với tư cách Trang</Button>
          </form>}
          <h2 className="text-lg font-semibold text-primary">Bài viết</h2>
          {posts?.data.length === 0 && <p className="text-sm text-tertiary">Chưa có bài viết.</p>}
          <ul className="flex flex-col gap-4">{posts?.data.map(post => <li key={post.id} className="flex flex-col gap-2"><PostCard post={post} />
            <Link href={'/posts/' + post.id} className="self-end text-sm font-semibold text-brand-secondary hover:text-brand-secondary_hover">Xem bài viết</Link></li>)}</ul>
          {posts?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void more(path + '/posts', posts, setPosts)}>Xem thêm bài viết</Button>}
        </div>
      </div>}
    </> : !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải Trang…" /></div>}
  </div>;
}
