import { NextRequest, NextResponse } from 'next/server';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { matchFacilitiesWithFallback } from '@/lib/spatial-match';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }
    if (session.role !== 'REFERRER' && session.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Only referring clinicians or administrators can request reroute alternatives.' }, { status: 403 });
    }

    const { id } = await context.params;
    const referral = await prisma.referral.findUnique({
      where: { id },
      include: { transferAttempts: true },
    });
    if (!referral) return NextResponse.json({ error: 'Referral not found.' }, { status: 404 });
    if (!canUserAccessReferral(session, referral)) {
      return NextResponse.json({ error: 'Access denied for this referral.' }, { status: 403 });
    }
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
