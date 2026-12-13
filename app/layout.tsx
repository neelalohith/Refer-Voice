import type { Metadata } from 'next';
import React from 'react';
import { AppFooter } from '@/components/AppFooter';
import { AppHeader } from '@/components/AppHeader';
import { OfflineSyncBanner } from '@/components/OfflineSyncBanner';
import './globals.css';

export const metadata: Metadata = {
  title: 'ReferVoice — Clinical Referral Platform',
  description:
    'Voice-first clinical hospital referral and SBAR handoff platform powered by Next.js, Tailwind CSS, Prisma, and PostgreSQL.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-slate-50/70 text-slate-900">
        <AppHeader />
        <OfflineSyncBanner />
        <main className="flex-1">{children}</main>
        <AppFooter />
      </body>
    </html>
  );
}
