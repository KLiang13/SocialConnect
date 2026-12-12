'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { request } from '../../identity/api';
import ReportButton from '../../reports/report-button';

type Comment = {
  id: string;
  author: { displayName: string } | null;
  body: string | null;
  deleted: boolean;
  version: number;
  myReaction: string | null;
  reactionCounts: Record<string, number>;
  replyCount: number;
  permissions: { canEdit: boolean; canDelete: boolean; canReact: boolean; canReply: boolean; canReport: boolean };
};

type CommentPage = { data: Comment[]; page: { nextCursor: string | null } };

export const reactions = [
  ['like', 'Thích'], ['love', 'Yêu thích'], ['care', 'Thương thương'],
  ['haha', 'Haha'], ['wow', 'Wow'], ['sad', 'Buồn'], ['angry', 'Phẫn nộ'],
];

export function ReactionPicker({ current, counts, disabled, change }: {
  current: string | null; counts: Record<string, number>; disabled?: boolean; change: (value: string) => void;
}) {
  return <label className="reaction-picker">Cảm xúc
    <select aria-label="Cảm xúc" value={current ?? ''} disabled={disabled} onChange={e => change(e.target.value)}>
      <option value="">{current ? 'Bỏ cảm xúc' : 'Chọn cảm xúc'}</option>
      {reactions.map(([key, label]) => <option key={key} value={key}>{label}{counts[key] ? ' (' + counts[key] + ')' : ''}</option>)}
    </select>
  </label>;
}

function CommentForm({ label, action, busy }: {
  label: string; action: (body: string, key: string) => Promise<void>; busy: boolean;
}) {
  const previous = useRef<{ body: string; key: string } | null>(null);
  const [body, setBody] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const normalized = body.trim();
    if (!normalized) return;
    const key = previous.current?.body === normalized ? previous.current.key : crypto.randomUUID();
    previous.current = { body: normalized, key };
    try {
      await action(normalized, key);
      setBody('');
      previous.current = null;
    } catch { /* Parent renders the server error and preserves the draft. */ }
  }
  return <form className="identity-form" onSubmit={e => void submit(e)}>
    <label>{label}<textarea value={body} onChange={e => setBody(e.target.value)} maxLength={2000} required /></label>
    <button type="submit" disabled={busy || !body.trim()}>Gửi</button>
  </form>;
}

