import Link from 'next/link';
import { redirect } from 'next/navigation';
import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { DashboardClient } from '@/components/DashboardClient';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import {
  computeDashboardStats,
  serializeFacility,
  serializeReferral,
} from '@/lib/serializers';
import { DashboardStats, FacilityDTO, ReferralDTO } from '@/lib/types';

export const dynamic = 'force-dynamic';

const EMPTY_STATS: DashboardStats = {
  total: 0,
  byStatus: {
    draft: 0,
    sent: 0,
    seen: 0,
    acknowledged: 0,
    accepted: 0,
    need_info: 0,
    declined: 0,
    outcome: 0,
  },
  avgMinutesToAccept: null,
  outcomeFeedbackPercent: 0,
  avgNoteSeconds: null,
};

export default async function DashboardPage() {
  const user = await getServerSession();
  if (!user) {
    redirect('/login?next=/dashboard');
  }
  if (user.role !== 'ADMIN') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <Card className="border-rose-200 shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-rose-600" />
              <span>District Command Admin Access Required</span>
            </CardTitle>
            <CardDescription>
              You are signed in as <strong>{user.name}</strong> ({user.role}). The District Command
              Center is strictly restricted to District Health Admins.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href={user.role === 'RECEIVER' ? '/receiver' : '/'}>
                Go to Your Authorized View
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  let dbConnected = false;
  let dbError: string | null = null;
  let referrals: ReferralDTO[] = [];
  let facilities: FacilityDTO[] = [];
  let stats: DashboardStats = EMPTY_STATS;

  try {
    const [referralRows, facilityRows] = await Promise.all([
      prisma.referral.findMany({
        orderBy: { createdAt: 'desc' },
        include: {
          timeline: true,
          referrerFacility: true,
          chosenFacility: true,
        },
      }),
      prisma.facility.findMany({
        orderBy: [{ role: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const nowMs = Date.now();
    referrals = referralRows.map((r) => serializeReferral(r, { maskPii: true }));
    stats = computeDashboardStats(referrals);
    facilities = facilityRows.map((f) => serializeFacility(f, nowMs));
    dbConnected = true;
  } catch (err) {
    dbConnected = false;
    dbError = err instanceof Error ? err.message : 'Unable to reach PostgreSQL';
  }

  return (
    <DashboardClient
      initialReferrals={referrals}
      initialStats={stats}
      initialFacilities={facilities}
      dbConnected={dbConnected}
      dbError={dbError}
    />
  );
}
