import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { serializeReferral } from '@/lib/serializers';
import { isCurrentAttemptAuthorized } from '@/lib/transfer-attempt';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const existing = await prisma.referral.findUnique({
      where: { id },
      include: { timeline: true, referrerFacility: true, chosenFacility: true, transferAttempts: true },
    });

    if (!existing) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
    }

    if (!isCurrentAttemptAuthorized(existing.transferAttempts, req.nextUrl.searchParams.get('attempt'), req.nextUrl.searchParams.get('token'))) {
      return NextResponse.json({ error: 'A current receiving-hospital link is required.' }, { status: 403 });
    }

    if (existing.status === 'sent') {
      const updated = await prisma.$transaction(async (tx) => {
        const changed = await tx.referral.updateMany({ where: { id, status: 'sent' }, data: { status: 'seen' } });
        if (changed.count === 1) {
          await tx.referralTimeline.create({ data: { referralId: id, event: 'Opened by receiving doctor', status: 'seen' } });
          const active = existing.transferAttempts.reduce((latest, item) => item.sequence > latest.sequence ? item : latest);
          await tx.transferAttempt.updateMany({ where: { id: active.id, status: 'sent' }, data: { status: 'seen' } });
        }
        return tx.referral.findUniqueOrThrow({
          where: { id },
          include: { timeline: true, referrerFacility: true, chosenFacility: true, transferAttempts: true },
        });
      });
      return NextResponse.json({ referral: serializeReferral(updated) });
    }

    return NextResponse.json({ referral: serializeReferral(existing) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to mark referral seen.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
