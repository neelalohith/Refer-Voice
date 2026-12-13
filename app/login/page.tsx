import React, { Suspense } from 'react';
import { LoginClient } from '@/components/LoginClient';
import { prisma } from '@/lib/prisma';
import { serializeFacility } from '@/lib/serializers';
import { FacilityDTO } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  let facilities: FacilityDTO[] = [];
  try {
    const rows = await prisma.facility.findMany({
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const nowMs = Date.now();
    facilities = rows.map((f) => serializeFacility(f, nowMs));
  } catch {
    // Allow login page to render even if DB is temporarily unreachable
  }

  return (
    <Suspense fallback={null}>
      <LoginClient facilities={facilities} />
    </Suspense>
  );
}
