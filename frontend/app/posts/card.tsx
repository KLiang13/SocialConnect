'use client';

import { useEffect, useState, type FC } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Globe01, Lock01, MessageCircle01, Share07, ThumbsUp, Users01 } from '@untitledui/icons';
import { Avatar } from '@/components/base/avatar/avatar';
import { Badge } from '@/components/base/badges/badges';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
import { relativeTime } from '@/utils/relative-time';
import { request } from '../identity/api';

export type Post = {
  id: string;
  actor: { kind: 'user'; user: { displayName: string; username: string } } | { kind: 'page'; page: { id: string; name: string } };
  group?: { id: string; name: string } | null;
  body: string;
  audience: string;
  media: { id: string; mimeType: string; url: string }[];
  version: number;
  createdAt?: string;
  myReaction: string | null;
  reactionCounts: Record<string, number>;
  commentCount?: number;
  shareCount?: number;
  original: { id: string; bodyExcerpt: string; actor: Post['actor'] } | null;
  saved: boolean;
  permissions: { canEdit: boolean; canDelete: boolean; canSave: boolean; canReact: boolean; canComment: boolean; canShare: boolean; canReport: boolean };
};

const audiences: Record<string, { label: string; icon: FC<{ className?: string }> }> = {
  public: { label: 'Công khai', icon: Globe01 },
  friends: { label: 'Bạn bè', icon: Users01 },
  only_me: { label: 'Chỉ mình tôi', icon: Lock01 },
  group: { label: 'Nhóm', icon: Users01 },
};
const actorName = (actor: Post['actor']) => actor.kind === 'user' ? actor.user.displayName : actor.page.name;
// Tải popup khi mở lần đầu; cũng tránh vòng import card → popup → view → card.
const PostDialog = dynamic(() => import('./post-dialog'));
const ShareDialog = dynamic(() => import('./share-dialog'));
const nameLink = 'font-semibold text-primary hover:underline';
const action = 'flex flex-1 items-center justify-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold text-tertiary transition hover:bg-secondary outline-focus-ring focus-visible:outline-2';

function Media({ items }: { items: Post['media'] }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, 4);
  const extra = items.length - shown.length;
  const cell = 'size-full bg-secondary object-cover';
  return <div className={cx('-mx-4 grid gap-0.5 sm:mx-0 sm:overflow-hidden sm:rounded-lg', shown.length > 1 && 'grid-cols-2')}>
    {shown.map((asset, index) => <div key={asset.id} className={cx('relative bg-secondary', shown.length === 1 ? 'max-h-[40rem]' : 'aspect-square', shown.length === 3 && index === 0 && 'col-span-2 aspect-video')}>
      {asset.mimeType.startsWith('video/')
        ? <video className={cx(cell, shown.length === 1 && 'max-h-[40rem] object-contain')} src={asset.url} controls preload="metadata" />
        : <img className={cx(cell, shown.length === 1 && 'max-h-[40rem] object-contain')} src={asset.url} alt="Ảnh đính kèm" />}
      {extra > 0 && index === shown.length - 1 && <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-display-xs font-semibold text-white">+{extra}</span>}
    </div>)}
  </div>;
}

