import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { matchFacilitiesWithFallback } from '@/lib/spatial-match';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const referral = await prisma.referral.findUnique({
      where: { id },
      include: { transferAttempts: true },
    });
    if (!referral) return NextResponse.json({ error: 'Referral not found.' }, { status: 404 });
    if (referral.status !== 'declined') {
      return NextResponse.json({ error: 'Alternatives can be requested after a decline.' }, { status: 409 });
    }
    const nowMs = Date.now();
    const { result } = await matchFacilitiesWithFallback({
      serviceNeeded: referral.serviceNeeded,
      scheme: referral.scheme,
      fromFacilityId: referral.referrerFacilityId,
      fromLat: referral.originLat,
      fromLon: referral.originLon,
      excludedFacilityIds: referral.transferAttempts.map((attempt) => attempt.facilityId),
      requireVerifiedAvailableCapacity: true,
      requireVerifiedCapabilities: true,
      nowMs,
    });
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to find alternatives.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
