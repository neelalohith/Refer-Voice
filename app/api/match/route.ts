import { NextRequest, NextResponse } from 'next/server';
import { matchFacilities } from '@/lib/match';
import { matchFacilitiesWithFallback } from '@/lib/spatial-match';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      serviceNeeded?: unknown;
      scheme?: unknown;
      fromFacilityId?: unknown;
      fromLat?: unknown;
      fromLon?: unknown;
    };

    if (body.serviceNeeded !== undefined && !Array.isArray(body.serviceNeeded)) {
      return NextResponse.json(
        { error: 'serviceNeeded must be an array of service IDs.' },
        { status: 400 }
      );
    }

    const fromFacilityId =
      typeof body.fromFacilityId === 'string' && body.fromFacilityId.trim()
        ? body.fromFacilityId.trim()
        : null;

    if (fromFacilityId) {
      const origin = await prisma.facility.findUnique({ where: { id: fromFacilityId } });
      if (!origin) {
        return NextResponse.json(
          { error: `Unknown fromFacilityId: ${fromFacilityId}` },
          { status: 400 }
        );
      }
    }

    const fromLat =
      typeof body.fromLat === 'number' && Number.isFinite(body.fromLat) ? body.fromLat : null;
    const fromLon =
      typeof body.fromLon === 'number' && Number.isFinite(body.fromLon) ? body.fromLon : null;

    const nowMs = Date.now();
    const options = {
      serviceNeeded: (body.serviceNeeded as string[] | undefined) || [],
      scheme: typeof body.scheme === 'string' ? body.scheme : null,
      fromFacilityId,
      fromLat,
      fromLon,
      nowMs,
    };
    const { result, usedPostgis } = await matchFacilitiesWithFallback(options);
    if (!usedPostgis) console.warn('PostGIS matching unavailable; using the Haversine fallback.');

    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Hospital matching failed.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
