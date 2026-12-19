'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AlertTriangle } from '@untitledui/icons';
import { Button } from '@/components/base/buttons/button';
import { NativeSelect } from '@/components/base/select/select-native';
import { TextArea } from '@/components/base/textarea/textarea';
import { request } from '../identity/api';

export const reportKinds = {
  user: 'Tài khoản', post: 'Bài viết', comment: 'Bình luận', story: 'Tin', group: 'Nhóm', page: 'Trang', message: 'Tin nhắn',
};
export const reportReasons = {
  spam: 'Thư rác', harassment: 'Quấy rối', hate: 'Thù ghét', violence: 'Bạo lực', other: 'Lý do khác',
};

export default function ReportButton({ kind, id }: { kind: keyof typeof reportKinds; id: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const intent = useRef<{ command: string; key: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || sent) return;
    const fields = new FormData(event.currentTarget);
    const body = { targetId: id, targetKind: kind, reason: String(fields.get('reason')), details: String(fields.get('details') ?? '').trim() };
    const command = JSON.stringify(body);
    const current = intent.current;
    const key = current?.command === command ? current.key : crypto.randomUUID();
    intent.current = { command, key };
    setBusy(true); setError('');
    try {
      await request('/reports', 'POST', body, { 'Idempotency-Key': key });
      setSent(true); setOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể gửi báo cáo.'); }
    finally { setBusy(false); }
  }

  if (sent) return <p role="status" className="text-sm font-medium text-success-primary">Đã gửi báo cáo. <Link href="/reports" className="underline">Xem báo cáo của tôi</Link></p>;
  return <div className="flex flex-col items-start gap-3">
    <button type="button" aria-expanded={open} disabled={busy} aria-label={'Báo cáo ' + reportKinds[kind].toLowerCase()} title={'Báo cáo ' + reportKinds[kind].toLowerCase()} onClick={() => setOpen(!open)}
      className="inline-flex size-8 items-center justify-center rounded-full text-fg-error-secondary outline-focus-ring transition hover:bg-error-primary focus-visible:outline-2 disabled:opacity-50"><AlertTriangle aria-hidden="true" className="size-5" /></button>
    {open && <form aria-label={'Báo cáo ' + reportKinds[kind].toLowerCase()} className="flex w-full max-w-md flex-col gap-4 rounded-xl bg-secondary p-4" onSubmit={submit}>
      <NativeSelect label="Lý do báo cáo" name="reason" required options={Object.entries(reportReasons).map(([value, label]) => ({ value, label }))} />
      <TextArea label="Mô tả báo cáo" name="details" maxLength={1000} />
      {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
      <Button type="submit" isDisabled={busy} isLoading={busy} showTextWhileLoading>{busy ? 'Đang gửi…' : 'Gửi báo cáo'}</Button>
    </form>}
  </div>;
}
