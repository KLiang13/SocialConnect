'use client';

import type { FormEvent, ReactNode } from 'react';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { TextArea } from '@/components/base/textarea/textarea';
import { cx } from '@/utils/cx';
import { initials } from '@/utils/initials';
import type { Profile } from '../identity/api';
import { ThemeControl } from './theme-control';

export type Session = { id: string; deviceLabel: string; createdAt: string; isCurrent: boolean };
export type Sessions = { data: Session[]; page: { nextCursor: string | null } };
type Busy = { busy: boolean };

/** A labelled block inside a section; blocks are separated by a rule, not boxed in cards. */
function Block({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className="flex flex-col gap-3 border-t border-secondary pt-5 first:border-t-0 first:pt-0">
    <div className="flex flex-col gap-0.5">
      <h3 className="text-md font-semibold text-primary">{title}</h3>
      {hint && <p className="text-sm text-tertiary">{hint}</p>}
    </div>
    {children}
  </section>;
}

export function AppearanceSection() {
  return <Block title="Chủ đề" hint="Áp dụng ngay trên thiết bị này."><ThemeControl /></Block>;
}

export function ProfileSection({ profile, busy, onSave }: Busy & { profile: Profile; onSave: (event: FormEvent<HTMLFormElement>) => void }) {
  return <form className="flex flex-col gap-5" onSubmit={onSave}>
    <Input label="Tên hiển thị" name="displayName" defaultValue={profile.displayName} maxLength={80} isRequired hideRequiredIndicator />
    <TextArea label="Giới thiệu" name="bio" defaultValue={profile.bio} maxLength={500} hint="Tối đa 500 ký tự." />
    <Input label="Thành phố" name="city" defaultValue={profile.city} maxLength={100} />
    <div className="sticky bottom-0 -mx-5 -mb-5 flex justify-end border-t border-secondary bg-primary px-5 py-3 sm:-mx-7 sm:-mb-7 sm:px-7">
      <Button type="submit" isDisabled={busy}>Lưu hồ sơ</Button>
    </div>
  </form>;
}

const pickerClass = 'inline-flex min-h-9 cursor-pointer items-center rounded-lg bg-primary px-3.5 py-2 text-sm font-semibold text-secondary shadow-xs ring-1 ring-primary ring-inset transition hover:bg-primary_hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring has-disabled:cursor-not-allowed has-disabled:opacity-50 motion-reduce:transition-none';

function PhotoRow({ purpose, mediaId, name, profile, busy, onPick, onRemove }: Busy & {
  purpose: 'avatar' | 'cover'; mediaId: string | null; name: string; profile: Profile;
  onPick: (purpose: 'avatar' | 'cover', file: File) => void; onRemove: (purpose: 'avatar' | 'cover') => void;
}) {
  const src = mediaId ? '/api/v1/media/' + mediaId : null;
  return <Block title={name} hint={purpose === 'avatar' ? 'JPEG, PNG hoặc WebP. Hiển thị tròn.' : 'JPEG, PNG hoặc WebP. Tỉ lệ rộng 16:5.'}>
    {purpose === 'avatar'
      ? <Avatar size="2xl" src={src} initials={initials(profile.displayName)} alt={name} />
      : <div className={cx('aspect-[16/5] w-full overflow-hidden rounded-xl bg-tertiary ring-1 ring-secondary', !src && 'flex items-center justify-center text-sm text-quaternary')}>
        {src ? <img className="size-full object-cover" src={src} alt={name} /> : 'Chưa có ảnh bìa'}
      </div>}
    <div className="flex flex-wrap items-center gap-2">
      <label className={pickerClass}>{src ? 'Đổi ảnh' : 'Tải ảnh lên'}
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} className="sr-only" onChange={event => {
          const file = event.target.files?.[0];
          if (file) onPick(purpose, file);
          event.target.value = '';
        }} />
      </label>
      {src && <Button type="button" size="sm" color="link-destructive" isDisabled={busy} onPress={() => onRemove(purpose)}>Gỡ ảnh</Button>}
    </div>
  </Block>;
}

export function PhotosSection(props: Busy & { profile: Profile; onPick: (purpose: 'avatar' | 'cover', file: File) => void; onRemove: (purpose: 'avatar' | 'cover') => void }) {
  return <div className="flex flex-col gap-5">
    <PhotoRow {...props} purpose="avatar" mediaId={props.profile.avatarMediaId} name="Ảnh đại diện" />
    <PhotoRow {...props} purpose="cover" mediaId={props.profile.coverMediaId} name="Ảnh bìa" />
  </div>;
}

export function PasswordSection({ busy, onSubmit }: Busy & { onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <form className="flex flex-col gap-5" onSubmit={onSubmit}>
    <Input label="Mật khẩu hiện tại" name="oldPassword" type="password" autoComplete="current-password" isRequired hideRequiredIndicator />
    <Input label="Mật khẩu mới" name="newPassword" type="password" autoComplete="new-password" minLength={12} hint="Tối thiểu 12 ký tự. Bạn sẽ được đăng xuất sau khi đổi." isRequired hideRequiredIndicator />
    <div><Button type="submit" isDisabled={busy}>Đổi mật khẩu</Button></div>
  </form>;
}

export function SessionsSection({ sessions, busy, onRevoke, onMore, onLogoutAll }: Busy & {
  sessions: Sessions | null; onRevoke: (session: Session) => void; onMore: () => void; onLogoutAll: () => void;
}) {
  return <div className="flex flex-col gap-4">
    <ul className="flex flex-col divide-y divide-secondary rounded-xl ring-1 ring-secondary">
      {sessions?.data.map(session => <li key={session.id} className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-semibold text-primary">{session.deviceLabel || 'Phiên đăng nhập'}{session.isCurrent && <span className="ml-2 rounded-full bg-success-primary px-2 py-0.5 text-xs font-medium text-success-primary">Thiết bị này</span>}</span>
          <span className="text-sm text-tertiary">Đăng nhập {new Date(session.createdAt).toLocaleString('vi-VN')}</span>
        </span>
        <Button size="sm" color="secondary-destructive" isDisabled={busy} onPress={() => onRevoke(session)}>{session.isCurrent ? 'Đăng xuất' : 'Thu hồi'}</Button>
      </li>)}
    </ul>
    <div className="flex flex-wrap gap-2">
      {sessions?.page.nextCursor && <Button size="sm" color="secondary" isDisabled={busy} onPress={onMore}>Hiện thêm phiên</Button>}
      <Button size="sm" color="primary-destructive" isDisabled={busy} onPress={onLogoutAll}>Đăng xuất mọi phiên</Button>
    </div>
  </div>;
}
