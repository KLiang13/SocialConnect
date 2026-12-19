'use client';

import type { ReactNode } from 'react';
import { Menu02, X } from '@untitledui/icons';
import {
  Button as AriaButton, Dialog as AriaDialog, DialogTrigger as AriaDialogTrigger,
  Modal as AriaModal, ModalOverlay as AriaModalOverlay,
} from 'react-aria-components';
import { cx } from '@/utils/cx';

/** Hamburger that opens the navigation as a left drawer on screens narrower than lg. */
export function MobileMenu({ children }: { children: ReactNode }) {
  return <AriaDialogTrigger>
    <AriaButton aria-label="Mở menu điều hướng"
      className="flex size-11 cursor-pointer items-center justify-center rounded-full text-fg-secondary outline-focus-ring hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 lg:hidden">
      <Menu02 aria-hidden="true" className="size-6" />
    </AriaButton>
    <AriaModalOverlay isDismissable className={({ isEntering, isExiting }) => cx(
      'fixed inset-0 z-50 bg-overlay/60 pr-16 lg:hidden',
      isEntering && 'animate-in duration-200 ease-out fade-in motion-reduce:animate-none',
      isExiting && 'animate-out duration-150 ease-in fade-out motion-reduce:animate-none',
    )}>
      {({ state }) => <>
        <AriaButton aria-label="Đóng menu điều hướng" onPress={() => state.close()}
          className="fixed top-2 right-3 flex size-11 cursor-pointer items-center justify-center rounded-full text-fg-white/80 outline-focus-ring hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2">
          <X aria-hidden="true" className="size-6" />
        </AriaButton>
        <AriaModal className={({ isEntering, isExiting }) => cx(
          'h-dvh w-full max-w-74 bg-primary shadow-xl',
          isEntering && 'animate-in duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] slide-in-from-left motion-reduce:animate-none',
          isExiting && 'animate-out duration-150 ease-in slide-out-to-left motion-reduce:animate-none',
        )}>
          <AriaDialog aria-label="Điều hướng" className="h-full outline-hidden">
            <div className="h-full" onClickCapture={event => {
              if (event.target instanceof Element && event.target.closest('a[href]') &&
                  !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) state.close();
            }}>{children}</div>
          </AriaDialog>
        </AriaModal>
      </>}
    </AriaModalOverlay>
  </AriaDialogTrigger>;
}
