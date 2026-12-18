'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import PostCard, { type Post } from '../posts/card';
import GroupManagement, { type ManagementTab } from './management';
import ReportButton from '../reports/report-button';

import { CommunityHeader, Avatar } from '../../components/community/Community';
import s from './groups.module.css';

function Emblem({ name }: { name: string }) {
  const words = name.trim().split(/\s+/);
  const initials = words.slice(0, 2).map(word => Array.from(word)[0]).join('');
  const tone = Array.from(name).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 5;
  return <span aria-hidden className={s.emblem} data-tone={tone}>{initials}</span>;
}

function Privacy({ visibility }: Pick<Summary, 'visibility'>) {
  const locked = visibility === 'private';
  return <span className={s.privacy}>
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.7">
      <path d={locked ? 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3' : 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2q-9 10 0 20 9-10 0-20'} />
    </svg>
    {locked ? 'Nhóm riêng tư' : 'Nhóm công khai'}
  </span>;
}

type Summary = { id: string; name: string; visibility: 'public' | 'private'; membershipState: 'pending' | 'active' | null };
type Group = Summary & { description: string; permissions: { canJoin: boolean; canLeave: boolean; canPost: boolean;
  canModerate: boolean; canEdit: boolean; canArchive: boolean; canReport: boolean } };
type Member = { user: { id: string; username: string; displayName: string }; role: string };
type Page<T> = { data: T[]; page: { nextCursor: string | null } };
type Data<T> = { data: T };
const groupPath = (id: string) => '/groups/' + encodeURIComponent(id);
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Không thể xử lý yêu cầu.';

