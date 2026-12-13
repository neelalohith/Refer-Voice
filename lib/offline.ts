import { FacilityDTO, LanguageCode, ReferralFields } from './types';

export interface OfflinePendingReferral {
  localId: string;
  createdAt: string;
  referrerFacilityId: string | null;
  originLat?: number | null;
  originLon?: number | null;
  originLabel?: string | null;
  language: LanguageCode;
  transcript: string;
  fields: ReferralFields;
  chosenFacilityId: string;
  noteSeconds: number;
  audioBase64?: string | null;
  audioMimeType?: string | null;
  urgencyConfirmed?: boolean;
  clinicalReviewConfirmed?: boolean;
  incompleteOverrideReason?: string | null;
}

const QUEUE_KEY = 'refervoice_offline_queue_v1';
const FACILITIES_CACHE_KEY = 'refervoice_facilities_cache_v1';

export function loadOfflineQueue(): OfflinePendingReferral[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: OfflinePendingReferral[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota error
  }
}

export function enqueueOfflineReferral(item: OfflinePendingReferral): OfflinePendingReferral[] {
  const current = loadOfflineQueue();
  const next = [...current.filter((x) => x.localId !== item.localId), item];
  saveOfflineQueue(next);
  return next;
}

export function removeOfflineReferral(localId: string): OfflinePendingReferral[] {
  const next = loadOfflineQueue().filter((x) => x.localId !== localId);
  saveOfflineQueue(next);
  return next;
}

export async function blobToBase64(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = typeof reader.result === 'string' ? reader.result : null;
        resolve(result);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

export function cacheFacilitiesLocally(facilities: FacilityDTO[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FACILITIES_CACHE_KEY, JSON.stringify(facilities));
  } catch {
    // ignore
  }
}

export function getCachedFacilities(): FacilityDTO[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FACILITIES_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
