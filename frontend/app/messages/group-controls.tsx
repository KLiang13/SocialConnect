'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Input } from '@/components/base/input/input';
import { RadioButton, RadioGroup } from '@/components/base/radio-buttons/radio-buttons';
import { request } from '../identity/api';

type User = { id: string; displayName: string };
type Role = 'admin' | 'member';
type Member = { user: User; role: Role; permissions: { canRemove: boolean; canChangeRole: boolean } };
export type GroupFields = {
  id: string; kind: 'direct' | 'group'; members: Member[]; canAddMembers: boolean; canLeave: boolean;
};
type FriendPage = { data: User[]; page: { nextCursor: string | null } };

export function GroupControls({ me, chat, onChanged, onOpen, membersOpen, onMembersToggle }: {
  me: string; chat?: GroupFields; onChanged?: () => void; onOpen?: (id?: string) => void; membersOpen?: boolean; onMembersToggle?: (open: boolean) => void;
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
        if (onOpen) onOpen(response.data.id);
        else window.location.assign('/messages/' + encodeURIComponent(response.data.id));
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể lưu nhóm chat.'); }
    finally { setBusy(false); }
  }

  async function change(userId: string, role?: Role) {
    if (!path || busy) return;
    setBusy(true); setError('');
    try {
      await request(path + '/members/' + encodeURIComponent(userId), role ? 'PATCH' : 'DELETE', role ? { role } : undefined);
      if (!role && userId === me) { if (onOpen) onOpen(); else window.location.assign('/messages'); }
      else onChanged?.();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật thành viên.'); }
    finally { setBusy(false); }
  }

  const candidates = friends?.data.filter(user => !chat?.members.some(member => member.user.id === user.id)) ?? [];
  return <section aria-label={chat ? 'Quản lý nhóm chat' : 'Tạo nhóm chat'} className="flex flex-col gap-3">
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {chat && <details className="rounded-lg bg-secondary p-3" open={membersOpen} onToggle={event => onMembersToggle?.(event.currentTarget.open)}>
      <summary className="cursor-pointer text-md font-semibold text-primary">Thành viên nhóm chat</summary>
      <ul className="mt-3 flex flex-col gap-2">{chat.members.map(member => <li key={member.user.id} className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-md text-secondary">{member.user.displayName} · {member.role === 'admin' ? 'Quản trị viên' : 'Thành viên'}</span>
        {member.permissions.canChangeRole && <Button size="sm" color="secondary" isDisabled={busy}
          aria-label={(member.role === 'admin' ? 'Hạ quyền ' : 'Nâng quyền ') + member.user.displayName}
          onPress={() => void change(member.user.id, member.role === 'admin' ? 'member' : 'admin')}>
          {member.role === 'admin' ? 'Hạ quyền' : 'Nâng quyền'}
        </Button>}
        {member.permissions.canRemove && <Button size="sm" color="secondary-destructive" isDisabled={busy}
          aria-label={'Xóa ' + member.user.displayName + ' khỏi nhóm chat'}
          onPress={() => void change(member.user.id)}>Xóa khỏi nhóm chat</Button>}
      </li>)}</ul>
      {chat.canLeave && <Button size="sm" color="secondary-destructive" className="mt-3" isDisabled={busy} onPress={() => void change(me)}>Rời nhóm chat</Button>}
    </details>}
    {(!chat || chat.canAddMembers) && <Button color="secondary" className="self-start" aria-expanded={open} isDisabled={busy || loading}
      onPress={toggle}>{chat ? 'Thêm thành viên' : 'Tạo nhóm chat'}</Button>}
    {open && (!chat || chat.canAddMembers) && <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg bg-secondary p-3">
      {!chat && <Input label="Tên nhóm chat" value={name} onChange={setName} maxLength={100} isRequired hideRequiredIndicator isDisabled={busy} />}
      <fieldset disabled={busy} className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-secondary">{chat ? 'Chọn một người bạn' : 'Chọn từ 2 đến 19 người bạn'}</legend>
        {loading && <p role="status" className="text-sm text-tertiary">Đang tải bạn bè…</p>}
        {friends && !candidates.length && <p className="text-sm text-tertiary">Không có bạn bè phù hợp trên trang này.</p>}
        {chat ? <RadioGroup aria-label="Chọn một người bạn" value={selected[0] ?? ''} onChange={value => setSelected([value])}>
          {candidates.map(user => <RadioButton key={user.id} value={user.id} label={user.displayName} />)}
        </RadioGroup> : candidates.map(user => <Checkbox key={user.id} label={user.displayName} isSelected={selected.includes(user.id)}
          isDisabled={selected.length === 19 && !selected.includes(user.id)}
          onChange={checked => setSelected(previous => checked ? [...previous, user.id] : previous.filter(id => id !== user.id))} />)}
        {friends?.page.nextCursor && <Button size="sm" color="secondary" className="self-start" isDisabled={loading}
          onPress={() => void loadFriends(friends.page.nextCursor ?? undefined)}>Xem thêm bạn bè</Button>}
      </fieldset>
      <Button type="submit" className="self-start" isDisabled={busy || !valid}>{chat ? 'Lưu thành viên' : 'Tạo nhóm'}</Button>
    </form>}
  </section>;
}
