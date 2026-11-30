import type { Metadata } from 'next';
import React from 'react';
import { AppHeader } from '@/components/AppHeader';
import { OfflineSyncBanner } from '@/components/OfflineSyncBanner';
import './globals.css';

export const metadata: Metadata = {
  title: 'ReferVoice — Enterprise Clinical Referral & EmOC Coordination',
  description:
    'Voice-first hospital referral handoff system powered by Next.js App Router, Tailwind CSS, Prisma, and PostgreSQL.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-slate-50/70 text-slate-900">
        <AppHeader />
        <OfflineSyncBanner />
        <main className="flex-1">{children}</main>
      </body>
    </html>
  );
}
