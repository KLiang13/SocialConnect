'use client';

import dynamic from 'next/dynamic';

// three.js chỉ tải ở trình duyệt, khi một ảnh bìa động thực sự được hiển thị.
export const CoverNet = dynamic(() => import('./cover-net'), { ssr: false });
