import { CapacityStatus } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { canUserModifyFacility, getServerSession } from '@/lib/auth';
import { VALID_CAPACITIES } from '@/lib/constants';
import { prisma } from '@/lib/prisma';
import { serializeFacility } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getServerSession();
    if (!canUserModifyFacility(user, id)) {
      return NextResponse.json(
        { error: 'Only District Admins or this hospital’s assigned officer can update bed capacity.' },
        { status: user ? 403 : 401 }
      );
    }
    const existing = await prisma.facility.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: `Facility not found: ${id}` }, { status: 404 });
    }

    const body = (await req.json()) as { capacity?: CapacityStatus; beds?: unknown };
    const { capacity, beds } = body;

    if (!capacity || !VALID_CAPACITIES.includes(capacity)) {
      return NextResponse.json(
        {
          error: `Invalid capacity "${capacity}". Expected one of: ${VALID_CAPACITIES.join(', ')}.`,
        },
        { status: 400 }
      );
    }

    let nextBeds = existing.beds;
    if (beds !== undefined) {
      const parsedBeds = Number(beds);
      if (!Number.isFinite(parsedBeds) || parsedBeds < 0 || parsedBeds > 10_000) {
        return NextResponse.json(
          { error: 'Invalid beds count; must be a number between 0 and 10000.' },
          { status: 400 }
        );
      }
      nextBeds = Math.round(parsedBeds);
    } else if (capacity === 'unavailable') {
      nextBeds = 0;
    }

    const updated = await prisma.facility.update({
      where: { id },
      data: { capacity, beds: nextBeds, capacityVerified: true },
    });

    return NextResponse.json({ facility: serializeFacility(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update capacity.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
