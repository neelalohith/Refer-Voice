export const GPS_TIMEOUT_MS = positiveSetting(process.env.NEXT_PUBLIC_GPS_TIMEOUT_MS, 8_000);
export const GPS_CACHE_MAX_AGE_MS = positiveSetting(process.env.NEXT_PUBLIC_GPS_CACHE_MAX_AGE_MS, 15 * 60_000);
export const GPS_MAX_ACCURACY_METERS = positiveSetting(process.env.NEXT_PUBLIC_GPS_MAX_ACCURACY_METERS, 1_000);
export const GPS_CACHE_KEY = 'refer-voice:recent-location:v1';

function positiveSetting(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export type CachedGpsLocation = {
  lat: number;
  lon: number;
  accuracy: number;
  capturedAt: number;
};

export function isValidCoordinates(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lon) && lon >= -180 && lon <= 180;
}

export function parseCachedGpsLocation(value: string | null): CachedGpsLocation | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<CachedGpsLocation>;
    if (
      typeof parsed.lat !== 'number' || typeof parsed.lon !== 'number' ||
      typeof parsed.accuracy !== 'number' || typeof parsed.capturedAt !== 'number' ||
      !isValidCoordinates(parsed.lat, parsed.lon) || !Number.isFinite(parsed.accuracy) || parsed.accuracy <= 0
    ) return null;
    return parsed as CachedGpsLocation;
  } catch {
    return null;
  }
}

export function isUsableCachedGps(
  location: CachedGpsLocation,
  now = Date.now(),
  maxAgeMs = GPS_CACHE_MAX_AGE_MS,
  maxAccuracyMeters = GPS_MAX_ACCURACY_METERS
): boolean {
  const age = now - location.capturedAt;
  return isValidCoordinates(location.lat, location.lon) &&
    location.accuracy <= maxAccuracyMeters && age >= 0 && age <= maxAgeMs;
}
