'use client';

import { CommunityHeader, Avatar, Icon } from '../../components/community/Community';
import s from './messenger.module.css';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import { GroupControls, type GroupFields } from './group-controls';
import ReportButton from '../reports/report-button';

type User = { id: string; displayName: string; avatarMediaId?: string | null };
type Conversation = GroupFields & { title: string | null;
  lastMessage: { sender: User; bodyExcerpt: string; createdAt: string } | null;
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

function Portrait({ conversation, me }: {conversation: Conversation; me?: string}) {
  const peer = conversation.members.find(m => m.user.id !== me)?.user;
  return conversation.kind === 'direct' && peer ? <Avatar person={peer}/> :
    <span className={s.group}><Icon name="people"/></span>;
}

function clock(value: string) {
  return new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function day(value: string) {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString() ? 'Hôm nay' :
    date.toLocaleDateString('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' });
}

export default function Messenger({ id }: { id?: string }) {
  const [filter, setFilter] = useState('');
  const [mode, setMode] = useState<'all' | 'unread' | 'group'>('all');
  const timeline = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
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
  useEffect(() => {
    const node = timeline.current;
    if (node && follow.current) node.scrollTop = node.scrollHeight;
  }, [newest]);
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
        follow.current = true; announceTyping(false);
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

  const shown = inbox?.data.filter(item =>
    (mode === 'all' || (mode === 'group' ? item.kind === 'group' : item.unreadCount > 0)) &&
    title(item, me).toLocaleLowerCase('vi').includes(filter.trim().toLocaleLowerCase('vi')));
  const messages = history?.data.slice().reverse() ?? [];
  const peer = chat?.members.find(m => m.user.id !== me)?.user;
  return <div className={s.shell}>
    <CommunityHeader/>
    <main className={s.workspace} data-open={Boolean(id)}>
    <aside className={s.inbox}>
    <div className={s.heading}><h1>Tin nhắn</h1>
    {me && <button className={s.new} type="button" aria-expanded={pickerOpen} disabled={pickerBusy}
      onClick={() => {
        if (pickerOpen) { setPickerOpen(false); setPicker(undefined); }
        else void loadFriends();
      }} aria-label="Tin nhắn mới" title="Tin nhắn mới">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M18 2l4 4-10 10-5 1 1-5z"/></svg>
      </button>}</div>
    {!id && error && <p role="alert">{error}</p>}
    {!inbox && !error && <p role="status">Đang tải…</p>}
    <label className={s.search}><Icon name="search"/><input type="search" placeholder="Tìm cuộc trò chuyện" aria-label="Tìm cuộc trò chuyện" value={filter} onChange={e => setFilter(e.target.value)}/></label>
    {pickerOpen && <section className={s.picker} aria-label="Chọn bạn bè">
      {pickerBusy && <p role="status">Đang tải…</p>}
      {picker?.data.length === 0 && <p>Chưa có bạn bè để nhắn tin.</p>}
      <ul className="edge-list">{picker?.data.map(peer => <li key={peer.id}>
        <button type="button" disabled={pickerBusy} onClick={() => void openDirect(peer.id)}><Avatar person={peer}/>{peer.displayName}</button>
      </li>)}</ul>
      {picker?.page.nextCursor && <button type="button" disabled={pickerBusy}
        onClick={() => void loadFriends(picker.page.nextCursor ?? undefined)}>Xem thêm bạn bè</button>}
    </section>}
    {me && <GroupControls me={me} />}
    <div className={s.tabs}>{([['all','Tất cả'],['unread','Chưa đọc'],['group','Nhóm']] as const).map(([key,label]) =>
      <button key={key} aria-pressed={mode===key} onClick={() => setMode(key)}>{label}</button>)}</div>
    {shown?.length === 0 && <p className={s.hint}>{inbox?.data.length ? 'Không có kết quả trong danh sách đã tải.' : 'Chưa có cuộc trò chuyện.'}</p>}
    <nav aria-label="Hộp thư">{shown?.map(item => {
      const last = item.lastMessage;
      return <Link className={s.contact} key={item.id} href={'/messages/' + encodeURIComponent(item.id)} aria-current={item.id === id ? 'page' : undefined}>
        <Portrait conversation={item} me={me}/>
        <span className={s.summary}><strong>{title(item, me)}</strong>
          <small>{last ? (last.sender.id === me ? 'Bạn' : last.sender.displayName) + ': ' + (last.bodyExcerpt || 'Tệp đính kèm') : 'Bắt đầu trò chuyện'}</small></span>
        <span className={s.meta}>{last && <time>{day(last.createdAt)==='Hôm nay' ? clock(last.createdAt) : new Date(last.createdAt).toLocaleDateString('vi-VN',{month:'numeric',day:'numeric'})}</time>}
        {item.unreadCount > 0 && <b aria-label={item.unreadCount+' chưa đọc'}>{item.unreadCount}</b>}</span>
      </Link>;
    })}</nav>
    {inbox?.page.nextCursor && <button type="button" disabled={paging} onClick={() => void moreConversations()}>Xem thêm cuộc trò chuyện</button>}
    </aside>
    {!chat && <section className={s.empty}><span><Icon name="chat"/></span>
      {id ? error ? <><p role="alert">{error}</p><Link href="/messages">Về hộp thư</Link><button onClick={() => void reload(true)}>Thử lại</button></> : <p>Đang tải…</p> :
        <><h2>Cuộc trò chuyện của bạn</h2><p>Chọn một cuộc trò chuyện hoặc bắt đầu nhắn tin với bạn bè.</p>
        <button className={s.start} disabled={!me || pickerBusy} onClick={() => void loadFriends()}>Soạn tin nhắn</button></>}
    </section>}
    {chat && <section className={s.thread} aria-label="Cuộc trò chuyện">
      <div className={s.top}>
      <Link className={s.back} href="/messages" aria-label="Về hộp thư">‹</Link>
      <Portrait conversation={chat} me={me}/>
      <div className={s.person}><h2>{title(chat, me)}</h2>
      {chat.kind === 'group' && <small>{chat.members.length} thành viên</small>}
      {chat.kind === 'direct' && peer && online[peer.id] && <p>{peer.displayName} đang online</p>}
      </div>
      {chat.kind === 'direct' && peer?.username && <Link className={s.profile} href={'/u/'+peer.username}>Hồ sơ</Link>}
      </div>
      {me && chat.kind === 'group' && <GroupControls me={me} chat={chat} onChanged={() => void reload()}
        membersOpen={membersOpen} onMembersToggle={setMembersOpen} />}
      {error && <p role="alert">{error}</p>}
      <div className={s.timeline} ref={timeline} onScroll={e => {
        const node = e.currentTarget;
        follow.current = node.scrollHeight-node.scrollTop-node.clientHeight < 72;
      }}>
      {history?.page.nextCursor && <button disabled={paging} onClick={() => void older()}>Tải tin nhắn cũ</button>}
      {history?.data.length === 0 && <p>Chưa có tin nhắn.</p>}
      <ol>{messages.map((message,index) => {
        const mine = message.sender.id === me;
        return <li key={message.id} className={mine ? s.mine : s.theirs}>
          {(!index || day(message.createdAt) !== day(messages[index-1].createdAt)) && <div className={s.day}>{day(message.createdAt)}</div>}
          <div className={s.line}>
            {!mine && <Avatar person={message.sender}/>}
            <div className={s.content}>
              {!mine && chat.kind==='group' && <strong>{message.sender.displayName}</strong>}
              {message.replyTo && <blockquote>{message.replyTo.bodyExcerpt || 'Tệp đính kèm'}</blockquote>}
              {message.media && <div className={s.media}>
                {message.media.mimeType.startsWith('video/') ? <video controls preload="metadata" src={message.media.url}/> :
                  <img alt="Ảnh đính kèm" src={message.media.url} onLoad={() => {
                    if (timeline.current && follow.current) timeline.current.scrollTop = timeline.current.scrollHeight;
                  }}/>}
                <a href={message.media.url} target="_blank" rel="noreferrer">Xem tệp đính kèm</a>
              </div>}
              {message.body && <p className={s.bubble}>{message.body}</p>}
              <div className={s.tools}>
                <time dateTime={message.createdAt}>{clock(message.createdAt)}</time>
                {mine && receipts.some(receipt => receipt.userId !== me && BigInt(receipt.seq) >= BigInt(message.seq)) && <span>Đã xem</span>}
                {chat.canSend && <button type="button" disabled={busy} onClick={() => {setReply(message);editor.current?.focus();}}>Trả lời</button>}
                <ReportButton kind="message" id={message.id} />
              </div>
            </div>
          </div>
        </li>;
      })}</ol>
      </div>
      <div className={s.typing} role="status">
        {chat.members.filter(member => typingPeers.includes(member.user.id)).map(member =>
          <span key={member.user.id}>{member.user.displayName} đang nhập…</span>)}
      </div>
      {chat.canSend ? <form className={s.compose} onSubmit={send}>
        {reply && <p>Đang trả lời {reply.sender.displayName}{reply.body ? ' · ' + reply.body.slice(0, 80) : ''}
          {' '}<button type="button" disabled={busy} onClick={() => setReply(null)}>Hủy trả lời</button></p>}
        {file && <p>{file.name} <button type="button" disabled={busy} onClick={() => {setFile(null);if(fileInput.current) fileInput.current.value='';}}>Gỡ tệp</button></p>}
        <div className={s.entry}>
        <input ref={fileInput} hidden id="message-media" type="file" disabled={busy} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
          onChange={event => setFile(event.target.files?.[0] ?? null)} />
        <button type="button" aria-label="Ảnh hoặc video" title="Ảnh hoặc video" disabled={busy} onClick={() => fileInput.current?.click()}>
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="2"/><path d="m4 19 5-5 3 3 5-6 4 5"/></svg>
        </button>
        <textarea ref={editor} id="message-body" aria-label="Nội dung tin nhắn" placeholder="Nhập tin nhắn…" rows={1} value={body} maxLength={4000} disabled={busy}
          onKeyDown={e => {
            if (e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer:fine)').matches) {
              e.preventDefault(); e.currentTarget.form?.requestSubmit();
            }
          }}
          onChange={e => { setBody(e.target.value); announceTyping(Boolean(e.target.value.trim())); }}
          onBlur={() => announceTyping(false)} />
        <button className={s.send} aria-label={busy ? 'Đang gửi…' : 'Gửi'} disabled={busy || (!body.trim() && !file)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M3 3l19 9-19 9 4-9zM7 12h15"/></svg>
        </button></div>
      </form> : <p>Bạn hiện không có quyền gửi tin nhắn trong cuộc trò chuyện này.</p>}
    </section>}
  </main></div>;
}
