'use client';

import { useRef, useState, type FormEvent } from 'react';
import { request } from '../identity/api';

type User = { id: string; displayName: string; avatarMediaId?: string | null; username?: string };
type Role = 'admin' | 'member';
type Member = { user: User; role: Role; permissions: { canRemove: boolean; canChangeRole: boolean } };
export type GroupFields = {
  id: string; kind: 'direct' | 'group'; members: Member[]; canAddMembers: boolean; canLeave: boolean;
};
type FriendPage = { data: User[]; page: { nextCursor: string | null } };

export function GroupControls({ me, chat, onChanged, membersOpen, onMembersToggle }: {
  me: string; chat?: GroupFields; onChanged?: () => void; membersOpen?: boolean; onMembersToggle?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [friends, setFriends] = useState<FriendPage>();
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const intent = useRef<{ action: string; key: string } | null>(null);
  const path = chat && '/conversations/' + encodeURIComponent(chat.id);

  async function loadFriends(cursor?: string) {
    setLoading(true); setError('');
    try {
      const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
      const next = await request<FriendPage>('/users/' + encodeURIComponent(me) + '/friends' + query);
      setFriends(previous => cursor && previous ? { ...next, data: [...previous.data, ...next.data] } : next);
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể tải bạn bè.'); }
    finally { setLoading(false); }
  }

  function toggle() {
    if (open) {
      setOpen(false); setFriends(undefined); setSelected([]); setName(''); intent.current = null;
    } else {
      setOpen(true); void loadFriends();
    }
  }

  const valid = chat ? chat.canAddMembers && selected.length === 1 : Boolean(name.trim()) && selected.length >= 2;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !valid) return;
    const body = chat ? { userId: selected[0] } : { title: name.trim(), memberIds: [...selected].sort() };
    const action = JSON.stringify(body);
    const attempt = intent.current?.action === action ? intent.current : { action, key: crypto.randomUUID() };
    intent.current = attempt;
    setBusy(true); setError('');
    try {
      const response = await request<{ data: { id: string } }>(path ? path + '/members' : '/conversations/group', 'POST', body, {
        'Idempotency-Key': attempt.key,
      });
      intent.current = null;
      if (chat) {
        setOpen(false); setSelected([]); onChanged?.();
      } else {
        window.location.assign('/messages/' + encodeURIComponent(response.data.id));
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể lưu nhóm chat.'); }
    finally { setBusy(false); }
  }

  async function change(userId: string, role?: Role) {
    if (!path || busy) return;
    setBusy(true); setError('');
    try {
      await request(path + '/members/' + encodeURIComponent(userId), role ? 'PATCH' : 'DELETE', role ? { role } : undefined);
      if (!role && userId === me) window.location.assign('/messages');
      else onChanged?.();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật thành viên.'); }
    finally { setBusy(false); }
  }

  const candidates = friends?.data.filter(user => !chat?.members.some(member => member.user.id === user.id)) ?? [];
  return <section aria-label={chat ? 'Quản lý nhóm chat' : 'Tạo nhóm chat'}>
    {error && <p role="alert">{error}</p>}
    {chat && <details open={membersOpen} onToggle={event => onMembersToggle?.(event.currentTarget.open)}>
      <summary>Thành viên nhóm chat</summary>
      <ul className="edge-list">{chat.members.map(member => <li key={member.user.id}>
        <span>{member.user.displayName} · {member.role === 'admin' ? 'Quản trị viên' : 'Thành viên'}</span>
        {member.permissions.canChangeRole && <button type="button" disabled={busy}
          aria-label={(member.role === 'admin' ? 'Hạ quyền ' : 'Nâng quyền ') + member.user.displayName}
          onClick={() => void change(member.user.id, member.role === 'admin' ? 'member' : 'admin')}>
          {member.role === 'admin' ? 'Hạ quyền' : 'Nâng quyền'}
        </button>}
        {member.permissions.canRemove && <button type="button" disabled={busy}
          aria-label={'Xóa ' + member.user.displayName + ' khỏi nhóm chat'}
          onClick={() => void change(member.user.id)}>Xóa khỏi nhóm chat</button>}
      </li>)}</ul>
      {chat.canLeave && <button type="button" disabled={busy} onClick={() => void change(me)}>Rời nhóm chat</button>}
    </details>}
    {(!chat || chat.canAddMembers) && <button type="button" aria-label={chat ? 'Thêm thành viên' : 'Tạo nhóm chat'} aria-expanded={open} disabled={busy || loading}
      onClick={toggle}>{chat ? 'Thêm thành viên' : 'Tạo nhóm chat'}</button>}
    {open && (!chat || chat.canAddMembers) && <form onSubmit={submit}>
      {!chat && <label>Tên nhóm chat<input value={name} onChange={event => setName(event.target.value)}
        maxLength={100} required disabled={busy} /></label>}
      <fieldset disabled={busy}>
        <legend>{chat ? 'Chọn một người bạn' : 'Chọn từ 2 đến 19 người bạn'}</legend>
        {loading && <p role="status">Đang tải bạn bè…</p>}
        {friends && !candidates.length && <p>Không có bạn bè phù hợp trên trang này.</p>}
        {candidates.map(user => <label key={user.id}>
          <input type={chat ? 'radio' : 'checkbox'} name="group-peer" checked={selected.includes(user.id)}
            disabled={!chat && selected.length === 19 && !selected.includes(user.id)}
            onChange={event => {
              const checked = event.target.checked;
              setSelected(previous => chat ? [user.id] : checked ? [...previous, user.id] : previous.filter(id => id !== user.id));
            }} />
          {user.displayName}
        </label>)}
        {friends?.page.nextCursor && <button type="button" disabled={loading}
          onClick={() => void loadFriends(friends.page.nextCursor ?? undefined)}>Xem thêm bạn bè</button>}
      </fieldset>
      <button disabled={busy || !valid}>{chat ? 'Lưu thành viên' : 'Tạo nhóm'}</button>
    </form>}
  </section>;
}
