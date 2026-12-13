import React from 'react';
import { ReferrerHomeClient } from '@/components/ReferrerHomeClient';
import { prisma } from '@/lib/prisma';
import { serializeFacility } from '@/lib/serializers';
import { FacilityDTO } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function ReferrerHomePage() {
  let dbConnected = false;
  let dbError: string | null = null;
  let facilities: FacilityDTO[] = [];
  let totalFacilityCount = 0;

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
  } catch (err) {
    dbConnected = false;
    dbError = err instanceof Error ? err.message : 'Unable to reach PostgreSQL';
  }

  return (
    <ReferrerHomeClient
      initialFacilities={facilities}
      initialTotalFacilities={totalFacilityCount}
      dbConnected={dbConnected}
      dbError={dbError}
    />
  );
}
