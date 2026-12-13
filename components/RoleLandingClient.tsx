'use client';

import Link from 'next/link';
import React from 'react';
import { ArrowRight, Building2, Mic, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export function RoleLandingClient() {
  const highlights = [
    {
      icon: Mic,
      title: 'Voice to SBAR',
      desc: 'Dictate patient handoffs in 6 Indian languages and verify a clear clinical summary.',
    },
    {
      icon: Building2,
      title: 'Smart Hospital Routing',
      desc: 'Match patients with the nearest capable receiving hospital in seconds.',
    },
    {
      icon: ShieldCheck,
      title: 'Private & Role-Based',
      desc: 'Separate, secure workspaces for referring clinicians, receiving hospitals, and admins.',
    },
  ] as const;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-sky-50/50 via-white to-slate-50/70">
      <div className="mx-auto flex max-w-5xl flex-col items-center px-4 py-16 text-center sm:px-6 sm:py-24 lg:px-8">
        {/* Subtle Clinical Eyebrow */}
        <span className="inline-flex items-center gap-2 rounded-full border border-sky-200/80 bg-sky-50/80 px-3.5 py-1 text-xs font-medium text-sky-800">
          Voice-First Clinical Referral Platform
        </span>

        {/* Calm, High-Contrast Headline */}
        <h1 className="mt-6 max-w-3xl text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl sm:leading-[1.15]">
          Faster, clearer{' '}
          <span className="text-sky-700">hospital referrals.</span>
        </h1>

        <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg">
          Capture multilingual clinical handoffs by voice, route patients to the right hospital,
          and close the care loop securely.
        </p>

        {/* Single Focused Primary CTA (Sign In lives cleanly in the top navbar) */}
        <div className="mt-9 flex items-center justify-center">
          <Button asChild size="lg" className="bg-sky-700 px-8 text-white hover:bg-sky-800">
            <Link href="/login?mode=register">
              <span>Get Started</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>

        {/* 3 Minimal, Jargon-Free Value Cards */}
        <div className="mt-16 grid w-full gap-5 text-left sm:grid-cols-3">
          {highlights.map((item) => {
            const Icon = item.icon;
            return (
              <Card
                key={item.title}
                className="rounded-2xl border-slate-200/80 bg-white/90 shadow-xs"
              >
                <CardContent className="space-y-3 p-6">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h2 className="text-base font-semibold text-slate-900">{item.title}</h2>
                  <p className="text-sm leading-relaxed text-slate-600">{item.desc}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}
