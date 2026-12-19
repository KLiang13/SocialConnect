'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, request } from '../../../identity/api';
import { useLiveAccess } from '../../../identity/live';
import { reportKinds, reportReasons } from '../../../reports/report-button';
import { statuses, type Report } from '../../../reports/report-list';
import { ArrowLeft } from '@untitledui/icons';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Badge } from '@/components/base/badges/badges';
import { Button } from '@/components/base/buttons/button';
import { TextArea } from '@/components/base/textarea/textarea';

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
  const panel = 'rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary flex flex-col gap-3';
  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10">
    <header className="flex flex-col items-start gap-3">
      <Button href="/admin/reports" size="sm" color="link-gray" iconLeading={ArrowLeft}>Danh sách báo cáo</Button>
      <h1 className="text-display-xs font-semibold text-primary">Chi tiết báo cáo</h1>
    </header>
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {!report && !error && <div role="status" className="py-10"><LoadingIndicator size="md" label="Đang tải báo cáo…" /></div>}
    {report && <>
      <div className={panel}>
        <p className="flex flex-wrap items-center gap-2 text-md font-semibold text-primary">{reportKinds[report.targetKind]} · {reportReasons[report.reason]} · <Badge type="pill-color" color={report.status === 'open' ? 'warning' : report.status === 'resolved' ? 'success' : 'gray'} size="sm">{statuses[report.status]}</Badge></p>
        <p className="text-md text-secondary">Người báo cáo: {report.reporter.displayName} (@{report.reporter.username})</p>
        {report.details && <p className="text-md text-secondary">{report.details}</p>}
        <p className="text-md text-secondary">Trạng thái hiện tại: {states[report.targetState]}</p>
      </div>
      <section aria-label="Bằng chứng" className={panel}>
        <h2 className="text-lg font-semibold text-primary">Bằng chứng lúc báo cáo</h2>
        {evidence ? <>
          <strong className="text-md font-semibold text-primary">{evidence.name ?? evidence.displayName ?? evidence.actor?.displayName}</strong>
          <p className="text-md whitespace-pre-wrap text-secondary">{evidence.body ?? evidence.description ?? evidence.bio}</p>
          {report.evidenceMedia.filter(asset => asset.url.startsWith('/api/v1' + path + '/media/')).map(asset =>
            asset.mimeType.startsWith('video/')
              ? <video key={asset.id} className="max-h-[32rem] w-full rounded-lg bg-secondary object-contain" src={asset.url} controls preload="metadata" />
              : <img key={asset.id} className="max-h-[32rem] w-full rounded-lg bg-secondary object-contain" src={asset.url} alt="Tệp bằng chứng" />)}
        </> : <p className="text-sm text-tertiary">Bằng chứng đã hết hạn.</p>}
      </section>
      <div className="flex flex-wrap gap-2">{report.allowedActions.map(item => <Button key={item} size="sm"
        color={action === item ? 'primary' : item === 'suspend' || item === 'hide' ? 'secondary-destructive' : 'secondary'}
        isDisabled={busy} aria-pressed={action === item} onPress={() => setAction(item)}>{labels[item]}</Button>)}</div>
      {action && report.allowedActions.includes(action) && <form className={panel} onSubmit={apply}>
        <TextArea label="Lý do xử lý" value={reason} maxLength={1000} isRequired hideRequiredIndicator onChange={setReason} />
        <Button type="submit" className="self-start" isDisabled={busy || !reason.trim()}>Xác nhận {labels[action].toLowerCase()}</Button>
      </form>}
      <section aria-label="Lịch sử xử lý" className={panel}><h2 className="text-lg font-semibold text-primary">Lịch sử xử lý</h2>
        <ul className="flex flex-col divide-y divide-secondary">{report.audit.map(entry => <li key={entry.id} className="flex flex-col gap-1 py-3">
          <strong className="text-md font-semibold text-primary">{labels[entry.action]}</strong><p className="text-md text-secondary">{entry.reason}</p>
          <time dateTime={entry.createdAt} className="text-sm text-tertiary">{new Date(entry.createdAt).toLocaleString('vi-VN')}</time>
        </li>)}</ul>
      </section>
    </>}
  </div>;
}