function CommentRow({ comment, post, refresh, update, nested = false }: {
  comment: Comment; post: string; refresh: () => Promise<void>; update: (item: Comment) => void; nested?: boolean;
}) {
  const [showReplies, setShowReplies] = useState(false);
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [children, setChildren] = useState<CommentPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const url = '/comments/' + comment.id;
  const { permissions } = comment;

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Thao tác thất bại.'); throw e; }
    finally { setBusy(false); }
  }

  async function reload() {
    await refresh();
    if (showReplies) setChildren(await request<CommentPage>(url + '/replies'));
  }

  function edit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = String(new FormData(e.currentTarget).get('body') ?? '').trim();
    void run(async () => {
      const result = await request<{ data: Comment }>(url, 'PATCH', { body, version: comment.version });
      update(result.data); setEditing(false);
    }).catch(() => {});
  }

  return <li className={nested ? 'comment-reply' : ''}>
    {comment.deleted ? <p>Bình luận đã bị xóa</p> : <><strong>{comment.author?.displayName}</strong><p className="post-body">{comment.body}</p></>}
    {comment.permissions.canReport && <ReportButton kind="comment" id={comment.id} />}
    {error && <p role="alert">{error}</p>}
    <div className="edge-controls">
      {permissions.canReact && <ReactionPicker current={comment.myReaction} counts={comment.reactionCounts} disabled={busy}
        change={kind => void run(async () => update((await request<{ data: Comment }>(url + '/reaction',
          kind ? 'PUT' : 'DELETE', kind ? { kind } : undefined)).data)).catch(() => {})} />}
      {permissions.canReply && <button type="button" disabled={busy} onClick={() => setReplying(!replying)}>Trả lời</button>}
      {permissions.canEdit && <button type="button" disabled={busy} onClick={() => setEditing(!editing)}>Sửa bình luận</button>}
      {permissions.canDelete && <button type="button" disabled={busy} onClick={() => {
        if (!window.confirm('Xóa bình luận này?')) return;
        void run(async () => { await request(url, 'DELETE'); await refresh(); }).catch(() => {});
      }}>Xóa bình luận</button>}
      {!nested && comment.replyCount > 0 && <button type="button" disabled={busy} onClick={() => {
        if (showReplies) { setShowReplies(false); return; }
        void run(async () => { setChildren(await request<CommentPage>(url + '/replies')); setShowReplies(true); }).catch(() => {});
      }}>{showReplies ? 'Ẩn trả lời' : 'Xem trả lời (' + comment.replyCount + ')'}</button>}
    </div>
    {editing && <form className="identity-form" onSubmit={edit}>
      <label>Sửa nội dung<textarea name="body" defaultValue={comment.body ?? ''} maxLength={2000} required/></label>
      <button disabled={busy} type="submit">Lưu bình luận</button>
    </form>}
    {replying && <CommentForm label="Nội dung trả lời" busy={busy} action={(body, key) => run(async () => {
      await request(post + '/comments', 'POST', { body, parentCommentId: comment.id }, { 'Idempotency-Key': key });
      setReplying(false); await reload();
    })}/>}
    {showReplies && children && <>
      <ul className="edge-list">{children.data.map(child => <CommentRow key={child.id} comment={child} post={post} nested
        refresh={reload} update={item => setChildren(old => old && ({ ...old, data: old.data.map(i => i.id === item.id ? item : i) }))} />)}</ul>
      {children.page.nextCursor && <button type="button" disabled={busy} onClick={() => void run(async () => {
        const next = await request<CommentPage>(url + '/replies?cursor=' + encodeURIComponent(children.page.nextCursor!));
        setChildren({ ...next, data: [...children.data, ...next.data] });
      }).catch(() => {})}>Xem thêm trả lời</button>}
    </>}
  </li>;
}

export default function Comments({ path, allowed }: { path: string; allowed: boolean }) {
  const [page, setPage] = useState<CommentPage | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() { setPage(await request<CommentPage>(path + '/comments')); }
  useEffect(() => {
    let active = true;
    request<CommentPage>(path + '/comments').then(value => { if (active) setPage(value); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [path]);

  return <section>
    <h2>Bình luận</h2>
    {error && <p role="alert">{error}</p>}
    {!page && !error && <p role="status">Đang tải bình luận…</p>}
    {allowed && <CommentForm label="Nội dung bình luận" busy={busy} action={async (body, key) => {
      setBusy(true); setError('');
      try { await request(path + '/comments', 'POST', { body }, { 'Idempotency-Key': key }); await refresh(); }
      catch (e) { setError(e instanceof Error ? e.message : 'Không thể bình luận.'); throw e; }
      finally { setBusy(false); }
    }}/>}
    {page && <ul className="edge-list">{page.data.map(item => <CommentRow key={item.id} comment={item} post={path} refresh={refresh}
      update={updated => setPage(old => old && ({ ...old, data: old.data.map(value => value.id === updated.id ? updated : value) }))} />)}</ul>}
    {page?.page.nextCursor && <button type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const next = await request<CommentPage>(path + '/comments?cursor=' + encodeURIComponent(page.page.nextCursor!));
        setPage({ ...next, data: [...page.data, ...next.data] });
      } catch (e) { setError(e instanceof Error ? e.message : 'Không thể tải thêm.'); }
      finally { setBusy(false); }
    }}>Xem thêm bình luận</button>}
  </section>;
}
