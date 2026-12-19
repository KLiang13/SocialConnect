'use client';

import { useEffect, useState } from 'react';
import { MessageChatCircle } from '@untitledui/icons';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Tabs } from '@/components/application/tabs/tabs';
import { Button } from '@/components/base/buttons/button';
import { initials } from '@/utils/initials';
import { ApiError, request } from '../../identity/api';
import { CoverNet } from '../../ui/cover';
import ReportButton from '../../reports/report-button';
import { FriendsPreview, FriendsTab, IntroPanel, PostsColumn, formatCount, mediaUrl, panel, type ProfileFull } from './sections';

type Tab = 'posts' | 'about' | 'friends';
const tabItems = [{ id: 'posts', label: 'Bài viết' }, { id: 'about', label: 'Giới thiệu' }, { id: 'friends', label: 'Bạn bè' }];

export default function ProfileView({ username }: { username: string }) {
  const [profile, setProfile] = useState<ProfileFull | null>(null);
  const [tab, setTab] = useState<Tab>('posts');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    request<{ data: ProfileFull }>('/users/lookup?username=' + encodeURIComponent(username))
      .then(result => { if (live) setProfile(result.data); })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) window.location.replace('/login');
        else setError(e instanceof Error ? e.message : 'Không thể tải hồ sơ.');
      });
    return () => { live = false; };
  }, [username]);
  async function action(path: string, method: string, blocked = false) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await request(path, method);
      if (blocked) { window.location.assign('/friends'); return; }
      setProfile((await request<{ data: ProfileFull }>('/users/lookup?username=' + encodeURIComponent(username))).data);
    } catch (e) { setError(e instanceof Error ? e.message : 'Thao tác thất bại.'); }
    finally { setBusy(false); }
  }
  const relationship = profile?.relationship;
  const stats = [
    [profile?.friendCount, 'bạn bè'],
    [profile?.followerCount, 'người theo dõi'],
    [profile?.followingCount, 'đang theo dõi'],
  ] as const;
  async function openChat(peerId: string) {
    setBusy(true); setError('');
    try {
      const { data } = await request<{ data: { id: string } }>('/conversations/direct', 'POST', { peerId });
      window.location.assign('/messages/' + encodeURIComponent(data.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể mở cuộc trò chuyện.');
    } finally { setBusy(false); }
  }
  const isSelf = relationship?.state === 'self';
  return <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 pb-10 sm:px-4 lg:pt-4">
    {error && <p role="alert" className="px-4 text-sm text-error-primary sm:px-0">{error}</p>}
    {profile ? <>
      <header aria-label="Hồ sơ" className="overflow-hidden bg-primary shadow-xs ring-1 ring-secondary sm:rounded-xl">
        <div className="relative h-36 cover-art overflow-hidden sm:aspect-[16/5] sm:h-auto">
          {profile.coverMediaId ? <img src={mediaUrl(profile.coverMediaId)} alt="Ảnh bìa" className="size-full object-cover" /> : <CoverNet />}
        </div>
        <div className="flex flex-col gap-4 px-4 sm:flex-row sm:items-end sm:gap-6 sm:px-8">
          <span className="relative z-10 -mt-14 flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-secondary text-display-md font-semibold text-brand-secondary ring-4 ring-bg-primary sm:-mt-20 sm:size-40 sm:text-display-lg">
            {profile.avatarMediaId ? <img src={mediaUrl(profile.avatarMediaId)} alt="Ảnh đại diện" className="size-full object-cover" /> : <span aria-hidden="true">{initials(profile.displayName)}</span>}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:pb-1">
            <div className="min-w-0">
              <h1 className="text-display-xs font-semibold text-balance text-primary sm:text-display-sm">{profile.displayName}</h1>
              <p className="text-md text-tertiary">@{profile.username}</p>
              {stats.some(([count]) => count != null) && <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-secondary">
                {stats.map(([count, label]) => count != null && <li key={label}>
                  <span className="font-semibold text-primary">{formatCount(count)}</span> {label}
                </li>)}
              </ul>}
            </div>
            {relationship && <div className="flex flex-wrap items-center gap-2">
              {isSelf && <Button href="/settings" color="secondary">Chỉnh sửa hồ sơ</Button>}
              {relationship.state === 'friend' && <Button iconLeading={MessageChatCircle} isDisabled={busy} onPress={() => void openChat(profile.id)}>Nhắn tin</Button>}
              {relationship.state === 'none' && <Button isDisabled={busy} onPress={() => void action('/friends/requests/' + profile.id, 'POST')}>Kết bạn</Button>}
              {relationship.state === 'incoming' && <Button isDisabled={busy} onPress={() => void action('/friends/' + profile.id, 'PUT')}>Chấp nhận</Button>}
              {(relationship.state === 'outgoing' || relationship.state === 'incoming') && <Button color="secondary" isDisabled={busy}
                onPress={() => void action('/friends/requests/' + profile.id, 'DELETE')}>{relationship.state === 'incoming' ? 'Từ chối' : 'Hủy lời mời'}</Button>}
              {relationship.state === 'friend' && <Button color="secondary-destructive" isDisabled={busy} onPress={() => void action('/friends/' + profile.id, 'DELETE')}>Hủy kết bạn</Button>}
              {!isSelf && <>
                <Button color="secondary" isDisabled={busy} onPress={() => void action('/follows/' + profile.id, relationship.following ? 'DELETE' : 'PUT')}>
                  {relationship.following ? 'Bỏ theo dõi' : 'Theo dõi'}
                </Button>
                <Button color="secondary-destructive" isDisabled={busy} onPress={() => void action('/blocks/' + profile.id, 'PUT', true)}>Chặn</Button>
                <ReportButton kind="user" id={profile.id} />
              </>}
            </div>}
          </div>
        </div>
        <div className="mt-4 border-t border-secondary px-4 sm:px-8">
          <Tabs selectedKey={tab} onSelectionChange={key => setTab(key as Tab)}>
            <Tabs.List type="underline" size="sm" aria-label="Mục hồ sơ" items={tabItems}>
              {item => <Tabs.Item id={item.id} label={item.label} />}
            </Tabs.List>
          </Tabs>
        </div>
      </header>

      <div className={'grid items-start gap-4 px-4 sm:px-0 ' + (tab === 'posts' ? 'lg:grid-cols-[22rem_minmax(0,1fr)]' : '')}>
        {tab === 'posts' && <>
          <div className="flex flex-col gap-4 lg:sticky lg:top-20">
            <IntroPanel profile={profile} />
            <div className="max-lg:hidden"><FriendsPreview profile={profile} onOpen={() => setTab('friends')} /></div>
          </div>
          <PostsColumn profile={profile} isSelf={isSelf} />
        </>}
        {tab === 'about' && <div className="max-w-2xl"><IntroPanel profile={profile} /></div>}
        {tab === 'friends' && <FriendsTab profile={profile} />}
      </div>
    </> : !error && <div role="status" className={panel + ' mx-4 sm:mx-0'}><LoadingIndicator size="md" label="Đang tải…" /></div>}
  </div>;
}
