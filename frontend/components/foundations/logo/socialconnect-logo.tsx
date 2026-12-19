import type { SVGProps } from 'react';
import { cx } from '@/utils/cx';

/** Two linked circles on a brand tile. Colors come from the Untitled UI brand tokens, so it follows light/dark. */
export const SocialConnectMark = ({ className, ...props }: SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" {...props} className={cx('size-8 shrink-0', className)}>
        <rect width="32" height="32" rx="8" className="fill-bg-brand-solid" />
        <circle cx="12.5" cy="16" r="5.5" className="stroke-white" strokeWidth="2" />
        <circle cx="19.5" cy="16" r="5.5" className="stroke-white" strokeWidth="2" />
    </svg>
);

export const SocialConnectLogo = ({ className }: { className?: string }) => (
    <span className={cx('flex items-center gap-2.5', className)}>
        <SocialConnectMark />
        <span className="text-md font-semibold text-primary">SocialConnect</span>
    </span>
);