export default function Groups({ id }: { id?: string }) {
  const [mine, setMine] = useState(false);
  const [managementTab, setManagementTab] = useState<ManagementTab>();
  const [groups, setGroups] = useState<Page<Summary>>();
  const [group, setGroup] = useState<Group>();
  const [posts, setPosts] = useState<Page<Post>>();
  const [members, setMembers] = useState<Page<Member>>();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const generation = useRef(0);
  const intent = useRef<{ payload: string; key: string } | null>(null);
  const path = id ? groupPath(id) : '/groups';
  const directory = path + '?mine=' + mine;
  const reload = useCallback(async (clear = false) => {
    const current = ++generation.current;
    if (clear) { setGroup(undefined); setGroups(undefined); setPosts(undefined); setMembers(undefined); }
    try {
      if (!id) {
        const list = await request<Page<Summary>>(directory);
        if (current === generation.current) setGroups(list);
      } else {
        const { data } = await request<Data<Group>>(path);
        const [feed, people] = await Promise.all([
          data.visibility === 'public' || data.membershipState === 'active' ? request<Page<Post>>(path + '/posts') : undefined,
          data.membershipState === 'active' ? request<Page<Member>>(path + '/members') : undefined,
        ]);
        if (current !== generation.current) return;
        setGroup(data); setPosts(feed); setMembers(people);
      }
      if (current === generation.current) { setError(''); setLoaded(true); }
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setGroup(undefined); setPosts(undefined); setMembers(undefined); setError(errorText(e));
    }
  }, [id, directory, path]);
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
        const result = await request<Data<{ id: string }>>(url, method, payload, { 'Idempotency-Key': attempt.key });
        intent.current = null;
        if (!id) { window.location.assign(groupPath(result.data.id)); return; }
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

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? '').trim();
    void mutate('/groups', 'POST', { name: value('name'), slug: value('slug'), description: value('description'), visibility: value('visibility') });
  }

  return <div className={s.shell}><CommunityHeader />
    <main className={s.main}>
    {id && <Link className={s.back} href="/groups">← Danh sách nhóm</Link>}
    {error && <p role="alert">{error}</p>}
    {!id ? <>
      <div className={s.hero}>
        <h1>Nhóm và CLB PTIT</h1>
        <p>Tìm bạn cùng sở thích, học tập và hoạt động tại Học viện.</p>
      </div>
      <div className={s.toolbar}>
      <div className={s.tabs}>
        <button type="button" aria-pressed={!mine} onClick={() => setMine(false)}>Khám phá</button>
        <button type="button" aria-pressed={mine} onClick={() => setMine(true)}>Nhóm của tôi</button>
      </div>
      <details className={s.create}><summary>Tạo nhóm</summary>
        <form className="identity-form" onSubmit={create}>
          <label>Tên nhóm<input name="name" required minLength={3} maxLength={100} /></label>
          <label>Mã nhóm<input placeholder="vd: ptit_media" name="slug" required pattern="[a-z0-9_\-]{3,50}" /></label>
          <label>Mô tả nhóm<textarea name="description" maxLength={2000} /></label>
          <label>Quyền riêng tư<select name="visibility"><option value="public">Công khai</option><option value="private">Riêng tư</option></select></label>
          <button disabled={busy}>Lưu nhóm</button>
        </form>
      </details>
      </div>
      {!groups && !error && <p role="status">Đang tải nhóm…</p>}
      {groups?.data.length === 0 && <p>Không có nhóm.</p>}
      <ul className={s.directory}>{groups?.data.map(item => <li key={item.id}>
        <Link href={groupPath(item.id)} aria-label={item.name}>
          <Emblem name={item.name} />
          <span><strong>{item.name}</strong><Privacy visibility={item.visibility} /></span>
          {item.membershipState && <small>{item.membershipState === 'active' ? 'Đã tham gia' : 'Chờ duyệt'}</small>}
          <span aria-hidden className={s.arrow}>›</span>
        </Link>
      </li>)}</ul>
      {groups?.page.nextCursor && <button disabled={busy} onClick={() => void more(directory, groups, setGroups)}>Xem thêm nhóm</button>}
    </> : group ? <>
      <section className={s.intro}>
      <div className={s.title}><Emblem name={group.name} /><div><h1>{group.name}</h1>
        <Privacy visibility={group.visibility} /></div></div>
      {group.description && <p>{group.description}</p>}
      <div className={s.actions}>
      {group.permissions.canJoin && <button className={s.primary} disabled={busy} onClick={() => void mutate(path + '/membership', 'PUT')}>
        {group.visibility === 'private' ? 'Yêu cầu tham gia' : 'Tham gia nhóm'}
      </button>}
      {group.permissions.canLeave && <button disabled={busy} onClick={() => void mutate(path + '/membership', 'DELETE')}>
        {group.membershipState === 'pending' ? 'Hủy yêu cầu' : 'Rời nhóm'}
      </button>}
      {group.permissions.canReport && <ReportButton kind="group" id={group.id} />}
      </div>
      {group.membershipState === 'pending' && <p>Đang chờ quản trị viên duyệt.</p>}
      </section>
      <div className={members ? s.columns : undefined}>
      <div className={s.feed}>
      {group.permissions.canModerate && <GroupManagement group={group} tab={managementTab} onTabChange={setManagementTab} refresh={() => void reload()} />}
      {group.permissions.canPost && <form className="identity-form" onSubmit={event => {
        event.preventDefault();
        if (body.trim()) void mutate('/posts', 'POST', { body: body.trim(), groupId: id, audience: 'group' });
      }}>
        <label>Nội dung bài viết nhóm<textarea placeholder="Chia sẻ với nhóm…" value={body} maxLength={5000} onChange={event => setBody(event.target.value)} /></label>
        <button className={s.primary} disabled={busy || !body.trim()}>Đăng vào nhóm</button>
      </form>}
      {posts ? <section aria-label="Bài viết nhóm">
        <h2>Bài viết</h2>{posts.data.length === 0 && <p>Chưa có bài viết.</p>}
        <ul className="edge-list">{posts.data.map(post => <li key={post.id}><PostCard post={post} /><Link href={'/posts/' + post.id}>Xem bài viết</Link></li>)}</ul>
        {posts.page.nextCursor && <button disabled={busy} onClick={() => void more(path + '/posts', posts, setPosts)}>Xem thêm bài viết</button>}
      </section> : <p>Chỉ thành viên được xem bài viết trong nhóm riêng tư.</p>}
      </div>
      {members && <section aria-label="Thành viên nhóm">
        <h2>Thành viên</h2><ul className={s.members}>{members.data.map(({ user }) => <li key={user.id}>
          <Link href={'/u/' + encodeURIComponent(user.username)}><Avatar person={user} />{user.displayName}</Link>
        </li>)}</ul>
        {members.page.nextCursor && <button disabled={busy} onClick={() => void more(path + '/members', members, setMembers)}>Xem thêm thành viên</button>}
      </section>}
      </div>
    </> : !error && <p role="status">Đang tải nhóm…</p>}
  </main></div>;
}
