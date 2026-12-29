import type { Metadata } from 'next';

import AppShell from '@/components/AppShell';
import { AuthProvider } from '@/lib/auth-context';
import './globals.css';

export const metadata: Metadata = {
  title: 'BusLive — Où est mon bus ?',
  description:
    'Suivez les bus en temps réel à Mahdia et Ksour Essef grâce aux positions partagées par les passagers, et signalez les retards ou pannes.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <AuthProvider>
          <AppShell>{children}</AppShell>
        </AuthProvider>
      </body>
    </html>
  );
}
