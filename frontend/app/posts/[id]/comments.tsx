'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CornerUpLeft, Edit03, Send01, ThumbsUp, Trash01 } from '@untitledui/icons';
import { Button } from '@/components/base/buttons/button';
import { TextArea } from '@/components/base/textarea/textarea';
import { Avatar } from '@/components/base/avatar/avatar';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
import { relativeTime } from '@/utils/relative-time';
import { request } from '../../identity/api';
import ReportButton from '../../reports/report-button';

type Comment = {
  id: string;
  createdAt: string;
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

/** Nút Thích dạng icon (chỉ có cảm xúc "Thích"); `change('')` nghĩa là bỏ cảm xúc. */
export function ReactionPicker({ current, counts, disabled, change, iconOnly = false }: {
  current: string | null; counts: Record<string, number>; disabled?: boolean; change: (value: string) => void; iconOnly?: boolean;
}) {
  const liked = current !== null;
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return <button type="button" aria-pressed={liked} aria-label={liked ? 'Bỏ thích' : 'Thích'} disabled={disabled} onClick={() => change(liked ? '' : 'like')}
    className={cx('inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold outline-focus-ring transition hover:bg-secondary focus-visible:outline-2 disabled:opacity-50',
      liked ? 'text-brand-secondary' : 'text-tertiary')}>
    <ThumbsUp aria-hidden="true" className="size-5" />{!iconOnly && 'Thích'}{total > 0 && <span>{total}</span>}
  </button>;
}

/** Ô nhập bình luận/trả lời một dòng: viết ở trường, gửi bằng icon hoặc Enter (Shift+Enter xuống dòng). */
function CommentForm({ label, placeholder = 'Viết bình luận…', action, busy, autoFocus = false }: {
  label: string; placeholder?: string; action: (body: string, key: string) => Promise<void>; busy: boolean; autoFocus?: boolean;
}) {
  const previous = useRef<{ body: string; key: string } | null>(null);
  const [body, setBody] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const normalized = body.trim();
    if (!normalized || busy) return;
    const key = previous.current?.body === normalized ? previous.current.key : crypto.randomUUID();
    previous.current = { body: normalized, key };
    try {
      await action(normalized, key);
      setBody('');
      previous.current = null;
    } catch { /* Parent renders the server error and preserves the draft. */ }
  }
  return <form onSubmit={e => void submit(e)} className="flex items-end gap-2 rounded-2xl bg-secondary py-2 pr-2 pl-4">
    <textarea aria-label={label} rows={1} maxLength={2000} value={body} autoFocus={autoFocus} onChange={e => setBody(e.target.value)} placeholder={placeholder}
      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
      className="max-h-32 min-h-6 flex-1 resize-none bg-transparent text-md text-primary outline-hidden placeholder:text-placeholder" />
    <button type="submit" aria-label="Gửi" disabled={busy || !body.trim()}
      className="flex size-9 shrink-0 items-center justify-center rounded-full text-fg-brand-primary outline-focus-ring hover:bg-primary focus-visible:outline-2 disabled:opacity-40"><Send01 aria-hidden="true" className="size-5" /></button>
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

  const name = comment.author?.displayName ?? '';
  const total = Object.values(comment.reactionCounts).reduce((sum, value) => sum + value, 0);
  const text = 'cursor-pointer font-semibold hover:underline disabled:opacity-50';
  const iconButton = 'inline-flex size-7 items-center justify-center rounded-full outline-focus-ring transition hover:bg-secondary focus-visible:outline-2 disabled:opacity-50';
  return <li className={cx('flex gap-2 py-2', nested && 'ml-10')}>
    <Avatar size="sm" initials={comment.deleted ? undefined : initials(name)} alt={name} className={nested ? 'size-6!' : undefined} />
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      {comment.deleted ? <p className="py-1 text-sm text-tertiary italic">Bình luận đã bị xóa</p> : <div className="relative flex max-w-full flex-col self-start rounded-2xl bg-secondary px-3 py-2">
        <strong className="text-sm font-semibold text-primary">{name}</strong>
        <p className="text-md break-words whitespace-pre-wrap text-primary">{comment.body}</p>
      </div>}
      {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-xs text-tertiary">
        <time dateTime={comment.createdAt} title={new Date(comment.createdAt).toLocaleString('vi-VN')}>{relativeTime(comment.createdAt)}</time>
        {permissions.canReact && <button type="button" aria-label={comment.myReaction ? 'Bỏ thích' : 'Thích'} aria-pressed={comment.myReaction !== null} disabled={busy}
          onClick={() => void run(async () => update((await request<{ data: Comment }>(url + '/reaction',
            comment.myReaction ? 'DELETE' : 'PUT', comment.myReaction ? undefined : { kind: 'like' })).data)).catch(() => {})}
          className={cx('inline-flex items-center gap-1 rounded-full outline-focus-ring focus-visible:outline-2', text, comment.myReaction ? 'text-brand-secondary' : '')}>
          <ThumbsUp aria-hidden="true" className="size-4" />{total > 0 && <span>{total}</span>}</button>}
        {permissions.canReply && <button type="button" aria-label="Trả lời" title="Trả lời" disabled={busy} className={iconButton} onClick={() => setReplying(!replying)}><CornerUpLeft aria-hidden="true" className="size-4" /></button>}
        {permissions.canEdit && <button type="button" aria-label="Sửa bình luận" title="Sửa bình luận" disabled={busy} className={iconButton} onClick={() => setEditing(!editing)}><Edit03 aria-hidden="true" className="size-4" /></button>}
        {permissions.canDelete && <button type="button" aria-label="Xóa bình luận" title="Xóa bình luận" disabled={busy} className={cx(iconButton, 'text-fg-error-secondary')} onClick={() => {
          if (!window.confirm('Xóa bình luận này?')) return;
          void run(async () => { await request(url, 'DELETE'); await refresh(); }).catch(() => {});
        }}><Trash01 aria-hidden="true" className="size-4" /></button>}
        {comment.permissions.canReport && <ReportButton kind="comment" id={comment.id} />}
      </div>
      {editing && <form className="flex flex-col items-start gap-3" onSubmit={edit}>
        <TextArea label="Sửa nội dung" name="body" defaultValue={comment.body ?? ''} maxLength={2000} isRequired hideRequiredIndicator />
        <Button isDisabled={busy} type="submit" size="sm">Lưu bình luận</Button>
      </form>}
      {replying && <CommentForm label="Nội dung trả lời" placeholder={'Trả lời ' + name + '…'} autoFocus busy={busy} action={(body, key) => run(async () => {
        await request(post + '/comments', 'POST', { body, parentCommentId: comment.id }, { 'Idempotency-Key': key });
        setReplying(false); await reload();
      })} />}
      {!nested && comment.replyCount > 0 && <button type="button" disabled={busy} className={cx('self-start px-2 text-xs text-tertiary', text)} onClick={() => {
        if (showReplies) { setShowReplies(false); return; }
        void run(async () => { setChildren(await request<CommentPage>(url + '/replies')); setShowReplies(true); }).catch(() => {});
      }}>{showReplies ? 'Ẩn trả lời' : 'Xem ' + comment.replyCount + ' câu trả lời'}</button>}
      {showReplies && children && <>
        <ul className="flex flex-col">{children.data.map(child => <CommentRow key={child.id} comment={child} post={post} nested
          refresh={reload} update={item => setChildren(old => old && ({ ...old, data: old.data.map(i => i.id === item.id ? item : i) }))} />)}</ul>
        {children.page.nextCursor && <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void run(async () => {
          const next = await request<CommentPage>(url + '/replies?cursor=' + encodeURIComponent(children.page.nextCursor!));
          setChildren({ ...next, data: [...children.data, ...next.data] });
        }).catch(() => {})}>Xem thêm trả lời</Button>}
      </>}
    </div>
  </li>;
}

