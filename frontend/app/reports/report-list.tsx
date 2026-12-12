'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import { reportKinds, reportReasons } from './report-button';

export const statuses = { open: 'Đang chờ', resolved: 'Đã xử lý', dismissed: 'Đã bác bỏ' };
export type Report = { id: string; targetKind: keyof typeof reportKinds; reason: keyof typeof reportReasons;
  details: string; status: keyof typeof statuses; createdAt: string };
type Page = { data: Report[]; page: { nextCursor: string | null } };

export default function ReportList({ admin = false }: { admin?: boolean }) {
  const [status, setStatus] = useState<keyof typeof statuses>('open');
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const endpoint = admin ? '/admin/reports?status=' + status : '/reports/mine';

  async function load(cursor?: string) {
    const current = ++generation.current;
    if (!cursor) setPage(undefined);
    setBusy(true); setError('');
    try {
      const query = cursor ? (endpoint.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor) : '';
      const next = await request<Page>(endpoint + query);
      if (current === generation.current) setPage(previous => cursor && previous ? { ...next, data: [...previous.data, ...next.data] } : next);
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setError(e instanceof Error ? e.message : 'Không thể tải báo cáo.');
    } finally { if (current === generation.current) setBusy(false); }
  }
  useEffect(() => { void load(); return () => { generation.current++; }; }, [endpoint]);
  useLiveAccess(event => { if (event === 'access.changed' || event === 'refresh') void load(); }, Boolean(page));

  return <main className="starter"><section className="starter-card">
    <Link href="/">SocialConnect</Link><h1>{admin ? 'Quản trị báo cáo' : 'Báo cáo của tôi'}</h1>
    {admin && <label>Trạng thái báo cáo<select value={status} onChange={event => setStatus(event.target.value as keyof typeof statuses)}>
      {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>}
    {busy && <p role="status">Đang tải báo cáo…</p>}
    {error && <p role="alert">{error}</p>}
    {page?.data.length === 0 && <p>Không có báo cáo.</p>}
    <ul className="edge-list">{page?.data.map(report => <li key={report.id}>
      {admin ? <Link href={'/admin/reports/' + encodeURIComponent(report.id)}>{reportKinds[report.targetKind]} · {reportReasons[report.reason]}</Link>
        : <strong>{reportKinds[report.targetKind]} · {reportReasons[report.reason]}</strong>}
      <span>{statuses[report.status]}</span>
      {!admin && report.details && <p>{report.details}</p>}
      <time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString('vi-VN')}</time>
    </li>)}</ul>
    {page?.page.nextCursor && <button disabled={busy} onClick={() => void load(page.page.nextCursor ?? undefined)}>Xem thêm báo cáo</button>}
  </section></main>;
}
