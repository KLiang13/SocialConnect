'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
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

  if (sent) return <p role="status">Đã gửi báo cáo. <Link href="/reports">Xem báo cáo của tôi</Link></p>;
  return <div>
    <button type="button" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>Báo cáo {reportKinds[kind].toLowerCase()}</button>
    {open && <form aria-label={'Báo cáo ' + reportKinds[kind].toLowerCase()} className="identity-form" onSubmit={submit}>
      <label>Lý do báo cáo<select name="reason" required>
        {Object.entries(reportReasons).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select></label>
      <label>Mô tả báo cáo<textarea name="details" maxLength={1000} /></label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>{busy ? 'Đang gửi…' : 'Gửi báo cáo'}</button>
    </form>}
  </div>;
}
