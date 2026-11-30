import https from 'node:https';
import {
  enrichOsmFacilitiesWithGovRecords,
  fetchGovDirectoryRecords,
  getDataGovConfig,
} from './gov-directory';
import { haversineKm } from './match';
import { prisma } from './prisma';
import { FacilityLevel, FacilityRole, OsmSyncResponse } from './types';

const USER_AGENT = 'ReferVoice-Clinical-Handoff/1.0 (OpenStreetMap Healthcare Directory Sync)';

function httpsRequestText({
  url,
  method = 'GET',
  headers = {},
  body,
  timeoutMs = 15_000,
  redirectsLeft = 3,
}: {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  redirectsLeft?: number;
}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const reqHeaders: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      ...headers,
    };
    if (body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
    }

    const req = https.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
        family: 4,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (
          (status === 301 || status === 302 || status === 307 || status === 308) &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          httpsRequestText({
            url: nextUrl,
            method: status === 307 || status === 308 ? method : 'GET',
            headers,
            body: status === 307 || status === 308 ? body : undefined,
            timeoutMs,
            redirectsLeft: redirectsLeft - 1,
          })
            .then(resolve)
            .catch(reject);
          return;
        }

        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({ status, text: Buffer.concat(chunks).toString('utf8') });
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Timeout after ${timeoutMs}ms connecting to ${parsed.hostname}`));
    });

    req.on('error', (err) => {
      reject(new Error(`HTTPS error (${parsed.hostname}): ${err.message}`));
    });

    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const EXCLUDED_SPECIALTY_REGEX =
  /\b(?:dental|dentist|orthodont|eye\s+hospital|eye\s+clinic|eye\s+care|optical|ophthalm|netralaya|skin|derma|hair|laser\s+clinic|cosmetic|aesthetic|veterinar|pet\s+clinic|animal|ayurved|homeopath|homoeopath|unani|siddha|naturopath|yoga|physio|rehab|diagnostics?|pathology|lab\s+only|blood\s+test|scan\s+centre|imaging|pharmacy|chemist)\b/i;

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export interface ParsedOsmFacility {
  id: string;
  osmId: string;
  name: string;
  level: FacilityLevel;
  role: FacilityRole;
  lat: number;
  lon: number;
  services: string[];
  schemes: string[];
  beds: number;
  phone: string;
  address: string;
  operator: string | null;
  capabilitiesVerified: boolean;
}

export async function geocodePlaceViaNominatim(query: string): Promise<{
  lat: number;
  lon: number;
  displayName: string;
}> {
  const cleaned = query.trim();
  if (!cleaned) {
    throw new Error('Location search query is empty.');
  }

  // 1. Primary: Official OpenStreetMap Nominatim
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(
      cleaned
    )}`;
    const res = await httpsRequestText({ url, timeoutMs: 12_000 });

    if (res.status >= 200 && res.status < 300) {
      const results = JSON.parse(res.text) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      if (Array.isArray(results) && results.length > 0 && results[0].lat && results[0].lon) {
        return {
          lat: Number.parseFloat(results[0].lat),
          lon: Number.parseFloat(results[0].lon),
          displayName: results[0].display_name || cleaned,
        };
      }
    }
  } catch {
    // Fall through to OpenStreetMap Photon mirror
  }

  // 2. Fallback: Photon OpenStreetMap Geocoder (Komoot OSM mirror)
  const photonUrl = `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(cleaned)}`;
  const photonRes = await httpsRequestText({ url: photonUrl, timeoutMs: 12_000 });

  if (photonRes.status < 200 || photonRes.status >= 300) {
    throw new Error(`OpenStreetMap geocoding failed with HTTP ${photonRes.status}`);
  }

  const photonJson = JSON.parse(photonRes.text) as {
    features?: Array<{
      geometry?: { coordinates?: [number, number] };
      properties?: { name?: string; city?: string; state?: string; country?: string };
    }>;
  };

  const feat = photonJson.features?.[0];
  const coords = feat?.geometry?.coordinates;
  if (!coords || typeof coords[0] !== 'number' || typeof coords[1] !== 'number') {
    throw new Error(`No location found on OpenStreetMap for "${cleaned}".`);
  }

  const props = feat?.properties || {};
  const labelParts = [props.name, props.city, props.state, props.country].filter(Boolean);

  return {
    lat: coords[1],
    lon: coords[0],
    displayName: labelParts.join(', ') || cleaned,
  };
}

