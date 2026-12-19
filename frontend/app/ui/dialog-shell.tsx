'use client';

import type { ReactNode } from 'react';
import { X } from '@untitledui/icons';
import { Button as AriaButton, Dialog as AriaDialog, Heading as AriaHeading, Modal as AriaModal, ModalOverlay as AriaModalOverlay } from 'react-aria-components';
import { cx } from '@/utils/cx';

/** Popup giữa màn hình (toàn màn hình trên điện thoại) với tiêu đề căn giữa và nút đóng tròn. */
export default function DialogShell({ title, size = 'sm:max-w-2xl', onClose, children }: {
  title: string; size?: string; onClose: () => void; children: ReactNode;
}) {
  return <AriaModalOverlay isOpen isDismissable onOpenChange={open => { if (!open) onClose(); }}
    className={({ isEntering, isExiting }) => cx(
      'fixed inset-0 z-50 flex min-h-dvh w-full justify-center bg-overlay/60 outline-hidden sm:items-center sm:p-6',
      isEntering && 'animate-in duration-200 ease-out fade-in motion-reduce:animate-none',
      isExiting && 'animate-out duration-150 ease-in fade-out motion-reduce:animate-none')}>
    <AriaModal className={({ isEntering, isExiting }) => cx(
      'flex h-dvh w-full flex-col overflow-hidden bg-primary shadow-xl outline-hidden sm:h-auto sm:max-h-[calc(100dvh-3rem)] sm:rounded-2xl sm:ring-1 sm:ring-secondary', size,
      isEntering && 'animate-in duration-200 ease-out zoom-in-95 motion-reduce:animate-none',
      isExiting && 'animate-out duration-150 ease-in zoom-out-95 motion-reduce:animate-none')}>
      <AriaDialog className="flex min-h-0 flex-1 flex-col outline-hidden">
        {({ close }) => <>
          <div className="relative flex shrink-0 items-center justify-center border-b border-secondary px-14 py-3">
            <AriaHeading slot="title" className="truncate text-lg font-semibold text-primary">{title}</AriaHeading>
            <AriaButton aria-label={'Đóng ' + title.toLowerCase()} onPress={close}
              className="absolute right-3 flex size-11 cursor-pointer items-center justify-center rounded-full bg-secondary text-fg-quaternary outline-focus-ring transition hover:bg-secondary_hover focus-visible:outline-2 sm:size-9 motion-reduce:transition-none">
              <X aria-hidden="true" className="size-5" />
            </AriaButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </>}
      </AriaDialog>
    </AriaModal>
  </AriaModalOverlay>;
}
