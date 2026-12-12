'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../../../identity/api';
import { useLiveAccess } from '../../../identity/live';
import { reportKinds, reportReasons } from '../../../reports/report-button';
import { statuses, type Report } from '../../../reports/report-list';

const labels = { dismiss: 'Bác bỏ', resolve: 'Đóng báo cáo', hide: 'Ẩn nội dung', suspend: 'Đình chỉ tài khoản', restore: 'Khôi phục' };
const states: Record<string, string> = {
  active: 'Đang hoạt động', visible: 'Đang hiển thị', hidden: 'Đã ẩn', deleted: 'Đã xóa', archived: 'Đã lưu trữ', suspended: 'Đã đình chỉ',
};
type Action = keyof typeof labels;
type Detail = Report & {
  reporter: { displayName: string; username: string };
  targetSnapshot: { name?: string; displayName?: string; description?: string; bio?: string; body?: string; actor?: { displayName: string } } | null;
  targetState: string;
  evidenceMedia: { id: string; url: string; mimeType: string }[];
  allowedActions: Action[];
  audit: { id: string; action: Action; reason: string; createdAt: string }[];
};

export default function AdminReportView({ id }: { id: string }) {
  const path = '/admin/reports/' + encodeURIComponent(id);
  const [report, setReport] = useState<Detail>();
  const [action, setAction] = useState<Action>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);

  const load = useCallback(async (clear = false) => {
    const current = ++generation.current;
    if (clear) setReport(undefined);
    try {
      const { data } = await request<{ data: Detail }>(path);
      if (current === generation.current) { setReport(data); setError(''); }
    } catch (e) {
      if (current !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) { window.location.replace('/login'); return; }
      setReport(undefined);
      setError(e instanceof Error ? e.message : 'Không thể tải báo cáo.');
    }
  }, [path]);
  useEffect(() => { void load(); return () => { generation.current++; }; }, [load]);
  useLiveAccess(event => {
    if (event === 'access.changed' || event === 'refresh') void load(event === 'access.changed');
  }, Boolean(report));

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !report?.allowedActions.includes(action) || !reason.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const restore = action === 'restore';
      await request(path + (restore ? '/restore' : '/resolve'), 'POST',
        restore ? { reason: reason.trim() } : { action, reason: reason.trim() });
      setAction(undefined); setReason('');
      await load(true);
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể xử lý báo cáo.'); }
    finally { setBusy(false); }
  }

  const evidence = report?.targetSnapshot;
  return <main className="starter"><section className="starter-card">
    <Link href="/admin/reports">Danh sách báo cáo</Link><h1>Chi tiết báo cáo</h1>
    {error && <p role="alert">{error}</p>}
    {!report && !error && <p role="status">Đang tải báo cáo…</p>}
    {report && <>
      <p>{reportKinds[report.targetKind]} · {reportReasons[report.reason]} · {statuses[report.status]}</p>
      <p>Người báo cáo: {report.reporter.displayName} (@{report.reporter.username})</p>
      {report.details && <p>{report.details}</p>}
      <p>Trạng thái hiện tại: {states[report.targetState]}</p>
      <section aria-label="Bằng chứng">
        <h2>Bằng chứng lúc báo cáo</h2>
        {evidence ? <>
          <strong>{evidence.name ?? evidence.displayName ?? evidence.actor?.displayName}</strong>
          <p className="post-body">{evidence.body ?? evidence.description ?? evidence.bio}</p>
          {report.evidenceMedia.filter(asset => asset.url.startsWith('/api/v1' + path + '/media/')).map(asset =>
            asset.mimeType.startsWith('video/')
              ? <video key={asset.id} className="profile-photo" src={asset.url} controls preload="metadata" />
              : <img key={asset.id} className="profile-photo" src={asset.url} alt="Tệp bằng chứng" />)}
        </> : <p>Bằng chứng đã hết hạn.</p>}
      </section>
      <div className="edge-controls">{report.allowedActions.map(item => <button key={item} type="button"
        disabled={busy} aria-pressed={action === item} onClick={() => setAction(item)}>{labels[item]}</button>)}</div>
      {action && report.allowedActions.includes(action) && <form className="identity-form" onSubmit={apply}>
        <label>Lý do xử lý<textarea value={reason} maxLength={1000} required onChange={event => setReason(event.target.value)} /></label>
        <button disabled={busy || !reason.trim()}>Xác nhận {labels[action].toLowerCase()}</button>
      </form>}
      <section aria-label="Lịch sử xử lý"><h2>Lịch sử xử lý</h2>
        <ul className="edge-list">{report.audit.map(entry => <li key={entry.id}>
          <strong>{labels[entry.action]}</strong><p>{entry.reason}</p>
          <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString('vi-VN')}</time>
        </li>)}</ul>
      </section>
    </>}
  </section></main>;
}
