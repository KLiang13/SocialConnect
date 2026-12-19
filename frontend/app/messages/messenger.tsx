'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import { GroupControls, type GroupFields } from './group-controls';
import ReportButton from '../reports/report-button';
import { ArrowLeft, Edit03, MessageChatCircle, Send01 } from '@untitledui/icons';
import { Avatar } from '@/components/base/avatar/avatar';
import { Badge } from '@/components/base/badges/badges';
import { Button } from '@/components/base/buttons/button';
import { TextArea } from '@/components/base/textarea/textarea';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';

type User = { id: string; displayName: string };
type Conversation = GroupFields & { title: string | null;
  unreadCount: number; canSend: boolean; lastReadSeq: string };
type Message = { id: string; seq: string; sender: User; body: string; createdAt: string;
  media: { url: string; mimeType: string } | null; replyTo: { bodyExcerpt: string } | null };
type Receipt = { userId: string; seq: string };
type Intent = { body: string; file: File | null; replyToSeq: string | null; key: string; mediaId?: string };
type Page<T> = { data: T[]; page: { nextCursor: string | null } };
type Data<T> = { data: T };

function title(chat: Conversation, me: string | undefined) {
  return chat.title ?? (chat.members.filter(member => member.user.id !== me)
    .map(member => member.user.displayName).join(', ') || 'Cuộc trò chuyện');
}

