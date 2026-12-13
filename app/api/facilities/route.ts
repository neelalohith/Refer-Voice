import crypto from 'node:crypto';
import { CapacityStatus, FacilityLevel, FacilityRole } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';
import { VALID_CAPACITIES } from '@/lib/constants';
import { prisma } from '@/lib/prisma';
import { serializeFacility } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

const VALID_LEVELS = new Set<FacilityLevel>(['PHC', 'CHC', 'DH', 'MC', 'Private']);
const VALID_ROLES = new Set<FacilityRole>(['referrer', 'receiver']);

export async function GET() {
  try {
    const rows = await prisma.facility.findMany({
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
    const nowMs = Date.now();
    return NextResponse.json({
      facilities: rows.map((f) => serializeFacility(f, nowMs)),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Database error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getServerSession();
    if (!user || user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'District Admin role is required to register facilities.' },
        { status: user ? 403 : 401 }
      );
    }
    const body = (await req.json()) as {
      name?: unknown;
      level?: unknown;
      role?: unknown;
      lat?: unknown;
      lon?: unknown;
      services?: unknown;
      schemes?: unknown;
      capacity?: unknown;
      beds?: unknown;
      phone?: unknown;
      address?: unknown;
    };

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const address = typeof body.address === 'string' ? body.address.trim() : '';

    if (!name || !phone || !address) {
      return NextResponse.json(
        { error: 'Facility name, phone, and address are required.' },
        { status: 400 }
      );
    }

    const level = body.level as FacilityLevel;
    const role = (body.role || (level === 'PHC' ? 'referrer' : 'receiver')) as FacilityRole;
    if (!VALID_LEVELS.has(level)) {
      return NextResponse.json({ error: 'Invalid facility level.' }, { status: 400 });
    }
    if (!VALID_ROLES.has(role)) {
      return NextResponse.json({ error: 'Invalid facility role.' }, { status: 400 });
    }

    const lat = Number(body.lat);
    const lon = Number(body.lon);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      return NextResponse.json(
        { error: 'Valid latitude and longitude coordinates are required.' },
        { status: 400 }
      );
    }

    const capacity = (body.capacity || 'available') as CapacityStatus;
    if (!VALID_CAPACITIES.includes(capacity)) {
      return NextResponse.json({ error: 'Invalid capacity value.' }, { status: 400 });
    }

    const beds = Number(body.beds ?? 0);
    if (!Number.isFinite(beds) || beds < 0 || beds > 1000) {
      return NextResponse.json({ error: 'Beds must be between 0 and 1000.' }, { status: 400 });
    }

    const services = Array.isArray(body.services)
      ? body.services.map((s) => String(s).trim()).filter(Boolean)
      : [];
    const schemes = Array.isArray(body.schemes)
      ? body.schemes.map((s) => String(s).trim()).filter(Boolean)
      : ['PMJAY', 'state scheme', 'cash'];

    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    const id = `${slug || 'fac'}-${crypto.randomBytes(2).toString('hex')}`;

    const created = await prisma.facility.create({
      data: {
        id,
        name,
        level,
        role,
        lat,
        lon,
        services,
        schemes,
        capacity,
        beds: Math.round(beds),
        phone,
        address,
        source: 'manual',
        capabilitiesVerified: true,
        capacityVerified: true,
      },
    });

    return NextResponse.json({ facility: serializeFacility(created) }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to register facility.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
