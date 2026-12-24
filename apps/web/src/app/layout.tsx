import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Sans } from 'next/font/google';

import { ServiceWorker } from '@/components/service-worker';
import { themeBootScript } from '@/lib/theme-boot';

import './globals.css';

// Downloaded at build time and served from this app; no request to Google at run time.
const plex = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-plex', display: 'swap' });

export const metadata: Metadata = {
  title: 'Confluence',
  description: 'A shared planning board that keeps working offline.',
  applicationName: 'Confluence',
  appleWebApp: { capable: true, title: 'Confluence', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#eef3f1' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={plex.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
