import https from 'node:https';
import { haversineKm } from './match';
import type { ParsedOsmFacility } from './osm-sync';

export interface GovHospitalRecord {
  name: string;
  phone: string;
  beds: number;
  services: string[];
  schemes: string[];
  address: string;
  lat: number | null;
  lon: number | null;
  isPublic: boolean;
}

export interface DataGovConfig {
  configured: boolean;
  apiKey: string | null;
  resourceId: string | null;
}

function nonPlaceholderEnv(value: string | undefined): string | null {
  const trimmed = (value || '').trim();
  if (!trimmed || /^your_/i.test(trimmed)) return null;
  return trimmed;
}

export function getDataGovConfig(): DataGovConfig {
  const apiKey = nonPlaceholderEnv(process.env.DATA_GOV_API_KEY);
  const resourceId = nonPlaceholderEnv(process.env.DATA_GOV_HOSPITAL_RESOURCE_ID);
  return {
    configured: Boolean(apiKey && resourceId),
    apiKey,
    resourceId,
  };
}

function cleanGovText(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (/^(?:na|n\/a|nil|null|none|not\s+available|-+|0+)$/i.test(s)) {
    return '';
  }
  return s;
}

function parseGovCoordinates(rec: Record<string, unknown>): {
  lat: number | null;
  lon: number | null;
} {
  const rawLat = rec.latitude ?? rec.lat;
  const rawLon = rec.longitude ?? rec.lon;
  if (rawLat !== undefined && rawLon !== undefined) {
    const lat = Number.parseFloat(String(rawLat));
    const lon = Number.parseFloat(String(rawLon));
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90) {
      return { lat, lon };
    }
  }

  const loc = cleanGovText(rec.location_coordinates || rec.geocode || rec.coordinates);
  const m = loc.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (m) {
    const lat = Number.parseFloat(m[1]);
    const lon = Number.parseFloat(m[2]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { lat, lon };
    }
  }

  return { lat: null, lon: null };
}

function parseGovServices(rec: Record<string, unknown>): string[] {
  const combined = [
    rec.specialties,
    rec.specialities,
    rec.facilities,
    rec.emergency_services,
    rec.hospital_care_type,
    rec.discipline_systems_of_medicine,
  ]
    .map((v) => cleanGovText(v))
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (!combined) return [];

  const services = new Set<string>();
  if (/\b(?:obstetrics|gynaecology|gynecology|maternity|obgyn|ob-gyn)\b/.test(combined)) {
    services.add('obstetrician');
  }
  if (/\b(?:c-?section|caesarean|cesarean|operation\s*theatre)\b/.test(combined)) {
    services.add('emergency_csection');
  }
  if (/\b(?:blood\s*bank|transfusion)\b/.test(combined)) {
    services.add('blood_bank');
  }
  if (/\b(?:nicu|neonatology|neonatal)\b/.test(combined)) {
    services.add('nicu');
  }
  if (/\b(?:icu|intensive\s*care|critical\s*care)\b/.test(combined)) {
    services.add('icu');
  }
  if (/\b(?:ventilator)\b/.test(combined)) {
    services.add('ventilator');
  }
  if (/\b(?:anaesthesia|anesthesia|anaesthetist|anesthetist)\b/.test(combined)) {
    services.add('anaesthetist');
  }

  return [...services];
}

export function parseGovHospitalRecords(
  rawRecords: Array<Record<string, unknown>>
): GovHospitalRecord[] {
  const out: GovHospitalRecord[] = [];

  for (const rec of rawRecords) {
    const name = cleanGovText(
      rec.hospital_name || rec.name || rec.facility_name || rec.health_facility_name
    );
    if (!name) continue;

    const phone =
      cleanGovText(rec.emergency_num) ||
      cleanGovText(rec.telephone) ||
      cleanGovText(rec.mobile_number) ||
      cleanGovText(rec.phone) ||
      cleanGovText(rec.contact_number);

    const rawBeds = cleanGovText(
      rec.total_num_beds || rec.beds || rec.bed_count || rec.no_of_beds
    );
    const parsedBeds = Number.parseInt(rawBeds, 10);
    const beds =
      Number.isFinite(parsedBeds) && parsedBeds > 0 && parsedBeds <= 10_000 ? parsedBeds : 0;

    const address = [
      cleanGovText(rec.address_original_first_line || rec.address),
      cleanGovText(rec.location),
      cleanGovText(rec.district),
      cleanGovText(rec.state),
      cleanGovText(rec.pincode),
    ]
      .filter(Boolean)
      .join(', ');

    const category = cleanGovText(
      rec.hospital_category || rec.ownership || rec.category
    ).toLowerCase();
    const isPublic = /\b(?:public|govt|government|municipal|trust|charitable)\b/.test(category);

    const { lat, lon } = parseGovCoordinates(rec);
    const services = parseGovServices(rec);
    const schemes = isPublic ? ['PMJAY', 'state scheme', 'cash'] : ['cash'];

    out.push({ name, phone, beds, services, schemes, address, lat, lon, isPublic });
  }

  return out;
}

