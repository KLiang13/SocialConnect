import type { ReactNode } from 'react';
import { Bricolage_Grotesque, Inter } from 'next/font/google';
import { RouteProvider } from '@/providers/router-provider';
import { initializeTheme } from './theme';
import Shell from './shell';
import './tokens.generated.css';
import './globals.css';

const inter = Inter({ subsets: ['latin', 'vietnamese'], variable: '--font-inter', display: 'swap' });
const bricolage = Bricolage_Grotesque({ subsets: ['latin', 'vietnamese'], variable: '--font-bricolage', display: 'swap' });

export const metadata = { title: 'SocialConnect', description: 'SocialConnect: kết nối bạn bè, nhóm và cộng đồng.' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="vi" suppressHydrationWarning className={inter.variable + ' ' + bricolage.variable}>
    <head><script dangerouslySetInnerHTML={{ __html: initializeTheme }} /></head>
    <body className="bg-primary antialiased"><RouteProvider><Shell>{children}</Shell></RouteProvider></body>
  </html>;
}
