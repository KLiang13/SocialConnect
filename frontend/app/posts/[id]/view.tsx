'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../../identity/api';
import { useLiveAccess } from '../../identity/live';
import PostCard, { type Post } from '../card';
import Comments, { ReactionPicker } from './comments';
import ReportButton from '../../reports/report-button';

export default function PostView({ id }: { id: string }) {
  const path = '/posts/' + encodeURIComponent(id);
  const [post, setPost] = useState<Post | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const [sharing, setSharing] = useState(false);
  const intent = useRef<{ body: string; key: string } | null>(null);
  const generation = useRef(0);

  const reload = useCallback((clear = false) => {
    const current = ++generation.current;
    if (clear) setPost(null);
    request<{ data: Post }>(path).then(r => {
      if (current === generation.current) {
        setPost(r.data); setError('');
        if (!r.data.permissions.canEdit) setEditing(false);
        if (!r.data.permissions.canDelete) setConfirmDelete(false);
        if (!r.data.permissions.canShare) setSharing(false);
      }
    }).catch(e => {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setPost(null);
      setError(e instanceof Error ? e.message : 'Không thể tải bài viết.');
    });
  }, [path]);
  useEffect(() => { reload(); return () => { generation.current++; }; }, [reload]);
  useLiveAccess(event => {
    if (event === 'access.changed' || event === 'refresh') reload(event === 'access.changed');
  });

  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Thao tác thất bại.'); }
    finally { setBusy(false); }
  }

  function edit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!post) return;
    const form = Object.fromEntries(new FormData(e.currentTarget));
    void act(async () => {
      setPost((await request<{ data: Post }>(path, 'PATCH', { ...form, version: post.version })).data);
      setEditing(false);
    });
  }

  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>Bài viết</h1>
    {error && <p role="alert">{error}</p>}
    {!post && !error && <p role="status">Đang tải…</p>}
    {post && <>
      <PostCard post={post} />
      {post.permissions.canReport && <ReportButton kind="post" id={post.id} />}
      <div className="edge-controls">
        {post.permissions.canReact && <ReactionPicker current={post.myReaction} counts={post.reactionCounts} disabled={busy}
          change={kind => void act(async () => {
            setPost((await request<{ data: Post }>(path + '/reaction', kind ? 'PUT' : 'DELETE', kind ? { kind } : undefined)).data);
          })} />}
        {post.permissions.canShare && <button type="button" disabled={busy} onClick={() => setSharing(!sharing)}>Chia sẻ</button>}
        {post.permissions.canSave && <button type="button" disabled={busy} onClick={() => void act(async () => {
          await request(path + '/save', post.saved ? 'DELETE' : 'PUT');
          setPost((await request<{ data: Post }>(path)).data);
        })}>{post.saved ? 'Bỏ lưu' : 'Lưu bài viết'}</button>}
        {post.permissions.canEdit &&
          <button type="button" disabled={busy} onClick={() => setEditing(!editing)}>{editing ? 'Hủy sửa' : 'Chỉnh sửa'}</button>}
        {post.permissions.canDelete &&
          <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>Xóa bài viết</button>}
      </div>
      {sharing && <form className="identity-form" onSubmit={e => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const input = { body: String(fields.get('caption') ?? '').trim(), audience: String(fields.get('audience')), originalPostId: post.id };
        const body = JSON.stringify(input);
        const key = intent.current?.body === body ? intent.current.key : crypto.randomUUID();
        intent.current = { body, key };
        void act(async () => {
          const result = await request<{ data: Post }>('/posts', 'POST', input, { 'Idempotency-Key': key });
          window.location.assign('/posts/' + result.data.id);
        });
      }}>
        <label>Chú thích<textarea name="caption" maxLength={5000} /></label>
        <label>Đối tượng xem bài chia sẻ<select name="audience" defaultValue="friends">
          <option value="friends">Bạn bè</option><option value="public">Công khai</option>
        </select></label>
        <button type="submit" disabled={busy}>Đăng bài chia sẻ</button>
      </form>}
      {editing && post.permissions.canEdit && <form className="identity-form" onSubmit={edit}>
        <label htmlFor="post-edit-body">Nội dung</label>
        <textarea id="post-edit-body" name="body" defaultValue={post.body} maxLength={5000} />
        {post.audience !== 'group' && post.actor.kind === 'user' && <label>Đối tượng xem<select name="audience" defaultValue={post.audience}>
          <option value="public">Công khai</option><option value="friends">Bạn bè</option><option value="only_me">Chỉ mình tôi</option>
        </select></label>}
        <button type="submit" disabled={busy}>Lưu thay đổi</button>
      </form>}
      {confirmDelete && post.permissions.canDelete && <div className="edge-controls">
        <p>Xóa bài viết này?</p>
        <button type="button" disabled={busy} onClick={() => void act(async () => {
          await request(path, 'DELETE'); window.location.assign('/');
        })}>Xác nhận xóa</button>
        <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>Hủy</button>
      </div>}
      <Comments path={path} allowed={post.permissions.canComment} />
    </>}
  </section></main>;
}
