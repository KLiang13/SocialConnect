'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { request } from '../identity/api';
import PostCard, { type Post } from '../posts/card';

export type ManagementTab = 'pending' | 'active' | 'banned' | 'posts';
type Member = { user: { id: string; displayName: string }; role: string; permissions: {
  canRemove: boolean; canChangeRole: boolean; canApprove: boolean; canBan: boolean; canUnban: boolean;
} };
type ModPost = Post & { groupHidden: boolean };
type Page = { data: (Member | ModPost)[]; page: { nextCursor: string | null } };
type Comment = { id: string; body: string; author: { displayName: string }; groupHidden: boolean; replyCount: number };
const tabs: { id: ManagementTab; label: string }[] = [
  { id: 'pending', label: 'Yêu cầu tham gia' }, { id: 'active', label: 'Quản lý thành viên' },
  { id: 'banned', label: 'Danh sách bị cấm' }, { id: 'posts', label: 'Kiểm duyệt bài viết' },
];

export default function GroupManagement({ group, refresh, tab, onTabChange }: {
  group: { id: string; name: string; description: string; permissions: { canEdit: boolean; canArchive: boolean } };
  refresh: () => void;
  tab?: ManagementTab;
  onTabChange: (tab: ManagementTab) => void;
}) {
  const base = '/groups/' + encodeURIComponent(group.id);

  const [page, setPage] = useState<Page>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [archive, confirmArchive] = useState(false);
  const call = useRef(0);

  const load = useCallback(async (state: ManagementTab, cursor?: string) => {
    const current = ++call.current;
    const path = state === 'posts' ? '/posts?moderation=true' : '/members?state=' + state;
    setError('');
    if (!cursor) setPage(undefined);
    try {
      const next = await request<Page>(base + path + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      if (current === call.current) setPage(previous => cursor && previous ? { ...next, data: [...previous.data, ...next.data] } : next);
    } catch (e) {
      if (current === call.current) setError(e instanceof Error ? e.message : 'Không thể tải nội dung quản trị.');
    }
  }, [base]);
  useEffect(() => { if (tab) void load(tab); }, [load, tab]);

  async function mutate(path: string, method: string, body?: object) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await request(base + path, method, body);
      if (path === '' && method === 'DELETE') { window.location.assign('/groups'); return; }
      if (tab) await load(tab);
      refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật nhóm.'); }
    finally { setBusy(false); }
  }

  function edit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void mutate('', 'PATCH', { name: String(fields.get('name') ?? '').trim(), description: String(fields.get('description') ?? '') });
  }

  return <section aria-label="Quản trị nhóm">
    <h2>Quản trị nhóm</h2>
    {error && <p role="alert">{error}</p>}
    {group.permissions.canEdit && <details><summary>Chỉnh sửa nhóm</summary>
      <form className="identity-form" onSubmit={edit}>
        <label>Tên nhóm<input name="name" required minLength={3} maxLength={100} defaultValue={group.name} /></label>
        <label>Mô tả nhóm<textarea name="description" maxLength={2000} defaultValue={group.description} /></label>
        <button disabled={busy}>Lưu thay đổi nhóm</button>
      </form>
    </details>}
    {group.permissions.canArchive && (archive
      ? <p>Lưu trữ nhóm này? <button disabled={busy} onClick={() => void mutate('', 'DELETE')}>Xác nhận lưu trữ</button>
        <button onClick={() => confirmArchive(false)}>Hủy</button></p>
      : <button onClick={() => confirmArchive(true)}>Lưu trữ nhóm</button>)}
    <div className="edge-controls">{tabs.map(item => <button key={item.id} type="button" disabled={busy}
      aria-pressed={tab === item.id} onClick={() => { if (tab === item.id) void load(item.id); else onTabChange(item.id); }}>{item.label}</button>)}</div>
    {tab && !page && !error && <p role="status">Đang tải…</p>}
    {page?.data.length === 0 && <p>Không có mục nào.</p>}
    <ul className="edge-list">{page?.data.map(item => {
      if ('user' in item) {
        const id = encodeURIComponent(item.user.id);
        const flags = item.permissions;
        return <li key={id}><strong>{item.user.displayName}</strong><div className="edge-controls">
          {flags.canApprove && <>
            <button disabled={busy} onClick={() => void mutate('/requests/' + id, 'PUT')}>Duyệt</button>
            <button disabled={busy} onClick={() => void mutate('/requests/' + id, 'DELETE')}>Từ chối</button>
          </>}
          {flags.canChangeRole && <label>Vai trò của {item.user.displayName}<select value={item.role} disabled={busy}
            onChange={event => void mutate('/members/' + id, 'PATCH', { role: event.target.value })}>
            <option value="member">Thành viên</option><option value="moderator">Điều hành viên</option><option value="admin">Quản trị viên</option>
          </select></label>}
          {flags.canRemove && <button disabled={busy} onClick={() => void mutate('/members/' + id, 'DELETE')}>Xóa khỏi nhóm</button>}
          {flags.canBan && <button disabled={busy} onClick={() => void mutate('/bans/' + id, 'PUT')}>Cấm tham gia</button>}
          {flags.canUnban && <button disabled={busy} onClick={() => void mutate('/bans/' + id, 'DELETE')}>Bỏ cấm</button>}
        </div></li>;
      }
      const path = '/posts/' + encodeURIComponent(item.id) + '/hide';
      return <li key={item.id}><PostCard post={item} />
        <button disabled={busy} onClick={() => void mutate(path, item.groupHidden ? 'DELETE' : 'PUT')}>
          {item.groupHidden ? 'Khôi phục bài viết' : 'Ẩn bài viết'}</button>
        <ModerationComments listPath={'/posts/' + encodeURIComponent(item.id) + '/comments'} base={base} />
      </li>;
    })}</ul>
    {tab && page?.page.nextCursor && <button disabled={busy} onClick={() => void load(tab, page.page.nextCursor ?? undefined)}>Xem thêm mục</button>}
  </section>;
}

