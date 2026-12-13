'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React from 'react';
import { Activity, LayoutDashboard, Mic, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export function AppHeader() {
  const pathname = usePathname();
  const isDashboard = pathname?.startsWith('/dashboard');
  const isHomeOrNew = pathname === '/' || pathname?.startsWith('/new');

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200/80 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-3 group focus:outline-none">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm transition-transform group-hover:scale-[1.02]">
              <Activity className="h-5 w-5" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold tracking-tight text-slate-900">
                  ReferVoice
                </span>
                <Badge variant="secondary" className="hidden sm:inline-flex">
                  EmOC Network
                </Badge>
              </div>
              <span className="hidden text-xs text-slate-500 md:inline">
                Clinical Referral &amp; Acute Care Coordination
              </span>
            </div>
          </Link>
        </div>

        <nav className="flex items-center gap-2" aria-label="Primary navigation">
          <Button
            asChild
            variant={isHomeOrNew ? 'secondary' : 'ghost'}
            size="sm"
          >
            <Link href="/">
              <Mic className="h-4 w-4" />
              <span>Referral Intake</span>
            </Link>
          </Button>
          <Button
            asChild
            variant={isDashboard ? 'secondary' : 'ghost'}
            size="sm"
          >
            <Link href="/dashboard">
              <LayoutDashboard className="h-4 w-4" />
              <span>Command Center</span>
            </Link>
          </Button>
          <Badge variant="outline" className="hidden lg:inline-flex gap-1.5 text-slate-600">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span>SBAR Protocol</span>
          </Badge>
        </nav>
      </div>
    </header>
  );
}
