'use client';

import { useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from '@untitledui/icons';
import { cx } from '@/utils/cx';
import type { Post } from '../card';

const round = 'absolute flex size-11 items-center justify-center rounded-full bg-black/55 text-white outline-focus-ring transition hover:bg-black/75 focus-visible:outline-2 motion-reduce:transition-none';

/** Sân khấu tối xem ảnh/video: một mục tại một thời điểm, chuyển bằng nút hoặc phím mũi tên. */
export default function MediaStage({ items }: { items: Post['media'] }) {
  const [index, setIndex] = useState(0);
  const current = items[Math.min(index, items.length - 1)];
  const many = items.length > 1;
  const go = (step: number) => setIndex(old => (old + step + items.length) % items.length);
  return <section aria-label="Ảnh và video của bài viết" tabIndex={0}
    onKeyDown={e => { if (many && e.key === 'ArrowLeft') go(-1); if (many && e.key === 'ArrowRight') go(1); }}
    className="relative flex h-[55dvh] min-w-0 flex-1 items-center justify-center bg-black outline-focus-ring focus-visible:outline-2 focus-visible:-outline-offset-2 lg:h-auto">
    {current.mimeType.startsWith('video/')
      ? <video key={current.id} src={current.url} controls preload="metadata" className="max-h-full max-w-full" />
      : <img key={current.id} src={current.url} alt={'Ảnh ' + (index + 1) + ' trên ' + items.length} className="max-h-full max-w-full object-contain" />}
    <a href="/" aria-label="Về trang chủ" title="Về trang chủ" className={cx(round, 'top-3 left-3')}><ArrowLeft aria-hidden="true" className="size-5" /></a>
    {many && <>
      <button type="button" aria-label="Ảnh trước" onClick={() => go(-1)} className={cx(round, 'top-1/2 left-3 -translate-y-1/2')}><ChevronLeft aria-hidden="true" className="size-6" /></button>
      <button type="button" aria-label="Ảnh sau" onClick={() => go(1)} className={cx(round, 'top-1/2 right-3 -translate-y-1/2')}><ChevronRight aria-hidden="true" className="size-6" /></button>
      <span aria-live="polite" className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-sm font-semibold text-white tabular-nums">{index + 1} / {items.length}</span>
    </>}
  </section>;
}
