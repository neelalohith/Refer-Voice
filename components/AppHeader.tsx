'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import {
  Activity,
  Inbox,
  LayoutDashboard,
  LogOut,
  Mic,
  Plus,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface HeaderUser {
  id: string;
  name: string;
  email: string;
  role: 'REFERRER' | 'RECEIVER' | 'ADMIN';
  facilityName?: string | null;
}

export function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<HeaderUser | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { user?: HeaderUser | null }) => {
        if (active) setUser(d.user ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname]);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    router.push('/');
    router.refresh();
  };

  const isLoginPage = pathname?.startsWith('/login');
  const isDashboard = pathname?.startsWith('/dashboard');
  const isReceiver = pathname?.startsWith('/receiver');

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200/80 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-2.5 focus:outline-none">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-700 text-white">
            <Activity className="h-4 w-4" />
          </div>
          <span className="text-base font-semibold tracking-tight text-slate-900">
            ReferVoice
          </span>
        </Link>

        <nav className="flex items-center gap-1.5" aria-label="Primary navigation">
          {user?.role === 'REFERRER' && (
            <>
              <Button asChild variant={pathname === '/' ? 'secondary' : 'ghost'} size="sm">
                <Link href="/">
                  <Mic className="h-4 w-4" />
                  <span>Home</span>
                </Link>
              </Button>
              <Button
                asChild
                variant={pathname?.startsWith('/new') ? 'secondary' : 'ghost'}
                size="sm"
              >
                <Link href="/new">
                  <Plus className="h-4 w-4" />
                  <span>New Referral</span>
                </Link>
              </Button>
            </>
          )}

          {user?.role === 'RECEIVER' && (
            <Button asChild variant={isReceiver ? 'secondary' : 'ghost'} size="sm">
              <Link href="/receiver">
                <Inbox className="h-4 w-4" />
                <span>Hospital Inbox</span>
              </Link>
            </Button>
          )}

          {user?.role === 'ADMIN' && (
            <Button asChild variant={isDashboard ? 'secondary' : 'ghost'} size="sm">
              <Link href="/dashboard">
                <LayoutDashboard className="h-4 w-4" />
                <span>Command Center</span>
              </Link>
            </Button>
          )}

          {user ? (
            <div className="ml-2 flex items-center gap-2 border-l border-slate-200 pl-3">
              <Badge variant="outline" className="hidden sm:inline-flex font-normal text-slate-600">
                {user.name} • {user.role}
              </Badge>
              <Button type="button" variant="ghost" size="sm" onClick={handleLogout}>
                <LogOut className="h-4 w-4" />
                <span>Sign Out</span>
              </Button>
            </div>
          ) : (
            !isLoginPage && (
              <Button
                asChild
                size="sm"
                className="bg-sky-700 text-white hover:bg-sky-800"
              >
                <Link href="/login">Sign In</Link>
              </Button>
            )
          )}
        </nav>
      </div>
    </header>
  );
}
