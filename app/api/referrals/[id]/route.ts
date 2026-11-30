import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const viewer = req.nextUrl.searchParams.get('viewer');

    let referral = await prisma.referral.findUnique({
      where: { id },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
      },
    });

    if (!referral) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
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
        },
        include: {
          timeline: true,
          referrerFacility: true,
          chosenFacility: true,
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
