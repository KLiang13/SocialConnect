'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { NativeSelect } from '@/components/base/select/select-native';
import { TextArea } from '@/components/base/textarea/textarea';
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

  const panel = 'rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary flex flex-col gap-4';
  return <section aria-label="Quản trị nhóm" className={panel}>
    <h2 className="text-lg font-semibold text-primary">Quản trị nhóm</h2>
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {group.permissions.canEdit && <details className="rounded-lg bg-secondary p-4"><summary className="cursor-pointer text-md font-semibold text-primary">Chỉnh sửa nhóm</summary>
      <form className="mt-4 flex flex-col gap-4" onSubmit={edit}>
        <Input label="Tên nhóm" name="name" isRequired hideRequiredIndicator minLength={3} maxLength={100} defaultValue={group.name} />
        <TextArea label="Mô tả nhóm" name="description" maxLength={2000} defaultValue={group.description} />
        <Button type="submit" className="self-start" isDisabled={busy}>Lưu thay đổi nhóm</Button>
      </form>
    </details>}
    {group.permissions.canArchive && (archive
      ? <p className="flex flex-wrap items-center gap-2 text-md text-secondary">Lưu trữ nhóm này? <Button size="sm" color="primary-destructive" isDisabled={busy} onPress={() => void mutate('', 'DELETE')}>Xác nhận lưu trữ</Button>
        <Button size="sm" color="secondary" onPress={() => confirmArchive(false)}>Hủy</Button></p>
      : <Button size="sm" color="secondary-destructive" className="self-start" onPress={() => confirmArchive(true)}>Lưu trữ nhóm</Button>)}
    <div className="flex flex-wrap gap-2">{tabs.map(item => <Button key={item.id} size="sm" color={tab === item.id ? 'primary' : 'secondary'} isDisabled={busy}
      aria-pressed={tab === item.id} onPress={() => { if (tab === item.id) void load(item.id); else onTabChange(item.id); }}>{item.label}</Button>)}</div>
    {tab && !page && !error && <p role="status" className="text-sm text-tertiary">Đang tải…</p>}
    {page?.data.length === 0 && <p className="text-sm text-tertiary">Không có mục nào.</p>}
    <ul className="flex flex-col gap-3">{page?.data.map(item => {
      if ('user' in item) {
        const id = encodeURIComponent(item.user.id);
        const flags = item.permissions;
        return <li key={id} className="flex flex-wrap items-center gap-3 rounded-lg bg-secondary p-3"><strong className="min-w-0 flex-1 text-md font-semibold text-primary">{item.user.displayName}</strong><div className="flex flex-wrap items-center gap-2">
          {flags.canApprove && <>
            <Button size="sm" isDisabled={busy} onPress={() => void mutate('/requests/' + id, 'PUT')}>Duyệt</Button>
            <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void mutate('/requests/' + id, 'DELETE')}>Từ chối</Button>
          </>}
          {flags.canChangeRole && <NativeSelect label={'Vai trò của ' + item.user.displayName} size="sm" className="w-48" value={item.role} disabled={busy}
            onChange={event => void mutate('/members/' + id, 'PATCH', { role: event.target.value })}
            options={[{ label: 'Thành viên', value: 'member' }, { label: 'Điều hành viên', value: 'moderator' }, { label: 'Quản trị viên', value: 'admin' }]} />}
          {flags.canRemove && <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void mutate('/members/' + id, 'DELETE')}>Xóa khỏi nhóm</Button>}
          {flags.canBan && <Button size="sm" color="secondary-destructive" isDisabled={busy} onPress={() => void mutate('/bans/' + id, 'PUT')}>Cấm tham gia</Button>}
          {flags.canUnban && <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void mutate('/bans/' + id, 'DELETE')}>Bỏ cấm</Button>}
        </div></li>;
      }
      const path = '/posts/' + encodeURIComponent(item.id) + '/hide';
      return <li key={item.id} className="flex flex-col items-start gap-2"><PostCard post={item} />
        <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void mutate(path, item.groupHidden ? 'DELETE' : 'PUT')}>
          {item.groupHidden ? 'Khôi phục bài viết' : 'Ẩn bài viết'}</Button>
        <ModerationComments listPath={'/posts/' + encodeURIComponent(item.id) + '/comments'} base={base} />
      </li>;
    })}</ul>
    {tab && page?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void load(tab, page.page.nextCursor ?? undefined)}>Xem thêm mục</Button>}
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

  return <div className="flex w-full flex-col items-start gap-2">
    <Button size="sm" color="tertiary" aria-expanded={open} isDisabled={busy} onPress={() => {
      if (open) setOpen(false);
      else { setOpen(true); void run(() => load()); }
    }}>{isRoot ? 'Bình luận cần kiểm duyệt' : 'Phản hồi cần kiểm duyệt'}</Button>
    {open && <div className="flex w-full flex-col gap-2 pl-4">
      {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
      {busy && <p role="status" className="text-sm text-tertiary">Đang tải bình luận…</p>}
      {comments?.length === 0 && <p className="text-sm text-tertiary">Không có bình luận.</p>}
      <ul className="flex flex-col gap-2">{comments?.map(comment => <li key={comment.id} className="flex flex-col items-start gap-2 rounded-lg bg-secondary p-3">
        <strong className="text-sm font-semibold text-primary">{comment.author.displayName}</strong><p className="text-md text-secondary">{comment.body}</p>
        <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void run(async () => {
          await request(base + '/comments/' + encodeURIComponent(comment.id) + '/hide', comment.groupHidden ? 'DELETE' : 'PUT');
          await load();
        })}>{comment.groupHidden ? 'Khôi phục bình luận' : 'Ẩn bình luận'}</Button>
        {isRoot && comment.replyCount > 0 && <ModerationComments base={base}
          listPath={'/comments/' + encodeURIComponent(comment.id) + '/replies'} />}
      </li>)}</ul>
      {cursor && <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void run(() => load(cursor))}>Xem thêm bình luận</Button>}
    </div>}
  </div>;
}
