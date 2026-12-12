'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import { GroupControls, type GroupFields } from './group-controls';
import ReportButton from '../reports/report-button';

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

export default function Messenger({ id }: { id?: string }) {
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
      window.location.assign('/messages/' + encodeURIComponent(result.data.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể mở cuộc trò chuyện.');
    } finally { setPickerBusy(false); }
  }

  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>Tin nhắn</h1>
    {error && <p role="alert">{error}</p>}
    {!inbox && !error && <p role="status">Đang tải…</p>}
    {me && !id && <button type="button" aria-expanded={pickerOpen} disabled={pickerBusy}
      onClick={() => {
        if (pickerOpen) { setPickerOpen(false); setPicker(undefined); }
        else void loadFriends();
      }}>Tin nhắn mới</button>}
    {pickerOpen && <section aria-label="Chọn bạn bè">
      {pickerBusy && <p role="status">Đang tải…</p>}
      {picker?.data.length === 0 && <p>Chưa có bạn bè để nhắn tin.</p>}
      <ul className="edge-list">{picker?.data.map(peer => <li key={peer.id}>
        <button type="button" disabled={pickerBusy} onClick={() => void openDirect(peer.id)}>{peer.displayName}</button>
      </li>)}</ul>
      {picker?.page.nextCursor && <button type="button" disabled={pickerBusy}
        onClick={() => void loadFriends(picker.page.nextCursor ?? undefined)}>Xem thêm bạn bè</button>}
    </section>}
    {me && !id && <GroupControls me={me} />}
    {inbox?.data.length === 0 && <p>Chưa có cuộc trò chuyện. Bạn có thể nhắn tin từ trang cá nhân của bạn bè.</p>}
    <ul className="edge-list">{inbox?.data.map(item => <li key={item.id}>
      <Link href={'/messages/' + encodeURIComponent(item.id)} aria-current={item.id === id ? 'page' : undefined}>
        {title(item, me)}{item.unreadCount ? ' (' + item.unreadCount + ' chưa đọc)' : ''}
      </Link>
    </li>)}</ul>
    {inbox?.page.nextCursor && <button type="button" disabled={paging} onClick={() => void moreConversations()}>Xem thêm cuộc trò chuyện</button>}
    {chat && <section aria-label="Cuộc trò chuyện">
      <h2>{title(chat, me)}</h2>
      {me && chat.kind === 'group' && <GroupControls me={me} chat={chat} onChanged={() => void reload()}
        membersOpen={membersOpen} onMembersToggle={setMembersOpen} />}
      {chat.members.filter(member => member.user.id !== me && online[member.user.id] === true).map(member =>
        <p key={member.user.id}>{member.user.displayName} đang online</p>)}
      <div role="status">
        {chat.members.filter(member => typingPeers.includes(member.user.id)).map(member =>
          <p key={member.user.id}>{member.user.displayName} đang nhập…</p>)}
      </div>
      {history?.page.nextCursor && <button disabled={paging} onClick={() => void older()}>Tải tin nhắn cũ</button>}
      {history?.data.length === 0 && <p>Chưa có tin nhắn.</p>}
      <ol className="edge-list">{history?.data.slice().reverse().map(message => <li key={message.id}>
        <strong>{message.sender.displayName}</strong>
        <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString('vi-VN')}</time>
        {message.replyTo && <blockquote>{message.replyTo.bodyExcerpt}</blockquote>}
        {message.body && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message.body}</p>}
        {message.media && <Link href={message.media.url}>Xem tệp đính kèm</Link>}
        <ReportButton kind="message" id={message.id} />
        {message.sender.id === me && receipts.some(receipt => receipt.userId !== me && BigInt(receipt.seq) >= BigInt(message.seq)) &&
          <small>Đã xem</small>}
        {chat.canSend && <button type="button" disabled={busy} onClick={() => setReply(message)}>Trả lời</button>}
      </li>)}</ol>
      {chat.canSend ? <form onSubmit={send}>
        {reply && <p>Đang trả lời {reply.sender.displayName}{reply.body ? ' · ' + reply.body.slice(0, 80) : ''}
          {' '}<button type="button" disabled={busy} onClick={() => setReply(null)}>Hủy trả lời</button></p>}
        <label htmlFor="message-body">Nội dung tin nhắn</label>
        <textarea id="message-body" value={body} maxLength={4000} disabled={busy}
          onChange={e => { setBody(e.target.value); announceTyping(Boolean(e.target.value.trim())); }}
          onBlur={() => announceTyping(false)} />
        <label htmlFor="message-media">Ảnh hoặc video</label>
        <input ref={fileInput} id="message-media" type="file" disabled={busy} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
          onChange={event => setFile(event.target.files?.[0] ?? null)} />
        <button disabled={busy || (!body.trim() && !file)}>{busy ? 'Đang gửi…' : 'Gửi'}</button>
      </form> : <p>Bạn hiện không có quyền gửi tin nhắn trong cuộc trò chuyện này.</p>}
    </section>}
  </section></main>;
}