function ModerationComments({ listPath, base }: { listPath: string; base: string }) {
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<Comment[]>();
  const [cursor, setCursor] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isRoot = listPath.startsWith('/posts/');

  async function load(after?: string) {
    const query = '?moderation=true' + (after ? '&cursor=' + encodeURIComponent(after) : '');
    const next = await request<{ data: Comment[]; page: { nextCursor: string | null } }>(listPath + query);
    setComments(previous => after && previous ? [...previous, ...next.data] : next.data);
    setCursor(next.page.nextCursor ?? undefined);
  }

  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không thể kiểm duyệt bình luận.'); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" aria-expanded={open} disabled={busy} onClick={() => {
      if (open) setOpen(false);
      else { setOpen(true); void run(() => load()); }
    }}>{isRoot ? 'Bình luận cần kiểm duyệt' : 'Phản hồi cần kiểm duyệt'}</button>
    {open && <>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Đang tải bình luận…</p>}
      {comments?.length === 0 && <p>Không có bình luận.</p>}
      <ul className="edge-list">{comments?.map(comment => <li key={comment.id}>
        <strong>{comment.author.displayName}</strong><p>{comment.body}</p>
        <button disabled={busy} onClick={() => void run(async () => {
          await request(base + '/comments/' + encodeURIComponent(comment.id) + '/hide', comment.groupHidden ? 'DELETE' : 'PUT');
          await load();
        })}>{comment.groupHidden ? 'Khôi phục bình luận' : 'Ẩn bình luận'}</button>
        {isRoot && comment.replyCount > 0 && <ModerationComments base={base}
          listPath={'/comments/' + encodeURIComponent(comment.id) + '/replies'} />}
      </li>)}</ul>
      {cursor && <button disabled={busy} onClick={() => void run(() => load(cursor))}>Xem thêm bình luận</button>}
    </>}
  </>;
}
