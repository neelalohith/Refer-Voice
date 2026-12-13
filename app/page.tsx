import { redirect } from 'next/navigation';
import React from 'react';
import { ReferrerHomeClient } from '@/components/ReferrerHomeClient';
import { RoleLandingClient } from '@/components/RoleLandingClient';
import { getAiTriageConfig } from '@/lib/ai-triage';
import { getServerSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';
import { FacilityDTO, ReferralDTO } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function ReferrerHomePage() {
  const user = await getServerSession();

  // Signed-out visitors see the clean, minimal landing page (strictly separated from /login and internal details)
  if (!user) {
    return <RoleLandingClient />;
  }

  // Route signed-in RECEIVER and ADMIN directly to their dedicated role workspaces
  if (user.role === 'RECEIVER') {
    redirect('/receiver');
  }
  if (user.role === 'ADMIN') {
    redirect('/dashboard');
  }

  const ai = getAiTriageConfig();
  let dbConnected = false;
  let dbError: string | null = null;
  let facilities: FacilityDTO[] = [];
  let totalFacilityCount = 0;
  let myReferrals: ReferralDTO[] = [];

  try {
    const [rows, count] = await Promise.all([
      prisma.facility.findMany({
        where: {
          OR: [{ role: 'referrer' }, { level: 'PHC' }],
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      prisma.facility.count(),
    ]);
    const nowMs = Date.now();
    facilities = rows.map((f) => serializeFacility(f, nowMs));
    totalFacilityCount = count;
    dbConnected = true;

    const refRows = await prisma.referral.findMany({
      where: {
        OR: [
          { createdByUserId: user.id },
          ...(user.facilityId ? [{ referrerFacilityId: user.facilityId }] : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
      },
    });
    myReferrals = refRows.map((r) => serializeReferral(r, { includeAccessToken: true }));
  } catch (err) {
    dbConnected = false;
    dbError = err instanceof Error ? err.message : 'Unable to reach PostgreSQL';
  }

  return (
    <ReferrerHomeClient
      initialFacilities={facilities}
      initialTotalFacilities={totalFacilityCount}
      initialMyReferrals={myReferrals}
      dbConnected={dbConnected}
      dbError={dbError}
      aiTriageLabel={ai.configured ? ai.model : null}
    />
  );
}
