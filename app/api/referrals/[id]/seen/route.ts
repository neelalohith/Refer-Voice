import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { serializeReferral } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const existing = await prisma.referral.findUnique({
      where: { id },
      include: { timeline: true, referrerFacility: true, chosenFacility: true },
    });

    if (!existing) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
    }

    if (existing.status === 'sent') {
      const updated = await prisma.referral.update({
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
        include: { timeline: true, referrerFacility: true, chosenFacility: true },
      });
      return NextResponse.json({ referral: serializeReferral(updated) });
    }

    return NextResponse.json({ referral: serializeReferral(existing) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to mark referral seen.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
