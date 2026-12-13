import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import { matchFacilities } from '@/lib/match';
import { computeDefaultExpiry, generateTokenNonce } from '@/lib/privacy';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';
import { matchFacilitiesWithFallback } from '@/lib/spatial-match';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }
    if (session.role !== 'REFERRER' && session.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Only referring clinicians or administrators can reroute referrals.' }, { status: 403 });
    }

    const { id } = await context.params;
    const body = (await req.json()) as { facilityId?: unknown };
    if (typeof body.facilityId !== 'string' || !body.facilityId.trim()) {
      return NextResponse.json({ error: 'Select an alternative hospital.' }, { status: 400 });
    }
    const referral = await prisma.referral.findUnique({
      where: { id },
      include: { transferAttempts: true },
    });
    if (!referral) return NextResponse.json({ error: 'Referral not found.' }, { status: 404 });
    if (!canUserAccessReferral(session, referral)) {
      return NextResponse.json({ error: 'Access denied for this referral.' }, { status: 403 });
    }
    if (referral.status !== 'declined') {
      return NextResponse.json({ error: 'This referral is not awaiting rerouting.' }, { status: 409 });
    }

    const facility = await prisma.facility.findUnique({ where: { id: body.facilityId } });
    if (!facility || facility.role === 'referrer' || facility.level === 'PHC' ||
      facility.capacity !== 'available' || !facility.capacityVerified) {
      return NextResponse.json({ error: 'Selected destination is no longer verified as available.' }, { status: 409 });
    }
    const nowMs = Date.now();
    const { result: matches } = await matchFacilitiesWithFallback({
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
    if (!matches.matches.some((match) => match.id === facility.id)) {
      return NextResponse.json({ error: 'Selected destination is not among the current verified matches. Refresh alternatives.' }, { status: 409 });
    }

    const receiverToken = crypto.randomBytes(32).toString('base64url');
    const updated = await prisma.$transaction(async (tx) => {
      const current = await tx.referral.findUnique({ where: { id }, include: { transferAttempts: true } });
      if (!current || current.status !== 'declined') throw new Error('CONFLICT: Referral is no longer awaiting rerouting.');
      const currentFacility = await tx.facility.findUnique({ where: { id: body.facilityId as string } });
      if (!currentFacility || currentFacility.capacity !== 'available' || !currentFacility.capacityVerified ||
        current.transferAttempts.some((item) => item.facilityId === currentFacility.id)) {
        throw new Error('CONFLICT: Destination is no longer a verified available alternative. Refresh alternatives.');
      }
      const currentFacilities = await tx.facility.findMany();
      const currentMatch = matchFacilities({
        facilities: currentFacilities.map((item) => serializeFacility(item, Date.now())),
        serviceNeeded: current.serviceNeeded,
        scheme: current.scheme,
        fromFacilityId: current.referrerFacilityId,
        fromLat: current.originLat,
        fromLon: current.originLon,
        excludedFacilityIds: current.transferAttempts.map((item) => item.facilityId),
        requireVerifiedAvailableCapacity: true,
        requireVerifiedCapabilities: true,
      });
      if (!currentMatch.matches.some((match) => match.id === currentFacility.id)) {
        throw new Error('CONFLICT: Destination is no longer among the current verified matches. Refresh alternatives.');
      }
      const currentSequence = Math.max(0, ...current.transferAttempts.map((attempt) => attempt.sequence)) + 1;
      const attempt = await tx.transferAttempt.create({
        data: { referralId: id, facilityId: currentFacility.id, sequence: currentSequence, status: 'sent', receiverToken },
      });
      const accessTokenNonce = generateTokenNonce();
      const accessTokenExpiresAt = computeDefaultExpiry();
      await tx.referral.update({
        where: { id },
        data: {
          chosenFacilityId: currentFacility.id,
          status: 'sent',
          accessTokenNonce,
          accessTokenExpiresAt,
          accessRevokedAt: null,
          timeline: {
            create: [
              { event: `Reroute attempt ${currentSequence} dispatched to ${currentFacility.name}`, status: 'sent', note: `Previous declined destinations excluded: ${current.transferAttempts.map((item) => item.facilityId).join(', ')}` },
              { event: `New receiving pre-alert created for attempt ${currentSequence}`, status: 'sent' },
            ],
          },
        },
      });
      return { attempt };
    });
    const row = await prisma.referral.findUniqueOrThrow({
      where: { id },
      include: { timeline: true, referrerFacility: true, chosenFacility: true, transferAttempts: true },
    });
    return NextResponse.json({
      referral: serializeReferral(row, { maskPii: session.role === 'ADMIN' }),
      receiverUrl: session.role === 'ADMIN' ? `/r/${id}?attempt=${updated.attempt.id}&token=${encodeURIComponent(receiverToken)}` : undefined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reroute referral.';
    return NextResponse.json({ error: msg.replace(/^CONFLICT:\s*/, '') }, { status: msg.startsWith('CONFLICT:') ? 409 : 500 });
  }
}