const NAME_STOP_WORDS = new Set([
  'hospital',
  'clinic',
  'centre',
  'center',
  'medical',
  'healthcare',
  'health',
  'care',
  'maternity',
  'general',
  'multi',
  'speciality',
  'specialty',
  'private',
  'govt',
  'government',
  'the',
  'and',
  'of',
]);

function nameTokens(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !NAME_STOP_WORDS.has(t))
  );
}

export function computeNameSimilarity(a: string, b: string): number {
  const setA = nameTokens(a);
  const setB = nameTokens(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  return intersection / Math.max(setA.size, setB.size);
}

/**
 * Matches parsed OpenStreetMap facilities to official data.gov.in records by name and distance,
 * filling only missing phone / bed / capability values. Never overwrites a value OSM already has
 * and never invents data when no confident match exists.
 */
export function enrichOsmFacilitiesWithGovRecords(
  osmFacilities: ParsedOsmFacility[],
  govRecords: GovHospitalRecord[]
): { facilities: ParsedOsmFacility[]; enrichedCount: number } {
  if (govRecords.length === 0) {
    return { facilities: osmFacilities, enrichedCount: 0 };
  }

  let enrichedCount = 0;

  const facilities = osmFacilities.map((fac) => {
    let bestMatch: GovHospitalRecord | null = null;
    let bestScore = 0;

    for (const gov of govRecords) {
      const nameSim = computeNameSimilarity(fac.name, gov.name);
      if (nameSim < 0.5) continue;

      if (gov.lat !== null && gov.lon !== null) {
        const distKm = haversineKm(fac.lat, fac.lon, gov.lat, gov.lon);
        if (distKm > 2.5) continue;
        const score = nameSim + Math.max(0, 1 - distKm / 2.5) * 0.5;
        if (score > bestScore) {
          bestScore = score;
          bestMatch = gov;
        }
      } else if (nameSim >= 0.75 && nameSim > bestScore) {
        bestScore = nameSim;
        bestMatch = gov;
      }
    }

    if (!bestMatch) return fac;

    const phone = fac.phone || bestMatch.phone;
    const beds = fac.beds > 0 ? fac.beds : bestMatch.beds;
    const services = [...new Set([...fac.services, ...bestMatch.services])];
    const schemes = [...new Set([...fac.schemes, ...bestMatch.schemes])];
    const address =
      fac.address.startsWith('OpenStreetMap Coordinates:') && bestMatch.address
        ? bestMatch.address
        : fac.address;

    const changed =
      phone !== fac.phone ||
      beds !== fac.beds ||
      services.length !== fac.services.length ||
      address !== fac.address;
    if (!changed) return fac;

    enrichedCount += 1;
    return {
      ...fac,
      phone,
      beds,
      address,
      services,
      schemes,
      capabilitiesVerified: fac.capabilitiesVerified || bestMatch.services.length > 0,
    };
  });

  return { facilities, enrichedCount };
}

function httpsGetJson(url: string, timeoutMs = 15_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = https.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          'User-Agent': 'ReferVoice-OGD-India-Sync/1.0',
          Accept: 'application/json',
        },
        family: 4,
      },
      (res) => {
        const status = res.statusCode || 0;
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (status < 200 || status >= 300) {
            reject(new Error(`data.gov.in HTTP ${status}`));
            return;
          }
          try {
            resolve(JSON.parse(text));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('data.gov.in request timeout')));
    req.on('error', reject);
    req.end();
  });
}

export async function fetchGovDirectoryRecords({
  districtHint,
  stateHint,
  limit = 500,
}: {
  districtHint?: string | null;
  stateHint?: string | null;
  limit?: number;
}): Promise<GovHospitalRecord[]> {
  const cfg = getDataGovConfig();
  if (!cfg.configured || !cfg.apiKey || !cfg.resourceId) {
    return [];
  }

  const buildUrl = (withDistrict: boolean) => {
    const params = new URLSearchParams({
      'api-key': cfg.apiKey as string,
      format: 'json',
      limit: String(limit),
    });
    if (stateHint?.trim()) params.set('filters[state]', stateHint.trim());
    if (withDistrict && districtHint?.trim()) {
      params.set('filters[district]', districtHint.trim());
    }
    return `https://api.data.gov.in/resource/${encodeURIComponent(
      cfg.resourceId as string
    )}?${params.toString()}`;
  };

  const readRecords = async (url: string) => {
    const json = (await httpsGetJson(url)) as { records?: Array<Record<string, unknown>> };
    return Array.isArray(json.records) ? json.records : [];
  };

  // District names in OSM and the government directory often differ ("Bengaluru Urban" vs "Bangalore"),
  // so retry with the state filter alone when the district-filtered query returns nothing.
  let records = await readRecords(buildUrl(true));
  if (records.length === 0 && districtHint) {
    records = await readRecords(buildUrl(false));
  }
  return parseGovHospitalRecords(records);
}