export default function Comments({ path, allowed, embedded = false }: { path: string; allowed: boolean; embedded?: boolean }) {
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

  const submit = async (body: string, key: string) => {
    setBusy(true); setError('');
    try { await request(path + '/comments', 'POST', { body }, { 'Idempotency-Key': key }); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không thể bình luận.'); throw e; }
    finally { setBusy(false); }
  };

  // Trong popup, `contents` đưa danh sách và ô nhập ra làm con trực tiếp của PostView để ô nhập ghim được ở đáy.
  return <section className={embedded ? 'contents' : 'rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary flex flex-col gap-4'}>
    <h2 className={embedded ? 'sr-only' : 'text-lg font-semibold text-primary'}>Bình luận</h2>
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {!page && !error && <p role="status" className="text-sm text-tertiary">Đang tải bình luận…</p>}
    {allowed && !embedded && <CommentForm label="Nội dung bình luận" busy={busy} action={submit}/>}
    {page?.data.length === 0 && <div className="flex flex-col items-center gap-1 py-10 text-center"><p className="text-md font-semibold text-secondary">Chưa có bình luận nào</p><p className="text-sm text-tertiary">Hãy là người đầu tiên bình luận.</p></div>}
    {page && <ul className="flex flex-col">{page.data.map(item => <CommentRow key={item.id} comment={item} post={path} refresh={refresh}
      update={updated => setPage(old => old && ({ ...old, data: old.data.map(value => value.id === updated.id ? updated : value) }))} />)}</ul>}
    {page?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={async () => {
      setBusy(true);
      try {
        const next = await request<CommentPage>(path + '/comments?cursor=' + encodeURIComponent(page.page.nextCursor!));
        setPage({ ...next, data: [...page.data, ...next.data] });
      } catch (e) { setError(e instanceof Error ? e.message : 'Không thể tải thêm.'); }
      finally { setBusy(false); }
    }}>Xem thêm bình luận</Button>}
    {allowed && embedded && <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t border-secondary bg-primary px-4 py-3"><CommentForm label="Nội dung bình luận" busy={busy} action={submit} /></div>}
  </section>;
}
