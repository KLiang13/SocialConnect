'use client';

import { useLayoutEffect, useRef, useState, type FC, type ReactNode } from 'react';
import { X } from '@untitledui/icons';
import {
  Button as AriaButton, Dialog as AriaDialog, DialogTrigger as AriaDialogTrigger, Heading as AriaHeading,
  Modal as AriaModal, ModalOverlay as AriaModalOverlay,
} from 'react-aria-components';
import { cx } from '@/utils/cx';

type Origin = { x: number; y: number };
type Props = {
  /** Accessible name of the trigger; also the visible popup title. */
  label: string;
  icon: FC<{ className?: string }>;
  /** Small count drawn on the trigger (for example unread notifications). */
  badge?: string | number;
  /** "center" for large workspaces, "end" for a panel hanging under the header's right side. */
  placement?: 'center' | 'end';
  /** Tailwind size classes applied from the sm breakpoint; phones always get a full-screen sheet. */
  size: string;
  /** Let the body scroll; turn off when the content manages its own scroll areas. */
  scroll?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Controlled mode: the popup is opened from elsewhere (for example a menu item), so no trigger button is drawn. */
  isOpen?: boolean;
  /** Centre of the element the zoom should start from in controlled mode. */
  anchor?: Origin;
  children: (close: () => void) => ReactNode;
};

/** Header button that opens a popup which zooms out of the button itself. */
export function HeaderPopup({ label, icon: Icon, badge, placement = 'center', size, scroll = true, onOpenChange, isOpen, anchor, children }: Props) {
  const [pressed, setOrigin] = useState<Origin>({ x: 0, y: 0 });
  const origin = anchor ?? pressed;
  const controlled = isOpen !== undefined;
  const end = placement === 'end';

  return <AriaDialogTrigger isOpen={isOpen} onOpenChange={onOpenChange}>
    {controlled ? null : <AriaButton aria-label={label}
      onPress={() => {
        // Captured on press, before the overlay mounts, so the zoom starts at the button's centre.
        const active = document.activeElement?.getBoundingClientRect();
        if (active) setOrigin({ x: active.left + active.width / 2, y: active.top + active.height / 2 });
      }}
      className="relative flex size-11 cursor-pointer items-center justify-center rounded-full bg-secondary text-fg-secondary outline-focus-ring transition duration-150 hover:bg-secondary_hover hover:text-fg-secondary_hover focus-visible:outline-2 focus-visible:outline-offset-2 pressed:scale-95 expanded:bg-brand-primary expanded:text-fg-brand-primary motion-reduce:transition-none">
      <Icon aria-hidden="true" className="size-5" />
      {badge ? <span aria-hidden="true" className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-error-solid px-1 text-xs font-semibold text-white ring-2 ring-bg-primary">{badge}</span> : null}
    </AriaButton>}
    <AriaModalOverlay isDismissable className={({ isEntering, isExiting }) => cx(
      'fixed inset-0 z-50 flex min-h-dvh w-full justify-center outline-hidden',
      end ? 'sm:items-start sm:justify-end sm:p-4 sm:pt-[4.5rem]' : 'sm:items-center sm:p-6',
      end ? 'bg-overlay/60 sm:bg-transparent' : 'bg-overlay/60',
      isEntering && 'animate-in duration-200 ease-out fade-in motion-reduce:animate-none',
      isExiting && 'animate-out duration-150 ease-in fade-out motion-reduce:animate-none',
    )}>
      <AriaModal className={({ isEntering, isExiting }) => cx(
        'flex h-dvh w-full flex-col overflow-hidden bg-primary shadow-xl outline-hidden sm:rounded-2xl sm:ring-1 sm:ring-secondary',
        'sm:h-auto sm:max-h-[calc(100dvh-3rem)]', size,
        isEntering && 'animate-in duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] fade-in zoom-in-50 motion-reduce:animate-none',
        isExiting && 'animate-out duration-150 ease-in fade-out zoom-out-75 motion-reduce:animate-none',
      )}>
        <PopupBody label={label} origin={origin} scroll={scroll}>{children}</PopupBody>
      </AriaModal>
    </AriaModalOverlay>
  </AriaDialogTrigger>;
}

function PopupBody({ label, origin, scroll, children }: { label: string; origin: Origin; scroll: boolean; children: Props['children'] }) {
  const dialog = useRef<HTMLElement>(null);
  // offsetLeft/offsetTop ignore the running transform, so the origin stays correct while the modal is still scaled.
  useLayoutEffect(() => {
    const modal = dialog.current?.parentElement;
    if (!modal) return;
    modal.style.transformOrigin = (origin.x - modal.offsetLeft) + 'px ' + (origin.y - modal.offsetTop) + 'px';
  }, [origin]);

  return <AriaDialog ref={dialog} className="flex min-h-0 flex-1 flex-col outline-hidden">
    {({ close }) => <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-secondary px-5 py-3">
        <AriaHeading slot="title" className="text-lg font-semibold text-primary">{label}</AriaHeading>
        <AriaButton aria-label={'Đóng ' + label.toLowerCase()} onPress={close}
          className="flex size-11 cursor-pointer items-center justify-center rounded-full text-fg-quaternary outline-focus-ring transition hover:bg-secondary hover:text-fg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 sm:size-9 motion-reduce:transition-none">
          <X aria-hidden="true" className="size-5" />
        </AriaButton>
      </div>
      <div className={cx('min-h-0 flex-1', scroll ? 'overflow-y-auto' : 'overflow-hidden')}>{children(close)}</div>
    </>}
  </AriaDialog>;
}
