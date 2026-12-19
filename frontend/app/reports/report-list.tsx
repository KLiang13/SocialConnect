'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Flag01 } from '@untitledui/icons';
import { EmptyState } from '@/components/application/empty-state/empty-state';
import { LoadingIndicator } from '@/components/application/loading-indicator/loading-indicator';
import { Badge } from '@/components/base/badges/badges';
import { Button } from '@/components/base/buttons/button';
import { NativeSelect } from '@/components/base/select/select-native';
import { ApiError, request } from '../identity/api';
import { useLiveAccess } from '../identity/live';
import { reportKinds, reportReasons } from './report-button';

export const statuses = { open: 'Đang chờ', resolved: 'Đã xử lý', dismissed: 'Đã bác bỏ' };
const statusColor = { open: 'warning', resolved: 'success', dismissed: 'gray' } as const;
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

  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 lg:py-10">
    <h1 className="text-display-xs font-semibold text-primary">{admin ? 'Quản trị báo cáo' : 'Báo cáo của tôi'}</h1>
    {admin && <NativeSelect label="Trạng thái báo cáo" value={status} className="max-w-xs" onChange={event => setStatus(event.target.value as keyof typeof statuses)}
      options={Object.entries(statuses).map(([key, label]) => ({ value: key, label }))} />}
    {busy && <div role="status" className="py-6"><LoadingIndicator size="md" label="Đang tải báo cáo…" /></div>}
    {error && <p role="alert" className="text-sm text-error-primary">{error}</p>}
    {page?.data.length === 0 && <EmptyState size="md" className="py-10">
      <EmptyState.Header><EmptyState.FeaturedIcon icon={Flag01} color="brand" /></EmptyState.Header>
      <EmptyState.Content><EmptyState.Title>Không có báo cáo.</EmptyState.Title></EmptyState.Content>
    </EmptyState>}
    <ul className="flex flex-col gap-3">{page?.data.map(report => <li key={report.id} className="flex gap-3 rounded-2xl bg-primary p-4 shadow-xs ring-1 ring-secondary">
      <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-primary text-fg-brand-primary"><Flag01 className="size-4" /></span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
      <time dateTime={report.createdAt} className="text-xs text-tertiary">{new Date(report.createdAt).toLocaleString('vi-VN', { dateStyle: 'full', timeStyle: 'short' })}</time>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {admin ? <Link href={'/admin/reports/' + encodeURIComponent(report.id)} className="text-md font-semibold text-primary hover:underline">{reportKinds[report.targetKind]} · {reportReasons[report.reason]}</Link>
          : <strong className="text-md font-semibold text-primary">{reportKinds[report.targetKind]} · {reportReasons[report.reason]}</strong>}
        <Badge type="pill-color" color={statusColor[report.status]} size="sm">{statuses[report.status]}</Badge>
      </div>
      {!admin && report.details && <p className="text-sm text-secondary">{report.details}</p>}
      </div>
    </li>)}</ul>
    {page?.page.nextCursor && <Button color="secondary" isDisabled={busy} onPress={() => void load(page.page.nextCursor ?? undefined)}>Xem thêm báo cáo</Button>}
  </div>;
}
