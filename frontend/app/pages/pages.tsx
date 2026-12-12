'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import PostCard, { type Post } from '../posts/card';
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
  const [membersOpen, setMembersOpen] = useState(false);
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

  const detailsForm = <form className="identity-form" onSubmit={save}>
    <label>Tên Trang<input name="name" defaultValue={page?.name} minLength={3} maxLength={100} required /></label>
    {!id && <label>Mã Trang<input name="slug" required pattern="[a-z0-9_\-]{3,50}" /></label>}
    <label>Mô tả Trang<textarea name="description" defaultValue={page?.description} maxLength={2000} /></label>
    <button disabled={busy}>{id ? 'Lưu thay đổi Trang' : 'Lưu Trang'}</button>
  </form>;

  return <main className="starter"><section className="starter-card">
    <Link href={id ? '/pages' : '/'}>{id ? 'Danh sách Trang' : 'SocialConnect'}</Link>
    {error && <p role="alert">{error}</p>}
    {!id ? <>
      <h1>Trang</h1>
      <div className="edge-controls">
        <button aria-pressed={!mine} onClick={() => setMine(false)}>Khám phá</button>
        <button aria-pressed={mine} onClick={() => setMine(true)}>Trang của tôi</button>
      </div>
      <details><summary>Tạo Trang</summary>{detailsForm}</details>
      {directory?.data.length === 0 && <p>Không có Trang.</p>}
      <ul className="edge-list">{directory?.data.map(item => <li key={item.id}><Link href={url(item.id)}>{item.name}</Link></li>)}</ul>
      {directory?.page.nextCursor && <button disabled={busy} onClick={() => void more(listPath, directory, setDirectory)}>Xem thêm Trang</button>}
    </> : page ? <>
      <h1>{page.name}</h1><p>{page.description}</p><p>{page.followerCount} người theo dõi</p>
      {page.permissions.canReport && <ReportButton kind="page" id={page.id} />}
      {page.permissions.canFollow && <button disabled={busy} onClick={() => void mutate(path + '/follow', page.following ? 'DELETE' : 'PUT')}>
        {page.following ? 'Bỏ theo dõi Trang' : 'Theo dõi Trang'}
      </button>}
      {page.permissions.canEdit && <details><summary>Chỉnh sửa Trang</summary>{detailsForm}</details>}
      {page.permissions.canArchive && (confirmArchive
        ? <p>Lưu trữ Trang này? <button disabled={busy} onClick={() => void mutate(path, 'DELETE', undefined, () => window.location.assign('/pages'))}>Xác nhận lưu trữ Trang</button>
          <button onClick={() => setConfirmArchive(false)}>Hủy</button></p>
        : <button onClick={() => setConfirmArchive(true)}>Lưu trữ Trang</button>)}
      {members && <details open={membersOpen} onToggle={event => setMembersOpen(event.currentTarget.open)}>
        <summary>Quản lý thành viên Trang</summary>
        <form className="identity-form" onSubmit={addMember}>
          <label>Tên người dùng<input name="username" required pattern="[a-z0-9_]{3,30}" /></label>
          <label>Vai trò<select name="role"><option value="editor">Biên tập viên</option><option value="admin">Quản trị viên</option></select></label>
          <button disabled={busy}>Thêm vào Trang</button>
        </form>
        <ul className="edge-list">{members.data.map(member => {
          const endpoint = path + '/members/' + encodeURIComponent(member.user.id);
          return <li key={member.user.id}>{member.user.displayName}
            {member.permissions.canChangeRole && <label>Vai trò của {member.user.displayName}<select value={member.role} disabled={busy}
              onChange={event => void mutate(endpoint, 'PATCH', { role: event.target.value })}>
              <option value="editor">Biên tập viên</option><option value="admin">Quản trị viên</option>
            </select></label>}
            {member.permissions.canRemove && <button disabled={busy} onClick={() => void mutate(endpoint, 'DELETE')}>Gỡ khỏi Trang</button>}
          </li>;
        })}</ul>
        {members.page.nextCursor && <button disabled={busy} onClick={() => void more(path + '/members', members, setMembers)}>Xem thêm thành viên</button>}
      </details>}
      {page.permissions.canPublish && <form className="identity-form" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const body = value(new FormData(form), 'body');
        if (body) void mutate('/posts', 'POST', { pageId: id, audience: 'public', body }, () => form.reset());
      }}>
        <label>Nội dung bài viết Trang<textarea name="body" maxLength={5000} required /></label>
        <button disabled={busy}>Đăng với tư cách Trang</button>
      </form>}
      <h2>Bài viết</h2>
      {posts?.data.length === 0 && <p>Chưa có bài viết.</p>}
      <ul className="edge-list">{posts?.data.map(post => <li key={post.id}><PostCard post={post} /><Link href={'/posts/' + post.id}>Xem bài viết</Link></li>)}</ul>
      {posts?.page.nextCursor && <button disabled={busy} onClick={() => void more(path + '/posts', posts, setPosts)}>Xem thêm bài viết</button>}
    </> : !error && <p role="status">Đang tải Trang…</p>}
  </section></main>;
}
