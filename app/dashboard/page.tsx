import React from 'react';
import { DashboardClient } from '@/components/DashboardClient';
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
        orderBy: [{ role: 'asc' }, { name: 'asc' }],
      }),
    ]);

    const nowMs = Date.now();
    referrals = referralRows.map((row) => serializeReferral(row));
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