function classifyFacilityLevelAndRole(
  name: string,
  tags: Record<string, string>
): { level: FacilityLevel; role: FacilityRole } {
  const combined = `${name} ${tags.healthcare || ''} ${tags.amenity || ''} ${
    tags['operator:type'] || ''
  } ${tags.operator || ''}`;

  const isClinicOrPhc =
    tags.amenity === 'clinic' ||
    tags.healthcare === 'clinic' ||
    tags.healthcare === 'centre' ||
    /\b(?:uphc|phc|primary\s+health\s+cent(?:re|er)|urban\s+health|dispensary|polyclinic|health\s+and\s+wellness)\b/i.test(
      combined
    );

  if (isClinicOrPhc && !/\b(?:medical\s+college|general\s+hospital|district\s+hospital)\b/i.test(name)) {
    return { level: 'PHC', role: 'referrer' };
  }

  if (
    /\b(?:medical\s+college|institute\s+of\s+(?:medical|child\s+health)|teaching\s+hospital|aiims|jipmer|pgimer|bmcri|nimhans|vani\s+vilas|bowring)\b/i.test(
      combined
    )
  ) {
    return { level: 'MC', role: 'receiver' };
  }

  if (
    /\b(?:district\s+hospital|general\s+hospital|civil\s+hospital|area\s+hospital|sub[\s-]*district|taluk\s+hospital|kc\s+general|jayanagar\s+general|victoria\s+hospital)\b/i.test(
      combined
    )
  ) {
    return { level: 'DH', role: 'receiver' };
  }

  const isGovt =
    /^(?:government|public|municipal)$/i.test(tags['operator:type'] || '') ||
    /\b(?:chc|community\s+health\s+cent(?:re|er)|govt|government|bbmp|esi|maternity\s+home|referral\s+hospital)\b/i.test(
      combined
    );

  if (isGovt) {
    return { level: 'CHC', role: 'receiver' };
  }

  return { level: 'Private', role: 'receiver' };
}

