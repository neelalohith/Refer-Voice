import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { serializeFacility } from '@/lib/serializers';
import { matchFacilities } from '@/lib/match';
import type { FacilityDTO, MatchResponse } from '@/lib/types';

type MatchOptions = {
  serviceNeeded: string[];
  scheme: string | null;
  fromFacilityId: string | null;
  fromLat: number | null;
  fromLon: number | null;
  nowMs?: number;
  excludedFacilityIds?: string[];
  requireVerifiedAvailableCapacity?: boolean;
  requireVerifiedCapabilities?: boolean;
};

function searchRadiiKm(): number[] {
  const configured = process.env.HOSPITAL_SEARCH_RADII_KM;
  const parsed = configured
    ?.split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value) && value > 0 && value <= 25_000);
  const values = parsed?.length ? parsed : [50, 250, 1_000, 5_000];
  return [...new Set([...values, 25_000])].sort((a, b) => a - b);
}

export async function matchFacilitiesSpatially(
  options: MatchOptions
): Promise<{ result: MatchResponse; usedPostgis: boolean }> {
  const nowMs = options.nowMs ?? Date.now();
  const registeredOrigin = options.fromFacilityId
    ? await prisma.facility.findUnique({ where: { id: options.fromFacilityId } })
    : null;
  const lat = options.fromLat ?? registeredOrigin?.lat ?? null;
  const lon = options.fromLon ?? registeredOrigin?.lon ?? null;

  if (
    lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon) ||
    lat < -90 || lat > 90 || lon < -180 || lon > 180
  ) {
    const rows = await prisma.facility.findMany();
    return {
      result: matchFacilities({
        facilities: rows.map((row) => serializeFacility(row, nowMs)),
        ...options,
        nowMs,
      }),
      usedPostgis: false,
    };
  }

  const point = Prisma.sql`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)::geography`;
  for (const radiusKm of searchRadiiKm()) {
    const includeOrigin = registeredOrigin
      ? Prisma.sql` OR f."id" = ${registeredOrigin.id}`
      : Prisma.empty;
    const spatialRows = await prisma.$queryRaw<Array<{
      id: string; name: string; level: string; role: string; lat: number; lon: number;
      services: string[]; schemes: string[]; capacity: string; beds: number; phone: string;
      address: string; source: string; osmId: string | null; operator: string | null;
      capabilitiesVerified: boolean; capacityVerified: boolean; updatedAt: Date;
      distanceKm: number | null;
    }>>(Prisma.sql`
      SELECT f."id", f."name", f."level", f."role", f."lat", f."lon", f."services",
        f."schemes", f."capacity", f."beds", f."phone", f."address", f."source", f."osmId",
        f."operator", f."capabilitiesVerified", f."capacityVerified", f."updatedAt",
        ST_Distance(f."location", ${point}) / 1000.0 AS "distanceKm"
      FROM "Facility" f
      WHERE (f."location" IS NOT NULL AND ST_DWithin(f."location", ${point}, ${radiusKm * 1000})${includeOrigin})
      ORDER BY ST_Distance(f."location", ${point}) NULLS LAST
    `);
    const distanceByFacilityId = new Map(
      spatialRows.filter((row) => row.distanceKm !== null).map((row) => [row.id, Number(row.distanceKm)])
    );
    const result = matchFacilities({
      facilities: spatialRows.map((row) => ({
        id: row.id, name: row.name, level: row.level as FacilityDTO['level'], role: row.role as FacilityDTO['role'],
        lat: row.lat, lon: row.lon, services: row.services, schemes: row.schemes,
        capacity: row.capacity as FacilityDTO['capacity'], beds: row.beds, phone: row.phone,
        address: row.address, source: row.source, osmId: row.osmId, operator: row.operator,
        capabilitiesVerified: row.capabilitiesVerified, capacityVerified: row.capacityVerified,
        updatedAt: row.updatedAt.toISOString(),
      })),
      ...options,
      nowMs,
      distanceByFacilityId,
    });
    // Three exact matches within a radius are sufficient: all excluded facilities
    // are farther away, while clinical tier remains ahead of distance.
    if (result.matches.filter((match) => match.matchTier === 'exact').length >= 3 || radiusKm === 25_000) {
      return { result, usedPostgis: true };
    }
  }

  throw new Error('Spatial hospital search did not reach its configured maximum radius.');
}

/** The spatial index is preferred; preserve the tested Haversine path on database failure. */
export async function matchFacilitiesWithFallback(
  options: MatchOptions
): Promise<{ result: MatchResponse; usedPostgis: boolean }> {
  try {
    return await matchFacilitiesSpatially(options);
  } catch {
    const rows = await prisma.facility.findMany();
    return {
      result: matchFacilities({
        facilities: rows.map((row) => serializeFacility(row, options.nowMs ?? Date.now())),
        ...options,
      }),
      usedPostgis: false,
    };
  }
}
