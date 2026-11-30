import { NextRequest, NextResponse } from 'next/server';
import { syncOsmFacilitiesToDb } from '@/lib/osm-sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      lat?: unknown;
      lon?: unknown;
      query?: unknown;
      radiusKm?: unknown;
    };

    const hasCoords =
      typeof body.lat === 'number' &&
      Number.isFinite(body.lat) &&
      typeof body.lon === 'number' &&
      Number.isFinite(body.lon);

    const query = typeof body.query === 'string' ? body.query.trim() : '';

    if (!hasCoords && !query) {
      return NextResponse.json(
        {
          error:
            'Provide either live GPS coordinates (lat, lon) or a city/district/pincode search query.',
        },
        { status: 400 }
      );
    }

    if (hasCoords) {
      const lat = body.lat as number;
      const lon = body.lon as number;
      if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return NextResponse.json(
          { error: 'GPS coordinates are out of valid latitude/longitude bounds.' },
          { status: 400 }
        );
      }
    }

    const radiusKm =
      body.radiusKm !== undefined && Number.isFinite(Number(body.radiusKm))
        ? Number(body.radiusKm)
        : 10;

    const result = await syncOsmFacilitiesToDb({
      lat: hasCoords ? (body.lat as number) : undefined,
      lon: hasCoords ? (body.lon as number) : undefined,
      query: query || undefined,
      radiusKm,
    });

    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OpenStreetMap hospital sync failed.';
    const isNotFound = /No location found/i.test(msg);
    return NextResponse.json({ error: msg }, { status: isNotFound ? 404 : 502 });
  }
}
