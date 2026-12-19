'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { CheckCircle, Link01 } from '@untitledui/icons';
import { Avatar } from '@/components/base/avatar/avatar';
import { Button } from '@/components/base/buttons/button';
import { NativeSelect } from '@/components/base/select/select-native';
import { initials } from '@/utils/initials';
import { request } from '../identity/api';
import DialogShell from '../ui/dialog-shell';

/** Popup "Chia sẻ": viết chú thích, chọn đối tượng xem rồi đăng lại bài lên trang cá nhân. */
export default function ShareDialog({ postId, onClose }: { postId: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sharedId, setSharedId] = useState('');
  const [copied, setCopied] = useState(false);
  const intent = useRef<{ body: string; key: string } | null>(null);

  useEffect(() => {
    let active = true;
    request<{ data: { displayName: string } }>('/me').then(r => { if (active) setName(r.data.displayName); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const input = { body: String(fields.get('caption') ?? '').trim(), audience: String(fields.get('audience')), originalPostId: postId };
    const body = JSON.stringify(input);
    // Giữ nguyên khóa idempotency khi thử lại cùng nội dung để không tạo bài chia sẻ trùng.
    const key = intent.current?.body === body ? intent.current.key : crypto.randomUUID();
    intent.current = { body, key };
    setBusy(true); setError('');
    request<{ data: { id: string } }>('/posts', 'POST', input, { 'Idempotency-Key': key })
      .then(result => setSharedId(result.data.id))
      .catch(e => setError(e instanceof Error ? e.message : 'Không thể chia sẻ bài viết.'))
      .finally(() => setBusy(false));
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.origin + '/posts/' + postId);
      setCopied(true);
    } catch { setError('Không thể sao chép liên kết.'); }
  }

  return <DialogShell title="Chia sẻ" size="sm:max-w-lg" onClose={onClose}>
    {sharedId ? <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <CheckCircle aria-hidden="true" className="size-12 text-fg-success-primary" />
      <p role="status" className="text-lg font-semibold text-primary">Đã chia sẻ bài viết.</p>
      <div className="flex gap-2"><Button href={'/posts/' + sharedId} size="sm">Xem bài chia sẻ</Button><Button size="sm" color="secondary" onPress={onClose}>Đóng</Button></div>
    </div> : <>
      <form className="flex flex-col gap-4 p-4" onSubmit={submit}>
        <div className="flex items-center gap-3">
          <Avatar size="md" initials={initials(name || '?')} alt={name} />
          <div className="flex min-w-0 flex-col gap-1">
            <span className="truncate text-sm font-semibold text-primary">{name}</span>
            <NativeSelect aria-label="Đối tượng xem bài chia sẻ" size="sm" name="audience" defaultValue="friends" className="w-40"
              options={[{ label: 'Bạn bè', value: 'friends' }, { label: 'Công khai', value: 'public' }]} />
          </div>
        </div>
        <textarea name="caption" aria-label="Chú thích" rows={3} maxLength={5000} placeholder="Hãy nói gì đó về nội dung này..."
          className="w-full resize-none bg-transparent text-md text-primary outline-hidden placeholder:text-placeholder" />
        {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
        <Button type="submit" className="self-end" isDisabled={busy}>Chia sẻ ngay</Button>
      </form>
      <section aria-label="Chia sẻ lên" className="flex flex-col gap-3 border-t border-secondary p-4">
        <h3 className="text-md font-semibold text-primary">Chia sẻ lên</h3>
        <button type="button" onClick={() => void copy()} className="flex w-28 flex-col items-center gap-2 rounded-lg p-2 text-center text-sm text-secondary outline-focus-ring hover:bg-secondary focus-visible:outline-2">
          <span className="flex size-12 items-center justify-center rounded-full bg-secondary"><Link01 aria-hidden="true" className="size-6" /></span>
          {copied ? 'Đã sao chép' : 'Sao chép liên kết'}
        </button>
      </section>
    </>}
  </DialogShell>;
}
