import type { ReactNode } from 'react';
import { initializeTheme } from './theme';
import './tokens.generated.css';
import './globals.css';
export const metadata = { title: 'SocialConnect', description: 'SocialConnect development starter' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="vi" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: initializeTheme }} /></head>
    <body>{children}</body>
  </html>;
}