/** Thẻ bài viết kiểu mạng xã hội. `open` bật thanh hành động khi thẻ là một mục trong danh sách. */
export default function PostCard({ post: initial, open = false, hideMedia = false, flat = false }: { post: Post; open?: boolean; hideMedia?: boolean; flat?: boolean }) {
  const [post, setPost] = useState(initial);
  useEffect(() => setPost(initial), [initial]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<'comment' | 'share' | null>(null);
  const audience = audiences[post.audience];
  const AudienceIcon = audience?.icon;
  const reactions = Object.values(post.reactionCounts).reduce((sum, value) => sum + value, 0);
  const liked = post.myReaction !== null;
  const permalink = '/posts/' + post.id;

  async function toggleLike() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await request<{ data: Post }>(permalink + '/reaction', liked ? 'DELETE' : 'PUT', liked ? undefined : { kind: 'like' });
      setPost(result.data);
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật cảm xúc.'); }
    finally { setBusy(false); }
  }

  async function closeDialog() {
    setDialog(null);
    // Popup có thể đã đổi cảm xúc, bình luận hoặc chia sẻ nên đồng bộ lại thẻ.
    try { setPost((await request<{ data: Post }>(permalink)).data); } catch { /* thẻ giữ dữ liệu cũ; lần tải sau sẽ đồng bộ */ }
  }

  return <article className={cx('flex flex-col gap-3', !flat && 'rounded-xl bg-primary px-4 pt-4 pb-2 shadow-xs ring-1 ring-secondary')}>
    <header className="flex items-center gap-3">
      <Avatar size="md" initials={initials(actorName(post.actor))} alt={actorName(post.actor)} />
      <div className="min-w-0 flex-1">
        <h2 className="text-sm leading-5">
          {post.actor.kind === 'user'
            ? <Link href={'/u/' + post.actor.user.username} className={nameLink}>{post.actor.user.displayName}</Link>
            : <Link href={'/pages/' + encodeURIComponent(post.actor.page.id)} className={nameLink}>{post.actor.page.name}</Link>}
          {post.group && <span className="text-tertiary"> ▸ <Link href={'/groups/' + encodeURIComponent(post.group.id)} className={nameLink}>{post.group.name}</Link></span>}
          {post.actor.kind === 'page' && <Badge type="pill-color" color="brand" size="sm" className="ml-2 align-middle">Trang</Badge>}
        </h2>
        <p className="flex items-center gap-1 text-xs text-tertiary">
          {post.createdAt && <time dateTime={post.createdAt} title={new Date(post.createdAt).toLocaleString('vi-VN')}>{relativeTime(post.createdAt)}</time>}
          {post.createdAt && audience && <span aria-hidden="true">·</span>}
          {audience && AudienceIcon && <span className="inline-flex items-center gap-1" title={audience.label}><AudienceIcon aria-hidden="true" className="size-3.5" /><span className="sr-only">{audience.label}</span></span>}
        </p>
      </div>
    </header>
    {post.body && <p className="text-md whitespace-pre-wrap text-primary">{post.body}</p>}
    {post.original && <blockquote className="rounded-lg bg-secondary p-3 ring-1 ring-secondary ring-inset">
      <Link href={'/posts/' + post.original.id} className={nameLink}>{actorName(post.original.actor)}</Link>
      <p className="mt-1 text-sm text-tertiary">{post.original.bodyExcerpt}</p>
    </blockquote>}
    {!hideMedia && <Media items={post.media} />}
    {!open && (reactions > 0 || (post.commentCount ?? 0) > 0 || (post.shareCount ?? 0) > 0) && <div className="flex items-center justify-between text-sm text-tertiary">
      <span className="inline-flex items-center gap-1.5">{reactions > 0 && <><span className="flex size-5 items-center justify-center rounded-full bg-brand-solid text-white"><ThumbsUp aria-hidden="true" className="size-3" /></span>{reactions}</>}</span>
      <span className="flex gap-3">
        {(post.commentCount ?? 0) > 0 && <button type="button" onClick={() => setDialog('comment')} className="hover:underline">{post.commentCount} bình luận</button>}
        {(post.shareCount ?? 0) > 0 && <span>{post.shareCount} lượt chia sẻ</span>}
      </span>
    </div>}
    {open && <div className="flex items-center gap-1 border-t border-secondary pt-1">
      <button type="button" aria-pressed={liked} disabled={busy || !post.permissions.canReact} onClick={() => void toggleLike()}
        aria-label={liked ? 'Bỏ thích' : 'Thích'} title="Thích" className={cx(action, liked && 'text-brand-secondary', 'disabled:opacity-50')}><ThumbsUp aria-hidden="true" className="size-5" />{reactions > 0 && <span className="tabular-nums">{reactions}</span>}</button>
      <button type="button" onClick={() => setDialog('comment')} aria-label="Bình luận" title="Bình luận" className={action}><MessageCircle01 aria-hidden="true" className="size-5" />{(post.commentCount ?? 0) > 0 && <span className="tabular-nums">{post.commentCount}</span>}</button>
      {post.permissions.canShare && <button type="button" onClick={() => setDialog('share')} aria-label="Chia sẻ" title="Chia sẻ" className={action}><Share07 aria-hidden="true" className="size-5" />{(post.shareCount ?? 0) > 0 && <span className="tabular-nums">{post.shareCount}</span>}</button>}
    </div>}
    {error && <p role="alert" className="pb-2 text-sm text-error-primary">{error}</p>}
    {!open && <span className="pb-1" />}
    {dialog === 'comment' && <PostDialog id={post.id} title={'Bài viết của ' + actorName(post.actor)} onClose={() => void closeDialog()} />}
    {dialog === 'share' && <ShareDialog postId={post.id} onClose={() => void closeDialog()} />}
  </article>;
}
