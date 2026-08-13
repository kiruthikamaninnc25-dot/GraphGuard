import type { Metadata, Viewport } from 'next';
import './globals.css';
import Sidebar from '@/components/Sidebar';
import ConnectionBanner from '@/components/ConnectionBanner';

export const metadata: Metadata = {
  title: 'GraphGuard — fraud ring detection',
  description:
    'Investigate shared-identity rings, circular money flows and layering chains across a retail banking graph, powered by CognoDB.',
};

export const viewport: Viewport = {
  themeColor: '#0b0f16',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <Sidebar />
          <div className="main">
            <ConnectionBanner />
            {children}
          </div>
        </div>
      </body>
    </html>
  );
}
