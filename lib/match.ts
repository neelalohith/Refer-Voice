import {
  CapacityStatus,
  FacilityDTO,
  FacilityMatch,
  FacilityMatchTier,
  MatchFallback,
  MatchResponse,
} from './types';

const EARTH_RADIUS_KM = 6371;

export function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const a =
    sinLat * sinLat +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      sinLon *
      sinLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

function distanceFromOrigin(lat1: number, lon1: number): (lat2: number, lon2: number) => number {
  const latitude1 = toRadians(lat1);
  const longitude1 = toRadians(lon1);
  const cosineLatitude1 = Math.cos(latitude1);
  return (lat2, lon2) => {
    const dLat = toRadians(lat2) - latitude1;
    const dLon = toRadians(lon2) - longitude1;
    const sinLat = Math.sin(dLat / 2);
    const sinLon = Math.sin(dLon / 2);
    const a = Math.min(1, sinLat * sinLat + cosineLatitude1 * Math.cos(toRadians(lat2)) * sinLon * sinLon);
    return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };
}

export function formatUpdatedAgo(updatedAt: string, nowMs = Date.now()): string {
  const ts = Date.parse(updatedAt);
  if (Number.isNaN(ts)) return 'updated recently';
  const diffMin = Math.max(0, Math.round((nowMs - ts) / 60_000));
  if (diffMin < 1) return 'updated just now';
  if (diffMin < 60) return `updated ${diffMin} min ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `updated ${diffHr} hr ago`;
  const diffDays = Math.round(diffHr / 24);
  return `updated ${diffDays} d ago`;
}

function capacityWeight(capacity: CapacityStatus): number {
  if (capacity === 'available') return 0;
  if (capacity === 'limited') return 1;
  return 2;
}

function fallbackLevelPriority(level: FacilityDTO['level']): number {
  if (level === 'DH') return 0;
  if (level === 'MC') return 1;
  if (level === 'CHC') return 2;
  return 3;
}

function normalizeScheme(scheme: string | null | undefined): string | null {
  if (!scheme || typeof scheme !== 'string') return null;
  const s = scheme.trim().toLowerCase();
  if (!s) return null;
  if (s.includes('pmjay') || s.includes('ayushman')) return 'pmjay';
  if (s.includes('state') || s.includes('jsy') || s.includes('jssk')) return 'state scheme';
  if (s.includes('cash')) return 'cash';
  return s;
}

function formatServiceLabel(serviceId: string): string {
  const labels: Record<string, string> = {
    emergency_csection: 'Emergency C-section',
    blood_bank: 'Blood Bank',
    nicu: 'NICU',
    icu: 'ICU',
    ventilator: 'Ventilator',
    obstetrician: 'Obstetrician',
    anaesthetist: 'Anaesthetist',
    mgso4_stock: 'MgSO4 Stock',
  };
  return labels[serviceId] || serviceId;
}

export function matchFacilities({
  facilities = [],
  serviceNeeded = [],
  scheme = null,
  fromFacilityId = null,
  fromLat = null,
  fromLon = null,
  nowMs = Date.now(),
  excludedFacilityIds = [],
  requireVerifiedAvailableCapacity = false,
  requireVerifiedCapabilities = false,
  distanceByFacilityId,
}: {
  facilities: FacilityDTO[];
  serviceNeeded?: string[];
  scheme?: string | null;
  fromFacilityId?: string | null;
  fromLat?: number | null;
  fromLon?: number | null;
  nowMs?: number;
  excludedFacilityIds?: string[];
  requireVerifiedAvailableCapacity?: boolean;
  requireVerifiedCapabilities?: boolean;
  distanceByFacilityId?: ReadonlyMap<string, number>;
}): MatchResponse {
  const requiredServices = Array.isArray(serviceNeeded)
    ? [...new Set(serviceNeeded.map((s) => String(s).trim()).filter(Boolean))]
    : [];
  const normalizedScheme = normalizeScheme(scheme);
  const excludedIds = new Set(excludedFacilityIds);

  const originFacility =
    (fromFacilityId && facilities.find((f) => f.id === fromFacilityId)) || null;

  let originLatVal: number | null =
    typeof fromLat === 'number' && Number.isFinite(fromLat) ? fromLat : null;
  let originLonVal: number | null =
    typeof fromLon === 'number' && Number.isFinite(fromLon) ? fromLon : null;

  if ((originLatVal === null || originLonVal === null) && originFacility) {
    originLatVal = originFacility.lat;
    originLonVal = originFacility.lon;
  }

  if (
    originLatVal === null || originLonVal === null ||
    originLatVal < -90 || originLatVal > 90 || originLonVal < -180 || originLonVal > 180
  ) {
    return { matches: [], fallback: null };
  }

  const receivingCandidates = facilities.filter(
    (f) =>
      f.id !== originFacility?.id &&
      f.level !== 'PHC' &&
      f.role !== 'referrer' &&
      !excludedIds.has(f.id) &&
      Number.isFinite(f.lat) && f.lat >= -90 && f.lat <= 90 &&
      Number.isFinite(f.lon) && f.lon >= -180 && f.lon <= 180 &&
      (!requireVerifiedAvailableCapacity ||
        (f.capacity === 'available' && f.capacityVerified === true)) &&
      (!requireVerifiedCapabilities ||
        (requiredServices.length > 0 && f.capabilitiesVerified === true &&
          requiredServices.every((service) => (f.services || []).includes(service))))
  );

  const measureDistance = distanceFromOrigin(originLatVal!, originLonVal!);
  const withDistance = receivingCandidates.map((facility) => {
    const rawDistance = distanceByFacilityId?.get(facility.id) ??
      measureDistance(facility.lat, facility.lon);
    return {
      facility,
      rawDistance,
      distanceKm: Math.round(rawDistance * 10) / 10,
    };
  });

  const openCandidates = withDistance.filter(({ facility }) => facility.capacity !== 'unavailable');

  interface EvaluatedCandidate {
    facility: FacilityDTO;
    rawDistance: number;
    distanceKm: number;
    matchedServices: string[];
    unverifiedServices: string[];
    schemeMatched: boolean;
    tier: FacilityMatchTier;
  }

  const evaluated: EvaluatedCandidate[] = openCandidates.map((entry) => {
    const facilityServices = new Set(
      entry.facility.capabilitiesVerified === true ? entry.facility.services || [] : []
    );
    const matchedServices = requiredServices.filter((svc) => facilityServices.has(svc));
    const unverifiedServices = requiredServices.filter((svc) => !facilityServices.has(svc));
    const facilitySchemes = (entry.facility.schemes || []).map(normalizeScheme);
    const schemeMatched = !normalizedScheme || facilitySchemes.includes(normalizedScheme);

    const isExact = unverifiedServices.length === 0 && schemeMatched;
    const isPartial =
      !isExact &&
      (matchedServices.length > 0 || (requiredServices.length === 0 && !schemeMatched));
    const tier: FacilityMatchTier = isExact ? 'exact' : isPartial ? 'partial' : 'nearby';

    return {
      ...entry,
      matchedServices,
      unverifiedServices,
      schemeMatched,
      tier,
    };
  });

  const exactCandidates = evaluated
    .filter((c) => c.tier === 'exact')
    .sort((a, b) => {
      if (Math.abs(a.rawDistance - b.rawDistance) > 0.001) {
        return a.rawDistance - b.rawDistance;
      }
      const capDiff = capacityWeight(a.facility.capacity) - capacityWeight(b.facility.capacity);
      if (capDiff !== 0) return capDiff;
      return (b.facility.beds || 0) - (a.facility.beds || 0);
    });

  const partialCandidates = evaluated
    .filter((c) => c.tier === 'partial')
    .sort((a, b) => {
      if (a.matchedServices.length !== b.matchedServices.length) {
        return b.matchedServices.length - a.matchedServices.length;
      }
      if (a.schemeMatched !== b.schemeMatched) {
        return a.schemeMatched ? -1 : 1;
      }
      if (Math.abs(a.rawDistance - b.rawDistance) > 0.5) {
        return a.rawDistance - b.rawDistance;
      }
      const capDiff = capacityWeight(a.facility.capacity) - capacityWeight(b.facility.capacity);
      if (capDiff !== 0) return capDiff;
      return fallbackLevelPriority(a.facility.level) - fallbackLevelPriority(b.facility.level);
    });

  const nearbyCandidates = evaluated
    .filter((c) => c.tier === 'nearby')
    .sort((a, b) => {
      if (a.schemeMatched !== b.schemeMatched) {
        return a.schemeMatched ? -1 : 1;
      }
      if (Math.abs(a.rawDistance - b.rawDistance) > 2.0) {
        return a.rawDistance - b.rawDistance;
      }
      const levelDiff =
        fallbackLevelPriority(a.facility.level) - fallbackLevelPriority(b.facility.level);
      if (levelDiff !== 0) return levelDiff;
      if (Math.abs(a.rawDistance - b.rawDistance) > 0.001) {
        return a.rawDistance - b.rawDistance;
      }
      return capacityWeight(a.facility.capacity) - capacityWeight(b.facility.capacity);
    });

  const ranked = [...exactCandidates, ...partialCandidates, ...nearbyCandidates].slice(0, 3);

  const top3: FacilityMatch[] = ranked.map(
    ({ facility, distanceKm, matchedServices, unverifiedServices, schemeMatched, tier }) => {
      const updatedAgo = formatUpdatedAgo(facility.updatedAt, nowMs);
      const bedText = facility.beds > 0 ? `${facility.beds} listed beds` : 'beds unverified';
      const capacityText = facility.capacityVerified === true
        ? ` • Capacity: ${facility.capacity.toUpperCase()} (staff verified; ${bedText})`
        : ` • Capacity: UNKNOWN (not verified; ${bedText})`;

      let reason: string;
      if (tier === 'exact') {
        const serviceText =
          requiredServices.length > 0
            ? `Has ${requiredServices.map(formatServiceLabel).join(', ')}`
            : `${facility.level} receiving facility`;
        const schemeText = normalizedScheme ? ` • Accepts ${scheme}` : '';
        reason = `${distanceKm} km away • ${serviceText}${schemeText}${capacityText}`;
      } else {
        const parts: string[] = [`${distanceKm} km away`];
        if (matchedServices.length > 0) {
          parts.push(`Verified: ${matchedServices.map(formatServiceLabel).join(', ')}`);
        } else {
          parts.push(`Nearby ${facility.level} hospital`);
        }
        if (unverifiedServices.length > 0) {
          parts.push(
            `Unverified: ${unverifiedServices.map(formatServiceLabel).join(', ')} (confirm by phone)`
          );
        }
        if (normalizedScheme) {
          parts.push(schemeMatched ? `Accepts ${scheme}` : `${scheme} unverified`);
        }
        reason = `${parts.join(' • ')}${capacityText}`;
      }

      return {
        id: facility.id,
        name: facility.name,
        level: facility.level,
        distanceKm,
        capacity: facility.capacity,
        capacityVerified: facility.capacityVerified === true,
        beds: facility.beds,
        services: facility.services,
        schemes: facility.schemes,
        phone: facility.phone,
        address: facility.address,
        lat: facility.lat,
        lon: facility.lon,
        capabilitiesVerified: facility.capabilitiesVerified,
        matchTier: tier,
        matchedServices,
        unverifiedServices,
        schemeMatched,
        updatedAt: facility.updatedAt,
        updatedAgo,
        reason,
      };
    }
  );

  if (top3.length > 0) {
    return {
      fromFacilityId: originFacility?.id ?? null,
      originLat: originLatVal,
      originLon: originLonVal,
      matches: top3,
      fallback: null,
    };
  }

  // Fallback: nearest open District / Tertiary / General Hospital (never guess capabilities)
  const openHospitals = withDistance.filter(({ facility }) => facility.capacity !== 'unavailable');
  if (requireVerifiedAvailableCapacity) {
    return {
      fromFacilityId: originFacility?.id ?? null,
      originLat: originLatVal,
      originLon: originLonVal,
      matches: [],
      fallback: null,
    };
  }
  const pool = openHospitals.length > 0 ? openHospitals : withDistance;

  const sortedFallback = [...pool].sort((a, b) => {
    const prioA = a.facility.level === 'DH' ? 0 : 1;
    const prioB = b.facility.level === 'DH' ? 0 : 1;
    if (prioA !== prioB) return prioA - prioB;
    if (Math.abs(a.rawDistance - b.rawDistance) > 0.5) return a.rawDistance - b.rawDistance;
    return fallbackLevelPriority(a.facility.level) - fallbackLevelPriority(b.facility.level);
  });

  const nearestEntry = sortedFallback[0] || null;
  const cleanDigits = nearestEntry?.facility.phone.replace(/[^+\d]/g, '') || '';

  const fallback: MatchFallback | null = nearestEntry
    ? {
        facilityId: nearestEntry.facility.id,
        name: nearestEntry.facility.name,
        level: nearestEntry.facility.level,
        phone: nearestEntry.facility.phone,
        telHref: cleanDigits.length >= 6 ? `tel:${cleanDigits}` : null,
        mapsHref: `https://www.openstreetmap.org/directions?from=${originLatVal},${originLonVal}&to=${nearestEntry.facility.lat},${nearestEntry.facility.lon}`,
        distanceKm: nearestEntry.distanceKm,
        address: nearestEntry.facility.address,
        updatedAgo: formatUpdatedAgo(nearestEntry.facility.updatedAt, nowMs),
        reason:
          'No facility matched all verified service, scheme, and capacity filters. Contact the nearest District / Receiving Hospital directly or verify hospital capabilities in the Command Center.',
      }
    : null;

  return {
    fromFacilityId: originFacility?.id ?? null,
    originLat: originLatVal,
    originLon: originLonVal,
    matches: [],
    fallback,
  };
}
