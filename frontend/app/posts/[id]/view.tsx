'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Bookmark, Edit03, MessageCircle01, Share07, Trash01 } from '@untitledui/icons';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Button } from '@/components/base/buttons/button';
import { NativeSelect } from '@/components/base/select/select-native';
import { TextArea } from '@/components/base/textarea/textarea';
import { ApiError, request } from '../../identity/api';
import { useLiveAccess } from '../../identity/live';
import ReportButton from '../../reports/report-button';
import PostCard, { type Post } from '../card';
import ShareDialog from '../share-dialog';
import Comments, { ReactionPicker } from './comments';
import MediaStage from './stage';

export default function PostView({ id, embedded = false }: { id: string; embedded?: boolean }) {
  const path = '/posts/' + encodeURIComponent(id);
  const [post, setPost] = useState<Post | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const [sharing, setSharing] = useState(false);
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

  const panel = 'flex flex-col gap-4 rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary';
  const report = post?.permissions.canReport && <ReportButton kind="post" id={post.id} />;
  const controls = post && <>
      <div className="flex flex-wrap items-center gap-1 border-y border-secondary py-1">
        {post.permissions.canReact && <ReactionPicker current={post.myReaction} counts={post.reactionCounts} disabled={busy} iconOnly
          change={kind => void act(async () => {
            setPost((await request<{ data: Post }>(path + '/reaction', kind ? 'PUT' : 'DELETE', kind ? { kind } : undefined)).data);
          })} />}
        <span className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-tertiary"><MessageCircle01 aria-hidden="true" className="size-5" /><span className="sr-only">Bình luận</span>{post.commentCount ?? 0}</span>
        {post.permissions.canShare && <button type="button" aria-label="Chia sẻ" disabled={busy} onClick={() => setSharing(true)}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold text-tertiary outline-focus-ring transition hover:bg-secondary focus-visible:outline-2 disabled:opacity-50"><Share07 aria-hidden="true" className="size-5" />{post.shareCount ?? 0}</button>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {post.permissions.canSave && <Button size="sm" color="secondary" isDisabled={busy} onPress={() => void act(async () => {
          await request(path + '/save', post.saved ? 'DELETE' : 'PUT');
          setPost((await request<{ data: Post }>(path)).data);
        })}aria-label={post.saved ? 'Bỏ lưu' : 'Lưu bài viết'} iconLeading={Bookmark} />}
        {post.permissions.canEdit &&
          <Button size="sm" color="secondary" isDisabled={busy} onPress={() => setEditing(!editing)}aria-label={editing ? 'Hủy sửa' : 'Chỉnh sửa'} iconLeading={Edit03} />}
        {post.permissions.canDelete &&
          <Button size="sm" color="secondary-destructive" isDisabled={busy} onPress={() => setConfirmDelete(true)} aria-label="Xóa bài viết" iconLeading={Trash01} />}
      </div>
      {sharing && post.permissions.canShare && <ShareDialog postId={post.id} onClose={() => { setSharing(false); reload(); }} />}
      {editing && post.permissions.canEdit && <form className={panel} onSubmit={edit}>
        <TextArea label="Nội dung" id="post-edit-body" name="body" defaultValue={post.body} maxLength={5000} />
        {post.audience !== 'group' && post.actor.kind === 'user' && <NativeSelect label="Đối tượng xem" name="audience" defaultValue={post.audience}
          options={[{ label: 'Công khai', value: 'public' }, { label: 'Bạn bè', value: 'friends' }, { label: 'Chỉ mình tôi', value: 'only_me' }]} />}
        <Button type="submit" className="self-start" isDisabled={busy}>Lưu thay đổi</Button>
      </form>}
      {confirmDelete && post.permissions.canDelete && <div className="flex flex-wrap items-center gap-3 rounded-xl bg-error-primary p-4 ring-1 ring-error_subtle ring-inset">
        <p className="flex-1 text-md font-medium text-error-primary">Xóa bài viết này?</p>
        <Button size="sm" color="primary-destructive" isDisabled={busy} onPress={() => void act(async () => {
          await request(path, 'DELETE'); window.location.assign('/');
        })}>Xác nhận xóa</Button>
        <Button size="sm" color="secondary" isDisabled={busy} onPress={() => setConfirmDelete(false)}>Hủy</Button>
      </div>}
  </>;

  // Trang riêng của bài có ảnh/video: sân khấu tối bên trái, panel chi tiết + bình luận bên phải (xếp dọc trên điện thoại).
  if (!embedded && post && post.media.length > 0) return <div className="flex flex-col bg-primary lg:h-[calc(100dvh-4rem)] lg:flex-row">
    <MediaStage items={post.media} />
    <aside aria-label="Chi tiết bài viết" className="flex min-h-0 w-full flex-col border-secondary lg:w-96 lg:shrink-0 lg:border-l xl:w-[26rem]">
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 lg:overflow-y-auto">
        {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
        <PostCard post={post} hideMedia flat />
        {report}
        {controls}
        <Comments path={path} allowed={post.permissions.canComment} embedded />
      </div>
    </aside>
  </div>;

  return <div className={embedded ? 'flex flex-col gap-4 p-4' : 'mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10'}>
    {!embedded && <header className="flex flex-col items-start gap-3">
      <Button href="/" size="sm" color="link-gray" iconLeading={ArrowLeft}>Về trang chủ</Button>
      <h1 className="text-display-xs font-semibold text-primary">Bài viết</h1>
    </header>}
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {!post && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải…" /></div>}
    {post && <>
      <PostCard post={post} />
      {report}
      {controls}
      <Comments path={path} allowed={post.permissions.canComment} embedded={embedded} />
    </>}
  </div>;
}
