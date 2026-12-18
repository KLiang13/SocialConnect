'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import PostCard, { type Post } from '../posts/card';

import { Community, Avatar, Icon } from '../../components/community/Community';
import s from '../../components/community/community.module.css';

type Hit = { kind: 'user'; item: { id: string; username: string; displayName: string; avatarMediaId?: string | null } } |
  { kind: 'post'; item: Post } |
  { kind: 'group' | 'page'; item: { id: string; name: string } };
type Page = { data: Hit[]; page: { nextCursor: string | null } };

function Discover() {
  const [view, setView] = useState<'ranked' | 'latest' | 'pages'>('ranked');
  const [entries, setEntries] = useState<{id:string; name:string; slug:string}[]>();
  const [posts, setPosts] = useState<Post[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false); setPosts(undefined); setEntries(undefined);
    async function load() {
      if (view === 'pages') {
        const result = await request<{data:NonNullable<typeof entries>}>('/pages?limit=8');
        if (active) setEntries(result.data);
      } else {
        const result = await request<{data:Post[]}>('/feed?mode=' + view + '&limit=8');
        if (active) setPosts(result.data);
      }
    }
    load().catch(e => {
      if (!active) return;
      if (e instanceof ApiError && e.status === 401) window.location.replace('/login');
      else setFailed(true);
    });
    return () => { active = false; };
  }, [view, retry]);
  return <>
    <div className={s.tabs}>
      {([['ranked','Dành cho bạn'],['latest','Mới nhất'],['pages','Trang']] as const).map(([key,label]) =>
        <button key={key} aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>)}
    </div>
    {failed ? <button onClick={() => setRetry(n => n+1)}>Thử tải lại</button> :
      view === 'pages' ? entries && <>
        {entries.map(entry => <Link className={s.mini} key={entry.id} href={'/pages/'+entry.id}>
          <span className={s.tile}><Icon name="book"/></span><span>{entry.name}<small>@{entry.slug}</small></span>
        </Link>)}
        <Link className={s.more} href="/pages">Xem tất cả Trang →</Link>
      </> : posts && <>
        {posts.map(post => <div className={s.story} key={post.id}>
          <Avatar person={post.actor.kind === 'user' ? post.actor.user : {displayName:post.actor.page.name}}/>
          <div><PostCard post={post}/>
          <Link className={s.more} href={'/posts/'+post.id}>Xem bài viết →</Link></div>
        </div>)}
        {posts.length === 0 && <div className={s.empty}><Icon name="compass"/>Chưa có bài viết trong bảng tin.
          <Link href="/groups">Tìm nhóm để tham gia →</Link></div>}
      </>}
    {!failed && !entries && !posts && <p role="status">Đang tải…</p>}
  </>;
}

export default function Search() {
  const [term, setTerm] = useState('');
  const [type, setType] = useState('user');
  const [query, setQuery] = useState<{ term: string; type: string } | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const generation = useRef(0);
  const [auto, setAuto] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const q = params.get('q')?.trim() ?? '';
    const kind = params.get('type') ?? 'user';
    if (q.length >= 2 && q.length <= 80 && ['user','post','group','page'].includes(kind)) {
      setTerm(q); setType(kind); setAuto(true);
    }
    return () => { generation.current++; };
  }, []);

  useEffect(() => {
    if (!auto || term.trim().length < 2) return;
    const timer = setTimeout(() => search(), 400);
    return () => clearTimeout(timer);
  }, [term, type, auto]);

  function change(value: string, kind: string) {
    generation.current++;
    setPage(null); setQuery(null); setBusy(false); setError('');
    setTerm(value); setType(kind); setAuto(true);
    window.history.replaceState(window.history.state, '', '/search');
  }

  async function fetchPage(q: { term: string; type: string }, cursor?: string) {
    const current = ++generation.current;
    setBusy(true); setError('');
    try {
      const params = new URLSearchParams({ q: q.term, type: q.type });
      if (cursor) params.set('cursor', cursor);
      const result = await request<Page>('/search?' + params);
      if (current !== generation.current) return;
      setPage(previous => cursor && previous ? { ...result, data: [...previous.data, ...result.data] } : result);
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      if (e instanceof ApiError && e.status === 410) setPage(null);
      setError(e instanceof Error ? e.message : 'Không thể tìm kiếm.');
    } finally { if (current === generation.current) setBusy(false); }
  }

  function search(e?: FormEvent) {
    e?.preventDefault();
    setAuto(false);
    if (term.trim().length < 2) { setError('Nhập ít nhất 2 ký tự.'); return; }
    window.history.replaceState(window.history.state, '', '/search?' + new URLSearchParams({q:term.trim(),type}));
    const q = { term: term.trim(), type };
    setQuery(q); setPage(null);
    void fetchPage(q);
  }

  return <Community>
    <h1>Khám phá</h1>
    <form className={s.form} onSubmit={search}>
      <label className={s.field}><Icon name="search"/><input aria-label="Từ khóa" placeholder="Tìm kiếm trên PTIT Social" type="search" value={term}
        onChange={e => change(e.target.value,type)} minLength={2} maxLength={80} required /></label>
      <select aria-label="Loại kết quả" value={type} onChange={e => change(term,e.target.value)}>
        <option value="user">Người dùng</option><option value="post">Bài viết</option>
        <option value="group">Nhóm</option><option value="page">Trang</option>
      </select>
      <button className={s.primary} type="submit" disabled={busy}>Tìm kiếm</button>
    </form>
    {!query && !error && (!term ? <Discover/> : term.trim().length < 2 && <p>Nhập ít nhất 2 ký tự để tìm kiếm.</p>)}
    {busy && <p role="status">Đang tìm…</p>}
    {error && <p role="alert">{error} {query && <button onClick={() => search()}>Tìm lại</button>}</p>}
    {page?.data.length === 0 && <p>Không tìm thấy kết quả.</p>}
    <ul className={s.list}>{page?.data.map(hit => <li className={hit.kind === 'post' ? s.result : s.row} key={hit.item.id}>
      {hit.kind === 'user' ? <Link className={s.mini} href={'/u/' + hit.item.username}><Avatar person={hit.item}/><span>{hit.item.displayName}<small>@{hit.item.username}</small></span></Link>
        : hit.kind === 'post' ? <><PostCard post={hit.item}/><Link href={'/posts/' + hit.item.id}>Mở bài viết</Link></>
        : <Link href={(hit.kind === 'group' ? '/groups/' : '/pages/') + encodeURIComponent(hit.item.id)}>{hit.item.name}</Link>}
    </li>)}</ul>
    {page?.page.nextCursor && query && <button type="button" disabled={busy}
      onClick={() => void fetchPage(query, page.page.nextCursor!)}>Xem thêm kết quả</button>}
  </Community>;
}