/** `embedded` renders inside the messages popup: the open thread is state owned by the popup instead of a route. */
export default function Messenger({ id, embedded = false, onOpen }: { id?: string; embedded?: boolean; onOpen?: (id?: string) => void }) {
  const [me, setMe] = useState<string>();
  const [inbox, setInbox] = useState<Page<Conversation>>();
  const [chat, setChat] = useState<Conversation>();
  const [history, setHistory] = useState<Page<Message>>();
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [typingPeers, setTypingPeers] = useState<string[]>([]);
  const [body, setBody] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [reply, setReply] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [paging, setPaging] = useState(false);
  const [picker, setPicker] = useState<Page<User>>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const pickerGeneration = useRef(0);
  const intent = useRef<Intent | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const observed = useRef('');
  const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const lastTyping = useRef(0);
  const path = id ? '/conversations/' + encodeURIComponent(id) : '';

  const reload = useCallback(async (clear = false) => {
    const current = ++generation.current;
    if (clear) {
      setChat(undefined); setHistory(undefined); setInbox(undefined); setReceipts([]);
      setBody(''); setFile(null); setReply(null); intent.current = null;
      pickerGeneration.current++;
      setPickerOpen(false); setPicker(undefined);
    }
    try {
      const [user, list] = await Promise.all([request<Data<User>>('/me'), request<Page<Conversation>>('/conversations')]);
      if (current !== generation.current) return;
      setMe(user.data.id); setInbox(list);
      const [thread, messages, seen] = await Promise.all([
        path ? request<Data<Conversation>>(path) : undefined,
        path ? request<Page<Message>>(path + '/messages') : undefined,
        path ? request<Data<Receipt[]>>(path + '/receipts') : undefined,
      ]);
      if (current !== generation.current) return;
      setChat(thread?.data); setHistory(messages); setReceipts(seen?.data ?? []); setError('');
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setChat(undefined); setHistory(undefined); setReceipts([]); setReply(null); intent.current = null;
      setError(e instanceof Error ? e.message : 'Không thể tải tin nhắn.');
    }
  }, [path]);

  useEffect(() => {
    void reload();
    return () => { generation.current++; pickerGeneration.current++; };
  }, [reload]);
  const peerIDs = JSON.stringify(chat?.members.filter(member => member.user.id !== me).map(member => member.user.id) ?? []);
  function clearSignals() {
    for (const timer of typingTimers.current.values()) clearTimeout(timer);
    typingTimers.current.clear();
    setTypingPeers([]); setOnline({});
  }
  const socket = useLiveAccess(event => {
    if (event === 'access.changed') clearSignals();
    if (event !== 'notification.changed') void reload(event === 'access.changed' || event === 'message.hidden');
  }, Boolean(me), {
    onReady: subscribe,
    onDisconnect: clearSignals,
    onSignal: event => {
      if (event.type === 'presence.changed') {
        setOnline(previous => ({ ...previous, [event.data.userId]: event.data.online }));
      } else if (event.data.conversationId === id) {
        const { userId, typing } = event.data;
        clearTimeout(typingTimers.current.get(userId));
        const remove = () => {
          typingTimers.current.delete(userId);
          setTypingPeers(peers => peers.filter(peer => peer !== userId));
        };
        if (typing) {
          setTypingPeers(peers => peers.includes(userId) ? peers : [...peers, userId]);
          typingTimers.current.set(userId, setTimeout(remove, 5000));
        } else remove();
      }
    },
  });
  function subscribe() {
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send('{"type":"presence.subscribe","data":{"userIds":' + peerIDs + '}}');
    }
  }
  useEffect(() => {
    subscribe();
    const timers = typingTimers.current;
    return () => { for (const timer of timers.values()) clearTimeout(timer); timers.clear(); };
  }, [peerIDs]);

  function announceTyping(typing: boolean) {
    if (!id || socket.current?.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (typing && now - lastTyping.current < 1100) return;
    lastTyping.current = now;
    socket.current.send(JSON.stringify({ type: 'typing.set', data: { conversationId: id, typing } }));
  }

  const newest = history?.data[0]?.seq;
  const lastRead = chat?.lastReadSeq;
  useEffect(() => {
    if (!newest || !lastRead || BigInt(newest) <= BigInt(lastRead) || observed.current === newest) return;
    const mark = () => {
      if (document.visibilityState !== 'visible' || observed.current === newest) return;
      observed.current = newest;
      const current = generation.current;
      void request(path + '/read', 'PUT', { seq: newest }).catch(() => {
        if (current === generation.current && observed.current === newest) observed.current = '';
      });
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [newest, lastRead, path]);

  // Newest messages sit at the bottom; keep them in view when history changes.
  const bubbles = useRef<HTMLOListElement>(null);
  useEffect(() => { bubbles.current?.scrollTo({ top: bubbles.current.scrollHeight }); }, [newest, chat?.id]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = body.trim();
    if (!chat?.canSend || busy || (!text && !file)) return;
    const replyToSeq = reply?.seq ?? null;
    const existing = intent.current;
    const attempt = existing?.body === text && existing.file === file && existing.replyToSeq === replyToSeq
      ? existing : { body: text, file, replyToSeq, key: crypto.randomUUID() };
    intent.current = attempt;
    setBusy(true); setError('');
    try {
      if (attempt.file && !attempt.mediaId) {
        const upload = new FormData();
        upload.set('purpose', 'message');
        upload.set('file', attempt.file);
        attempt.mediaId = (await request<Data<{ id: string }>>('/media', 'POST', upload)).data.id;
      }
      if (intent.current !== attempt) return;
      await request(path + '/messages', 'POST', {
        clientMessageId: attempt.key, body: attempt.body, mediaId: attempt.mediaId, replyToSeq: attempt.replyToSeq,
      });
      if (intent.current === attempt) {
        announceTyping(false);
        intent.current = null; setBody(''); setFile(null); setReply(null);
        if (fileInput.current) fileInput.current.value = '';
      }
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể gửi tin nhắn.'); }
    finally { setBusy(false); }
  }

  async function older() {
    const cursor = history?.page.nextCursor;
    if (!cursor || paging || !history) return;
    const current = generation.current;
    setPaging(true);
    try {
      const next = await request<Page<Message>>(path + '/messages?cursor=' + encodeURIComponent(cursor));
      if (current === generation.current) setHistory({ ...next, data: [...history.data, ...next.data] });
    } catch (e) { if (current === generation.current) setError(e instanceof Error ? e.message : 'Không thể tải lịch sử.'); }
    finally { setPaging(false); }
  }

  async function moreConversations() {
    const cursor = inbox?.page.nextCursor;
    if (!cursor || paging || !inbox) return;
    const current = generation.current;
    setPaging(true);
    try {
      const next = await request<Page<Conversation>>('/conversations?cursor=' + encodeURIComponent(cursor));
      if (current === generation.current) setInbox({ ...next, data: [...inbox.data, ...next.data] });
    } catch (e) { if (current === generation.current) setError(e instanceof Error ? e.message : 'Không thể tải thêm cuộc trò chuyện.'); }
    finally { setPaging(false); }
  }

  async function loadFriends(cursor?: string) {
    if (!me || pickerBusy) return;
    setPickerBusy(true);
    setPickerOpen(true);
    const current = pickerGeneration.current;
    try {
      const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
      const next = await request<Page<User>>('/users/' + encodeURIComponent(me) + '/friends' + query);
      if (current === pickerGeneration.current) {
        setPicker(cursor ? { ...next, data: [...(picker?.data ?? []), ...next.data] } : next);
      }
    } catch (e) {
      if (current === pickerGeneration.current) setError(e instanceof Error ? e.message : 'Không thể tải danh sách bạn bè.');
    } finally { setPickerBusy(false); }
  }

  async function openDirect(peerId: string) {
    if (pickerBusy) return;
    setPickerBusy(true);
    try {
      const result = await request<Data<Conversation>>('/conversations/direct', 'POST', { peerId });
      if (embedded && onOpen) onOpen(result.data.id);
      else window.location.assign('/messages/' + encodeURIComponent(result.data.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể mở cuộc trò chuyện.');
    } finally { setPickerBusy(false); }
  }

  const row = 'flex items-center gap-3 rounded-lg p-3 outline-focus-ring transition hover:bg-primary_hover focus-visible:outline-2';
  return <div className={embedded ? 'flex h-full min-h-0 w-full flex-col gap-3 p-4' : 'mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 lg:py-8'}>
    {(!embedded || id) && <header className="flex items-center gap-3">
      {id && (embedded
        ? <Button size="sm" color="secondary" iconLeading={ArrowLeft} className="lg:hidden" onPress={() => onOpen?.()}>Về danh sách tin nhắn</Button>
        : <Button href="/messages" size="sm" color="secondary" iconLeading={ArrowLeft} aria-label="Về danh sách tin nhắn">
            <span className="sm:hidden">Quay lại</span><span className="hidden sm:inline">Về danh sách tin nhắn</span>
          </Button>)}
      {!embedded && <h1 className="text-display-xs font-semibold text-primary">Tin nhắn</h1>}
    </header>}
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {!inbox && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải…" /></div>}
    <div className={cx('grid grid-cols-1 gap-4', embedded ? 'min-h-0 flex-1 lg:grid-cols-[20rem_minmax(0,1fr)]' : 'min-h-[32rem] lg:grid-cols-[22rem_minmax(0,1fr)]')}>
    <div className={cx('flex flex-col gap-3 rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary', embedded && 'min-h-0 overflow-y-auto', id && 'max-lg:hidden')}>
    {me && !id && <Button type="button" color="secondary" iconLeading={Edit03} aria-expanded={pickerOpen} isDisabled={pickerBusy}
      onPress={() => {
        if (pickerOpen) { setPickerOpen(false); setPicker(undefined); }
        else void loadFriends();
      }}>Tin nhắn mới</Button>}
    {pickerOpen && <section aria-label="Chọn bạn bè" className="flex flex-col gap-2 rounded-lg bg-secondary p-3">
      {pickerBusy && <p role="status" className="text-sm text-tertiary">Đang tải…</p>}
      {picker?.data.length === 0 && <p className="text-sm text-tertiary">Chưa có bạn bè để nhắn tin.</p>}
      <ul className="flex flex-col">{picker?.data.map(peer => <li key={peer.id} className="flex items-center gap-3 py-1">
        <Avatar size="sm" initials={initials(peer.displayName)} />
        <Button size="sm" color="link-gray" isDisabled={pickerBusy} onPress={() => void openDirect(peer.id)}>{peer.displayName}</Button>
      </li>)}</ul>
      {picker?.page.nextCursor && <Button size="sm" color="secondary" isDisabled={pickerBusy}
        onPress={() => void loadFriends(picker.page.nextCursor ?? undefined)}>Xem thêm bạn bè</Button>}
    </section>}
    {me && !id && <GroupControls me={me} onOpen={embedded ? onOpen : undefined} />}
    {inbox?.data.length === 0 && <p className="py-6 text-center text-sm text-tertiary">Chưa có cuộc trò chuyện. Bạn có thể nhắn tin từ trang cá nhân của bạn bè.</p>}
    <ul className="flex flex-col">{inbox?.data.map(item => <li key={item.id}>
      <Link href={'/messages/' + encodeURIComponent(item.id)} aria-current={item.id === id ? 'page' : undefined} className={cx(row, item.id === id && 'bg-secondary')}
        onClick={embedded ? event => { event.preventDefault(); onOpen?.(item.id); } : undefined}>
        <Avatar size="md" initials={initials(title(item, me))} />
        <span className="min-w-0 flex-1 truncate text-md font-medium text-primary">{title(item, me)}</span>
        {item.unreadCount ? <Badge type="pill-color" color="brand" size="sm">
          <span>{item.unreadCount}<span className="max-sm:sr-only"> chưa đọc</span></span>
        </Badge> : null}
      </Link>
    </li>)}</ul>
    {inbox?.page.nextCursor && <Button size="sm" color="secondary" isDisabled={paging} onPress={() => void moreConversations()}>Xem thêm cuộc trò chuyện</Button>}
    </div>
    {!chat && <div className="flex flex-col items-center justify-center gap-3 rounded-xl bg-primary p-10 text-center shadow-xs ring-1 ring-secondary max-lg:hidden">
      <MessageChatCircle aria-hidden="true" className="size-10 text-fg-quaternary" /><p className="text-md text-tertiary">Chọn một cuộc trò chuyện để bắt đầu.</p></div>}
    {chat && <section aria-label="Cuộc trò chuyện" className={cx('flex min-h-0 flex-col gap-3 rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary', embedded ? 'h-full' : 'lg:h-[calc(100dvh-13rem)]')}>
      <header className="flex items-center gap-3 border-b border-secondary pb-3"><Avatar size="md" initials={initials(title(chat, me))} /><h2 className="text-lg font-semibold text-primary">{title(chat, me)}</h2></header>
      {me && chat.kind === 'group' && <GroupControls me={me} chat={chat} onChanged={() => void reload()} onOpen={embedded ? onOpen : undefined}
        membersOpen={membersOpen} onMembersToggle={setMembersOpen} />}
      {chat.members.filter(member => member.user.id !== me && online[member.user.id] === true).map(member =>
        <p key={member.user.id} className="text-sm font-medium text-success-primary">{member.user.displayName} đang online</p>)}
      <div role="status" className="min-h-5 text-sm text-tertiary">
        {chat.members.filter(member => typingPeers.includes(member.user.id)).map(member =>
          <p key={member.user.id}>{member.user.displayName} đang nhập…</p>)}
      </div>
      {history?.page.nextCursor && <Button size="sm" color="secondary" className="self-center" isDisabled={paging} onPress={() => void older()}>Tải tin nhắn cũ</Button>}
      {history?.data.length === 0 && <p className="text-sm text-tertiary">Chưa có tin nhắn.</p>}
      <ol ref={bubbles} className="flex min-h-40 flex-1 flex-col gap-3 overflow-y-auto py-2">{history?.data.slice().reverse().map(message => <li key={message.id} className={cx('flex max-w-[85%] flex-col gap-1', message.sender.id === me ? 'items-end self-end' : 'items-start self-start')}>
        <div className={cx('flex max-w-full flex-col gap-1 rounded-2xl p-3 [overflow-wrap:anywhere]', message.sender.id === me ? 'bg-brand-solid text-white' : 'bg-secondary text-primary')}>
        <strong className="text-sm font-semibold">{message.sender.displayName}</strong>
        <time dateTime={message.createdAt} className={cx('text-xs', message.sender.id === me ? 'text-white/80' : 'text-tertiary')}>{new Date(message.createdAt).toLocaleString('vi-VN')}</time>
        {message.replyTo && <blockquote className="border-l-2 border-current/40 pl-2 text-sm opacity-80">{message.replyTo.bodyExcerpt}</blockquote>}
        {message.body && <p className="text-md whitespace-pre-wrap [overflow-wrap:anywhere]">{message.body}</p>}
        {message.media && <Link href={message.media.url} className="text-sm font-semibold underline">Xem tệp đính kèm</Link>}
        </div>
        <span className="flex flex-wrap items-center gap-2 text-sm text-tertiary">
          <ReportButton kind="message" id={message.id} />
          {message.sender.id === me && receipts.some(receipt => receipt.userId !== me && BigInt(receipt.seq) >= BigInt(message.seq)) &&
            <small>Đã xem</small>}
          {chat.canSend && <Button size="sm" color="tertiary" isDisabled={busy} onPress={() => setReply(message)}>Trả lời</Button>}
        </span>
      </li>)}</ol>
      {chat.canSend ? <form onSubmit={send} className="flex shrink-0 flex-col gap-3 border-t border-secondary pt-3">
        {reply && <p className="flex flex-wrap items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-sm text-secondary">Đang trả lời {reply.sender.displayName}{reply.body ? ' · ' + reply.body.slice(0, 80) : ''}
          <Button size="sm" color="tertiary" isDisabled={busy} onPress={() => setReply(null)}>Hủy trả lời</Button></p>}
        <TextArea label="Nội dung tin nhắn" id="message-body" value={body} maxLength={4000} isDisabled={busy} rows={2}
          onChange={value => { setBody(value); announceTyping(Boolean(value.trim())); }}
          onBlur={() => announceTyping(false)} />
        <input ref={fileInput} type="file" hidden aria-label="Ảnh hoặc video" disabled={busy} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
          onChange={event => { setFile(event.target.files?.[0] ?? null); event.target.value = ''; }} />
        {file && <div className="flex items-center gap-2 rounded-lg bg-secondary p-2">
          <span role="status" className="min-w-0 flex-1 truncate text-sm text-secondary" title={file.name}>{file.name}</span>
          <Button type="button" size="sm" color="link-gray" isDisabled={busy} onPress={() => setFile(null)}>Bỏ tệp</Button>
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" color="secondary" size="sm" isDisabled={busy} onPress={() => fileInput.current?.click()}>
            {file ? 'Đổi tệp' : 'Ảnh hoặc video'}
          </Button>
          <Button type="submit" iconLeading={Send01} isDisabled={busy || (!body.trim() && !file)}>{busy ? 'Đang gửi…' : 'Gửi'}</Button>
        </div>
      </form> : <p className="text-sm text-tertiary">Bạn hiện không có quyền gửi tin nhắn trong cuộc trò chuyện này.</p>}
    </section>}
    </div>
  </div>;
}
