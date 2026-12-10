import type { ReactNode } from 'react';
import './tokens.generated.css';
import './globals.css';
export const metadata = { title: 'SocialConnect', description: 'SocialConnect development starter' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="vi"><body>{children}</body></html>;
}
