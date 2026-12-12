'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, request, type Profile } from '../../identity/api';
import ReportButton from '../../reports/report-button';

export default function ProfileView({ username }: { username: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    request<{ data: Profile }>('/users/lookup?username=' + encodeURIComponent(username))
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
      setProfile((await request<{ data: Profile }>('/users/lookup?username=' + encodeURIComponent(username))).data);
    } catch (e) { setError(e instanceof Error ? e.message : 'Thao tác thất bại.'); }
    finally { setBusy(false); }
  }
  const relationship = profile?.relationship;
  async function openChat(peerId: string) {
    setBusy(true); setError('');
    try {
      const { data } = await request<{ data: { id: string } }>('/conversations/direct', 'POST', { peerId });
      window.location.assign('/messages/' + encodeURIComponent(data.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể mở cuộc trò chuyện.');
    } finally { setBusy(false); }
  }
  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link>
    {error && <p role="alert">{error}</p>}
    {profile ? <>
      {profile.coverMediaId && <img className="profile-photo" src={'/api/v1/media/' + profile.coverMediaId} alt="Ảnh bìa" />}
      {profile.avatarMediaId && <img className="profile-photo" src={'/api/v1/media/' + profile.avatarMediaId} alt="Ảnh đại diện" />}
      <h1>{profile.displayName}</h1><p>@{profile.username}</p>
      <ReportButton kind="user" id={profile.id} />
      {profile.bio && <p>{profile.bio}</p>}{profile.city && <p>{profile.city}</p>}
      {relationship && relationship.state !== 'self' && <div className="edge-controls">
        {relationship.state === 'friend' && <button type="button" disabled={busy} onClick={() => void openChat(profile.id)}>Nhắn tin</button>}
        {relationship.state === 'none' && <button type="button" disabled={busy} onClick={() => void action('/friends/requests/' + profile.id, 'POST')}>Kết bạn</button>}
        {relationship.state === 'incoming' && <button type="button" disabled={busy} onClick={() => void action('/friends/' + profile.id, 'PUT')}>Chấp nhận</button>}
        {(relationship.state === 'outgoing' || relationship.state === 'incoming') && <button type="button" disabled={busy}
          onClick={() => void action('/friends/requests/' + profile.id, 'DELETE')}>{relationship.state === 'incoming' ? 'Từ chối' : 'Hủy lời mời'}</button>}
        {relationship.state === 'friend' && <button type="button" disabled={busy} onClick={() => void action('/friends/' + profile.id, 'DELETE')}>Hủy kết bạn</button>}
        <button type="button" disabled={busy} onClick={() => void action('/follows/' + profile.id, relationship.following ? 'DELETE' : 'PUT')}>
          {relationship.following ? 'Bỏ theo dõi' : 'Theo dõi'}
        </button>
        <button type="button" disabled={busy} onClick={() => void action('/blocks/' + profile.id, 'PUT', true)}>Chặn</button>
      </div>}
    </> : !error && <p role="status">Đang tải…</p>}
  </section></main>;
}
