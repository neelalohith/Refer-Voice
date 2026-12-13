import { CapacityStatus, FacilityLevel, FacilityRole } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { canUserModifyFacility, getServerSession } from '@/lib/auth';
import { VALID_CAPACITIES } from '@/lib/constants';
import { prisma } from '@/lib/prisma';
import { serializeFacility } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

const VALID_LEVELS = new Set<FacilityLevel>(['PHC', 'CHC', 'DH', 'MC', 'Private']);
const VALID_ROLES = new Set<FacilityRole>(['referrer', 'receiver']);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getServerSession();
    if (!canUserModifyFacility(user, id)) {
      return NextResponse.json(
        { error: 'Only District Admins or this hospital’s assigned officer can modify capabilities.' },
        { status: user ? 403 : 401 }
      );
    }
    const existing = await prisma.facility.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: `Facility not found: ${id}` }, { status: 404 });
    }

    const body = (await req.json()) as {
      name?: unknown;
      level?: unknown;
      role?: unknown;
      phone?: unknown;
      address?: unknown;
      beds?: unknown;
      capacity?: unknown;
      services?: unknown;
      schemes?: unknown;
      capabilitiesVerified?: unknown;
    };

    const data: Record<string, unknown> = {};

    if (typeof body.name === 'string' && body.name.trim()) {
      data.name = body.name.trim();
    }
    if (body.level !== undefined) {
      if (!VALID_LEVELS.has(body.level as FacilityLevel)) {
        return NextResponse.json({ error: 'Invalid facility level.' }, { status: 400 });
      }
      data.level = body.level as FacilityLevel;
    }
    if (body.role !== undefined) {
      if (!VALID_ROLES.has(body.role as FacilityRole)) {
        return NextResponse.json({ error: 'Invalid facility role.' }, { status: 400 });
      }
      data.role = body.role as FacilityRole;
    }
    if (typeof body.phone === 'string') {
      data.phone = body.phone.trim();
    }
    if (typeof body.address === 'string' && body.address.trim()) {
      data.address = body.address.trim();
    }
    if (body.beds !== undefined) {
      const parsedBeds = Number(body.beds);
      if (!Number.isFinite(parsedBeds) || parsedBeds < 0 || parsedBeds > 10_000) {
        return NextResponse.json(
          { error: 'Beds must be a number between 0 and 10000.' },
          { status: 400 }
        );
      }
      data.beds = Math.round(parsedBeds);
    }
    if (body.capacity !== undefined) {
      const cap = body.capacity as CapacityStatus;
      if (!VALID_CAPACITIES.includes(cap)) {
        return NextResponse.json({ error: 'Invalid capacity status.' }, { status: 400 });
      }
      data.capacity = cap;
      data.capacityVerified = true;
    }
    if (body.services !== undefined) {
      if (!Array.isArray(body.services)) {
        return NextResponse.json({ error: 'services must be an array.' }, { status: 400 });
      }
      data.services = body.services.map((s) => String(s).trim()).filter(Boolean);
    }
    if (body.schemes !== undefined) {
      if (!Array.isArray(body.schemes)) {
        return NextResponse.json({ error: 'schemes must be an array.' }, { status: 400 });
      }
      data.schemes = body.schemes.map((s) => String(s).trim()).filter(Boolean);
    }

    if (typeof body.capabilitiesVerified === 'boolean') {
      data.capabilitiesVerified = body.capabilitiesVerified;
    } else if (body.services !== undefined || body.beds !== undefined || body.schemes !== undefined) {
      data.capabilitiesVerified = true;
    }

    const updated = await prisma.facility.update({
      where: { id },
      data,
    });

    return NextResponse.json({ facility: serializeFacility(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update facility details.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getServerSession();
    if (!user || user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'District Admin role is required to delete facilities.' },
        { status: user ? 403 : 401 }
      );
    }
    const refCount = await prisma.referral.count({
      where: { OR: [{ referrerFacilityId: id }, { chosenFacilityId: id }] },
    });
    const attemptCount = await prisma.transferAttempt.count({ where: { facilityId: id } });
    if (refCount > 0 || attemptCount > 0) {
      return NextResponse.json(
        { error: `Cannot delete facility ${id} because ${refCount} referral(s) reference it.` },
        { status: 409 }
      );
    }
    await prisma.facility.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to delete facility.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