function extractRealAddress(tags: Record<string, string>, lat: number, lon: number): string {
  if (tags['addr:full']?.trim()) {
    return tags['addr:full'].trim();
  }

  const parts = [
    tags['addr:housename'],
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:locality'],
    tags['addr:city'] || tags['addr:district'] || tags['addr:town'],
    tags['addr:state'],
    tags['addr:postcode'],
  ]
    .map((p) => (p ? p.trim() : ''))
    .filter(Boolean);

  if (parts.length > 0) {
    return parts.join(', ');
  }

  return `OpenStreetMap Coordinates: ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

function extractRealPhone(tags: Record<string, string>): string {
  const raw =
    tags['contact:phone'] ||
    tags.phone ||
    tags['contact:mobile'] ||
    tags['phone:mobile'] ||
    tags['emergency:phone'] ||
    '';
  // If multiple numbers separated by semicolon, take the primary number
  return raw.split(';')[0].trim();
}

function extractRealBeds(tags: Record<string, string>): number {
  const raw = tags.beds || tags['capacity:beds'] || '';
  const parsed = Number.parseInt(raw, 10);
  if (Number.isFinite(parsed) && parsed > 0 && parsed <= 10_000) {
    return parsed;
  }
  return 0;
}

function extractRealOsmCapabilities(
  name: string,
  level: FacilityLevel,
  tags: Record<string, string>
): { services: string[]; schemes: string[]; capabilitiesVerified: boolean } {
  const specText = `${tags['healthcare:speciality'] || ''} ${tags.speciality || ''} ${
    tags.description || ''
  } ${name}`.toLowerCase();

  const services = new Set<string>();

  if (/\b(?:gynaecology|gynecology|obstetrics|maternity|women|prasuti|perinat)\b/.test(specText)) {
    services.add('obstetrician');
  }
  if (
    tags.emergency === 'yes' &&
    (/\b(?:surgery|gynaecology|obstetrics|maternity)\b/.test(specText) ||
      level === 'DH' ||
      level === 'MC')
  ) {
    services.add('emergency_csection');
    services.add('obstetrician');
    services.add('anaesthetist');
  }
  if (/\b(?:paediatrics|pediatrics|neonatology|child\s+health|children|nicu)\b/.test(specText)) {
    services.add('nicu');
  }
  if (/\b(?:intensive|critical_care|icu|trauma)\b/.test(specText)) {
    services.add('icu');
  }
  if (/\b(?:anaesthetics|anesthetics)\b/.test(specText)) {
    services.add('anaesthetist');
  }
  if (/\b(?:blood_bank|transfusion|hematology)\b/.test(specText)) {
    services.add('blood_bank');
  }

  const isPublicOperator =
    /^(?:government|public|municipal)$/i.test(tags['operator:type'] || '') ||
    level === 'PHC' ||
    level === 'CHC' ||
    level === 'DH' ||
    (level === 'MC' && /\b(?:govt|government|institute|bmcri|medical\s+college)\b/i.test(name));

  const schemes = isPublicOperator ? ['PMJAY', 'state scheme', 'cash'] : ['cash'];
  const list = [...services];

  return {
    services: list,
    schemes,
    capabilitiesVerified: list.length > 0,
  };
}

export function parseOverpassElements(elements: OverpassElement[]): ParsedOsmFacility[] {
  const seenNamesCoords = new Set<string>();
  const out: ParsedOsmFacility[] = [];

  for (const el of elements) {
    const tags = el.tags || {};
    const name = (tags['name:en'] || tags.name || '').trim();
    if (!name || name.length < 3) continue;

    if (
      EXCLUDED_SPECIALTY_REGEX.test(name) ||
      EXCLUDED_SPECIALTY_REGEX.test(tags['healthcare:speciality'] || '')
    ) {
      continue;
    }

    const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
    const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;

    // Deduplicate identical facility mapped as both a node and an enclosing way
    const dedupeKey = `${name.toLowerCase()}:${lat.toFixed(3)}:${lon.toFixed(3)}`;
    if (seenNamesCoords.has(dedupeKey)) continue;
    seenNamesCoords.add(dedupeKey);

    const { level, role } = classifyFacilityLevelAndRole(name, tags);
    const { services, schemes, capabilitiesVerified } = extractRealOsmCapabilities(
      name,
      level,
      tags
    );

    const osmId = `${el.type}/${el.id}`;
    const id = `osm-${el.type}-${el.id}`;

    out.push({
      id,
      osmId,
      name,
      level,
      role,
      lat,
      lon,
      services,
      schemes,
      beds: extractRealBeds(tags),
      phone: extractRealPhone(tags),
      address: extractRealAddress(tags, lat, lon),
      operator: tags.operator?.trim() || null,
      capabilitiesVerified,
    });
  }

  return out;
}

function computeBoundingBox(lat: number, lon: number, radiusKm: number): string {
  const latDelta = radiusKm / 111.32;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const lonDelta = radiusKm / (111.32 * cosLat);
  const south = (lat - latDelta).toFixed(5);
  const west = (lon - lonDelta).toFixed(5);
  const north = (lat + latDelta).toFixed(5);
  const east = (lon + lonDelta).toFixed(5);
  return `${south},${west},${north},${east}`;
}

async function fetchNominatimBoundedFacilities({
  lat,
  lon,
  radiusKm,
}: {
  lat: number;
  lon: number;
  radiusKm: number;
}): Promise<OverpassElement[]> {
  const latDelta = radiusKm / 111.32;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const lonDelta = radiusKm / (111.32 * cosLat);

  const west = (lon - lonDelta).toFixed(5);
  const north = (lat + latDelta).toFixed(5);
  const east = (lon + lonDelta).toFixed(5);
  const south = (lat - latDelta).toFixed(5);
  const viewbox = `${west},${north},${east},${south}`;

  const queries = [
    { q: 'hospital', amenity: 'hospital', limit: 40 },
    { q: 'maternity hospital', amenity: 'hospital', limit: 25 },
    { q: 'clinic', amenity: 'clinic', limit: 30 },
  ];

  const elements: OverpassElement[] = [];

  for (let i = 0; i < queries.length; i += 1) {
    if (i > 0) {
      // Respect Nominatim 1 req/sec policy
      await sleep(1100);
    }
    const { q, amenity, limit } = queries[i];
    const url =
      `https://nominatim.openstreetmap.org/search?format=jsonv2` +
      `&q=${encodeURIComponent(q)}` +
      `&viewbox=${encodeURIComponent(viewbox)}` +
      `&bounded=1&limit=${limit}&extratags=1&addressdetails=1`;

    const res = await httpsRequestText({ url, timeoutMs: 12_000 });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Nominatim bounded search HTTP ${res.status}`);
    }

    const items = JSON.parse(res.text) as Array<{
      osm_type?: 'node' | 'way' | 'relation';
      osm_id?: number;
      lat?: string;
      lon?: string;
      name?: string;
      display_name?: string;
      category?: string;
      type?: string;
      address?: Record<string, string>;
      extratags?: Record<string, string>;
    }>;

    if (!Array.isArray(items)) continue;

    for (const item of items) {
      if (!item.osm_type || !item.osm_id || !item.lat || !item.lon) continue;
      if (
        item.category &&
        item.category !== 'amenity' &&
        item.category !== 'healthcare' &&
        item.category !== 'building'
      ) {
        continue;
      }
      const itemLat = Number.parseFloat(item.lat);
      const itemLon = Number.parseFloat(item.lon);
      if (!Number.isFinite(itemLat) || !Number.isFinite(itemLon)) continue;

      const primaryName =
        (item.name || item.display_name?.split(',')[0] || '').trim();
      if (!primaryName) continue;

      elements.push({
        type: item.osm_type,
        id: Number(item.osm_id),
        lat: itemLat,
        lon: itemLon,
        tags: {
          ...(item.extratags || {}),
          name: primaryName,
          amenity: item.type === 'clinic' || amenity === 'clinic' ? 'clinic' : 'hospital',
          ...(item.display_name ? { 'addr:full': item.display_name } : {}),
        },
      });
    }
  }

  return elements;
}

export async function fetchOverpassFacilities({
  lat,
  lon,
  radiusKm = 10,
}: {
  lat: number;
  lon: number;
  radiusKm?: number;
}): Promise<ParsedOsmFacility[]> {
  const clampedKm = Math.min(35, Math.max(2, radiusKm));
  const bbox = computeBoundingBox(lat, lon, clampedKm);

  // Exact key=value equality uses Overpass's O(log N) B-tree index inside the quadtree bbox
  const query = `
[out:json][timeout:10][bbox:${bbox}];
(
  node["amenity"="hospital"];
  way["amenity"="hospital"];
  node["healthcare"="hospital"];
  way["healthcare"="hospital"];
  node["amenity"="clinic"];
  way["amenity"="clinic"];
);
out center tags qt 160;
`.trim();

  const mirrorErrors: string[] = [];

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await httpsRequestText({
        url: endpoint,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `data=${encodeURIComponent(query)}`,
        timeoutMs: 9_000,
      });

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`HTTP ${res.status} from ${endpoint}`);
      }

      const json = JSON.parse(res.text) as { elements?: OverpassElement[] };
      const elements = Array.isArray(json.elements) ? json.elements : [];
      const parsed = parseOverpassElements(elements)
        .filter((f) => haversineKm(lat, lon, f.lat, f.lon) <= clampedKm)
        .sort((a, b) => haversineKm(lat, lon, a.lat, a.lon) - haversineKm(lat, lon, b.lat, b.lon))
        .slice(0, 120);

      if (parsed.length > 0) {
        return parsed;
      }
    } catch (err) {
      mirrorErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  // Fallback to official OpenStreetMap Nominatim bounded spatial search if Overpass mirrors return 502/504
  try {
    const nominatimElements = await fetchNominatimBoundedFacilities({
      lat,
      lon,
      radiusKm: clampedKm,
    });
    return parseOverpassElements(nominatimElements)
      .filter((f) => haversineKm(lat, lon, f.lat, f.lon) <= clampedKm)
      .sort((a, b) => haversineKm(lat, lon, a.lat, a.lon) - haversineKm(lat, lon, b.lat, b.lon))
      .slice(0, 120);
  } catch (nomErr) {
    mirrorErrors.push(nomErr instanceof Error ? nomErr.message : String(nomErr));
  }

  throw new Error(`OpenStreetMap hospital sync failed: ${mirrorErrors.join(' | ')}`);
}

export async function syncOsmFacilitiesToDb(params: {
  lat?: number;
  lon?: number;
  query?: string;
  radiusKm?: number;
}): Promise<OsmSyncResponse> {
  let targetLat = params.lat;
  let targetLon = params.lon;
  let label = '';

  if (typeof targetLat !== 'number' || typeof targetLon !== 'number') {
    if (!params.query?.trim()) {
      throw new Error('Provide either GPS coordinates (lat, lon) or a city/locality search query.');
    }
    const geocoded = await geocodePlaceViaNominatim(params.query);
    targetLat = geocoded.lat;
    targetLon = geocoded.lon;
    label = geocoded.displayName;
  } else {
    label = params.query?.trim() || `GPS (${targetLat.toFixed(4)}, ${targetLon.toFixed(4)})`;
  }

  const radiusKm = Math.min(35, Math.max(2, Number(params.radiusKm) || 10));
  const osmParsed = await fetchOverpassFacilities({
    lat: targetLat,
    lon: targetLon,
    radiusKm,
  });

  // Enrich missing phone / beds / capabilities from the official data.gov.in hospital directory
  let parsed = osmParsed;
  const govEnrichment: NonNullable<OsmSyncResponse['govEnrichment']> = {
    configured: getDataGovConfig().configured,
    enrichedCount: 0,
  };
  if (govEnrichment.configured && osmParsed.length > 0) {
    try {
      const admin = await reverseGeocodeAdminArea(targetLat, targetLon, label);
      const govRecords = await fetchGovDirectoryRecords({
        stateHint: admin.state,
        districtHint: admin.district,
        limit: 500,
      });
      govEnrichment.recordsFetched = govRecords.length;
      const result = enrichOsmFacilitiesWithGovRecords(osmParsed, govRecords);
      parsed = result.facilities;
      govEnrichment.enrichedCount = result.enrichedCount;
    } catch (err) {
      govEnrichment.error =
        err instanceof Error ? err.message : 'data.gov.in enrichment failed.';
    }
  }

  let createdCount = 0;
  let updatedCount = 0;

  for (const item of parsed) {
    const existing = await prisma.facility.findUnique({ where: { id: item.id } });
    if (!existing) {
      await prisma.facility.create({
        data: {
          id: item.id,
          osmId: item.osmId,
          source: 'osm',
          name: item.name,
          level: item.level,
          role: item.role,
          lat: item.lat,
          lon: item.lon,
          services: item.services,
          schemes: item.schemes,
          capacity: 'available',
          beds: item.beds,
          phone: item.phone,
          address: item.address,
          operator: item.operator,
          capabilitiesVerified: item.capabilitiesVerified,
        },
      });
      createdCount += 1;
    } else {
      // Preserve staff-verified capabilities, beds, phone, and live capacity toggles
      await prisma.facility.update({
        where: { id: item.id },
        data: {
          name: item.name,
          lat: item.lat,
          lon: item.lon,
          address: existing.address.startsWith('OpenStreetMap Coordinates:')
            ? item.address
            : existing.address,
          phone: existing.phone || item.phone,
          beds: existing.beds > 0 ? existing.beds : item.beds,
          operator: item.operator || existing.operator,
          capabilitiesVerified: existing.capabilitiesVerified || item.capabilitiesVerified,
          services:
            existing.capabilitiesVerified && existing.services.length > 0
              ? existing.services
              : [...new Set([...existing.services, ...item.services])],
        },
      });
      updatedCount += 1;
    }
  }

  return {
    ok: true,
    syncedCount: parsed.length,
    createdCount,
    updatedCount,
    center: { lat: targetLat, lon: targetLon, label },
    radiusKm,
    govEnrichment,
  };
}

/**
 * Resolves the Indian state and district for a point so the data.gov.in directory can be filtered.
 * Uses Nominatim reverse geocoding; falls back to parsing the search label ("City, District, State, India").
 */
async function reverseGeocodeAdminArea(
  lat: number,
  lon: number,
  label: string
): Promise<{ state: string | null; district: string | null }> {
  try {
    const url =
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&addressdetails=1` +
      `&lat=${lat}&lon=${lon}`;
    const res = await httpsRequestText({ url, timeoutMs: 10_000 });
    if (res.status >= 200 && res.status < 300) {
      const json = JSON.parse(res.text) as { address?: Record<string, string> };
      const addr = json.address || {};
      const state = addr.state?.trim() || null;
      const district =
        addr.state_district?.trim() || addr.county?.trim() || addr.city_district?.trim() || null;
      if (state) return { state, district };
    }
  } catch {
    // fall through to label parsing
  }

  const parts = label
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const india = parts.findIndex((p) => /^india$/i.test(p));
  const state = india > 0 ? parts[india - 1] : null;
  const district = india > 1 ? parts[india - 2] : null;
  return { state, district };
}
