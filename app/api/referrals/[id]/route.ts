import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';
import { isCurrentAttemptAuthorized } from '@/lib/transfer-attempt';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const viewer = req.nextUrl.searchParams.get('viewer');
    const attemptId = req.nextUrl.searchParams.get('attempt');
    const receiverToken = req.nextUrl.searchParams.get('token');

    let referral = await prisma.referral.findUnique({
      where: { id },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
        transferAttempts: true,
      },
    });

    if (!referral) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
    }

    if (viewer === 'receiver' && !isCurrentAttemptAuthorized(referral.transferAttempts, attemptId, receiverToken)) {
      return NextResponse.json({ error: 'This receiving link belongs to an earlier transfer attempt.' }, { status: 409 });
    }

    if (viewer === 'receiver' && referral.status === 'sent') {
      referral = await prisma.referral.update({
        where: { id },
        data: {
          status: 'seen',
          timeline: {
            create: {
              event: 'Opened by receiving doctor',
              status: 'seen',
            },
          },
          ...(referral.transferAttempts.length
            ? { transferAttempts: { update: { where: { id: referral.transferAttempts.reduce((latest, item) => item.sequence > latest.sequence ? item : latest).id }, data: { status: 'seen' } } } }
            : {}),
        },
        include: {
          timeline: true,
          referrerFacility: true,
          chosenFacility: true,
          transferAttempts: true,
        },
      });
    }

    const nowMs = Date.now();
    return NextResponse.json({
      referral: serializeReferral(referral),
      referrerFacility: referral.referrerFacility
        ? serializeFacility(referral.referrerFacility, nowMs)
        : null,
      chosenFacility: referral.chosenFacility
        ? serializeFacility(referral.chosenFacility, nowMs)
        : null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to fetch referral.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
