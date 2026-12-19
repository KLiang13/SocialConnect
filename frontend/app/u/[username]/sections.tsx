'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Calendar, Home02, Users01 } from '@untitledui/icons';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { initials } from '@/utils/initials';
import { ApiError, request, type Profile } from '../../identity/api';
import PostCard, { type Post } from '../../posts/card';

type Paged<T> = { data: T[]; page: { nextCursor: string | null } };
export type Friend = { id: string; username: string; displayName: string; avatarMediaId: string | null };
export type ProfileFull = Profile & { createdAt?: string; friendCount?: number; followerCount?: number; followingCount?: number };

export const panel = 'flex flex-col gap-3 rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary';
export const mediaUrl = (id: string | null | undefined) => id ? '/api/v1/media/' + id : undefined;
const compact = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 });
export const formatCount = (n: number) => compact.format(n);

/** Tải danh sách phân trang theo cursor; đổi `path` thì làm lại từ đầu và bỏ kết quả của lượt tải cũ. */
function usePaged<T>(path: string, limit: number) {
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const url = path + '?limit=' + limit;

  useEffect(() => {
    let live = true;
    setItems([]); setCursor(null); setLoaded(false); setError(null);
    request<Paged<T>>(url)
      .then(result => { if (live) { setItems(result.data); setCursor(result.page.nextCursor); } })
      .catch((e: unknown) => { if (live) setError({ status: e instanceof ApiError ? e.status : 0, message: e instanceof Error ? e.message : 'Không thể tải dữ liệu.' }); })
      .finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [url]);

  async function more() {
    if (!cursor || busy) return;
    setBusy(true);
    try {
      const next = await request<Paged<T>>(url + '&cursor=' + encodeURIComponent(cursor));
      setItems(old => [...old, ...next.data]); setCursor(next.page.nextCursor);
    } catch (e) { setError({ status: e instanceof ApiError ? e.status : 0, message: e instanceof Error ? e.message : 'Không thể tải thêm.' }); }
    finally { setBusy(false); }
  }
  return { items, hasMore: cursor !== null, loaded, busy, error, more };
}

export function IntroPanel({ profile }: { profile: ProfileFull }) {
  const rows = [
    profile.city && { icon: Home02, text: 'Sống ở ' + profile.city },
    profile.friendCount !== undefined && { icon: Users01, text: formatCount(profile.friendCount) + ' bạn bè' },
    profile.createdAt && { icon: Calendar, text: 'Tham gia ' + new Date(profile.createdAt).toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' }) },
  ].filter(Boolean) as { icon: typeof Home02; text: string }[];
  return <section aria-label="Giới thiệu" className={panel}>
    <h2 className="text-lg font-semibold text-primary">Giới thiệu</h2>
    {profile.bio ? <p className="text-md whitespace-pre-wrap text-secondary">{profile.bio}</p> : <p className="text-sm text-tertiary">Chưa có tiểu sử.</p>}
    {rows.length > 0 && <ul className="flex flex-col gap-3">{rows.map(({ icon: Icon, text }) => <li key={text} className="flex items-center gap-3 text-md text-secondary">
      <Icon aria-hidden="true" className="size-5 shrink-0 text-fg-quaternary" />{text}</li>)}</ul>}
  </section>;
}

function FriendLink({ friend, tile = false }: { friend: Friend; tile?: boolean }) {
  const href = '/u/' + encodeURIComponent(friend.username);
  const src = mediaUrl(friend.avatarMediaId);
  if (tile) return <Link href={href} className="group flex min-w-0 flex-col gap-1.5 outline-focus-ring focus-visible:outline-2 focus-visible:outline-offset-2">
    <span className="aspect-square overflow-hidden rounded-lg bg-secondary">
      {src ? <img src={src} alt="" className="size-full object-cover" /> : <span className="flex size-full items-center justify-center text-display-xs font-semibold text-tertiary">{initials(friend.displayName)}</span>}
    </span>
    <span className="truncate text-sm font-semibold text-primary group-hover:underline">{friend.displayName}</span>
  </Link>;
  return <Link href={href} className="flex items-center gap-3 rounded-lg bg-secondary p-3 outline-focus-ring hover:bg-secondary_hover focus-visible:outline-2">
    <Avatar size="lg" src={src} initials={initials(friend.displayName)} alt="" />
    <span className="min-w-0 flex-1"><span className="block truncate text-md font-semibold text-primary">{friend.displayName}</span>
      <span className="block truncate text-sm text-tertiary">@{friend.username}</span></span>
  </Link>;
}

/** Lưới 9 bạn bè ở cột trái; ẩn hẳn khi API từ chối (người lạ) hoặc chưa có bạn. */
export function FriendsPreview({ profile, onOpen }: { profile: ProfileFull; onOpen: () => void }) {
  const { items, loaded, error } = usePaged<Friend>('/users/' + profile.id + '/friends', 9);
  if (!loaded || error || items.length === 0) return null;
  return <section aria-label="Bạn bè" className={panel}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-semibold text-primary">Bạn bè</h2>
      <Button size="sm" color="link-color" onPress={onOpen}>Xem tất cả</Button>
    </div>
    <ul className="grid grid-cols-3 gap-2">{items.map(friend => <li key={friend.id} className="min-w-0"><FriendLink friend={friend} tile /></li>)}</ul>
  </section>;
}

export function FriendsTab({ profile }: { profile: ProfileFull }) {
  const { items, hasMore, loaded, busy, error, more } = usePaged<Friend>('/users/' + profile.id + '/friends', 24);
  return <section aria-label="Danh sách bạn bè" className={panel}>
    <h2 className="text-lg font-semibold text-primary">Bạn bè{profile.friendCount !== undefined && <span className="ml-2 text-md font-normal text-tertiary">{formatCount(profile.friendCount)}</span>}</h2>
    {!loaded && <div role="status" className="py-8"><LoadingIndicator size="md" label="Đang tải bạn bè…" /></div>}
    {error && <p role={error.status === 403 ? 'status' : 'alert'} className="text-sm text-tertiary">{error.status === 403 ? 'Chỉ bạn bè của ' + profile.displayName + ' mới xem được danh sách này.' : error.message}</p>}
    {loaded && !error && items.length === 0 && <p className="text-sm text-tertiary">Chưa có bạn bè nào để hiển thị.</p>}
    <ul className="grid gap-2 sm:grid-cols-2">{items.map(friend => <li key={friend.id}><FriendLink friend={friend} /></li>)}</ul>
    {hasMore && <Button color="secondary" isDisabled={busy} onPress={() => void more()}>Xem thêm bạn bè</Button>}
  </section>;
}

export function PostsColumn({ profile, isSelf }: { profile: ProfileFull; isSelf: boolean }) {
  const { items, hasMore, loaded, busy, error, more } = usePaged<Post>('/users/' + profile.id + '/posts', 10);
  const src = mediaUrl(profile.avatarMediaId);
  return <div className="flex flex-col gap-4">
    {isSelf && <Link href="/posts/new" className={panel + ' flex-row! items-center outline-focus-ring transition hover:bg-primary_hover focus-visible:outline-2 focus-visible:outline-offset-2'}>
      <Avatar size="md" src={src} initials={initials(profile.displayName)} alt="" />
      <span className="flex-1 rounded-full bg-secondary px-4 py-2.5 text-md text-quaternary">Bạn đang nghĩ gì?</span>
    </Link>}
    <section aria-label="Bài viết" className="flex flex-col gap-4">
      <h2 className="sr-only">Bài viết</h2>
      {!loaded && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải bài viết…" /></div>}
      {error && <p role="alert" className="text-sm text-error-primary">{error.message}</p>}
      {loaded && !error && items.length === 0 && <p className={panel + ' text-md text-tertiary'}>{isSelf ? 'Bạn chưa đăng bài viết nào.' : profile.displayName + ' chưa có bài viết nào bạn xem được.'}</p>}
      <ul className="flex flex-col gap-4">{items.map(post => <li key={post.id}><PostCard post={post} open /></li>)}</ul>
      {hasMore && <Button color="secondary" isDisabled={busy} onPress={() => void more()}>Xem thêm bài viết</Button>}
    </section>
  </div>;
}
