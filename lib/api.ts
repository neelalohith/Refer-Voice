import {
  CapacityStatus,
  DashboardStats,
  ExtractResponse,
  FacilityDTO,
  FacilityLevel,
  FacilityRole,
  LanguageCode,
  MatchResponse,
  OsmSyncResponse,
  ReferralDTO,
  ReferralFields,
} from './types';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `HTTP ${res.status}` };
  }
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${res.status})`);
  }
  return data as T;
}

export async function fetchHealth(): Promise<{
  ok: boolean;
  dbConnected: boolean;
  extractionMode?: string;
  facilityCount?: number;
}> {
  return apiJson('/api/health', { cache: 'no-store' });
}

export async function fetchFacilities(): Promise<{ facilities: FacilityDTO[] }> {
  return apiJson('/api/facilities', { cache: 'no-store' });
}

export async function syncOsmFacilities(params: {
  lat?: number;
  lon?: number;
  query?: string;
  radiusKm?: number;
}): Promise<OsmSyncResponse> {
  return apiJson('/api/facilities/sync-osm', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function createFacility(params: {
  name: string;
  level: FacilityLevel;
  role: FacilityRole;
  lat: number;
  lon: number;
  services: string[];
  schemes: string[];
  capacity: CapacityStatus;
  beds: number;
  phone: string;
  address: string;
}): Promise<{ facility: FacilityDTO }> {
  return apiJson('/api/facilities', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function updateFacilityCapacity(
  id: string,
  capacity: CapacityStatus,
  beds?: number
): Promise<{ facility: FacilityDTO }> {
  return apiJson(`/api/facilities/${encodeURIComponent(id)}/capacity`, {
    method: 'PATCH',
    body: JSON.stringify({ capacity, ...(beds !== undefined ? { beds } : {}) }),
  });
}

export async function updateFacilityDetails(
  id: string,
  params: {
    name?: string;
    level?: FacilityLevel;
    role?: FacilityRole;
    phone?: string;
    address?: string;
    beds?: number;
    capacity?: CapacityStatus;
    services?: string[];
    schemes?: string[];
    capabilitiesVerified?: boolean;
  }
): Promise<{ facility: FacilityDTO }> {
  return apiJson(`/api/facilities/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(params),
  });
}

export async function extractTranscript(params: {
  transcript: string;
  language: LanguageCode;
  existingFields?: ReferralFields | null;
  contextField?: string | null;
}): Promise<ExtractResponse> {
  return apiJson('/api/extract', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function matchHospitals(params: {
  serviceNeeded: string[];
  scheme: string | null;
  fromFacilityId?: string | null;
  fromLat?: number | null;
  fromLon?: number | null;
}): Promise<MatchResponse> {
  return apiJson('/api/match', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function saveReferralDraft(params: {
  id?: string;
  referrerFacilityId?: string | null;
  originLat?: number | null;
  originLon?: number | null;
  originLabel?: string | null;
  language: LanguageCode;
  transcript: string;
  fields: ReferralFields;
  chosenFacilityId?: string | null;
  noteSeconds?: number | null;
}): Promise<{ referral: ReferralDTO }> {
  return apiJson('/api/referrals', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function uploadReferralAudio(
  referralId: string,
  blob: Blob
): Promise<{ ok: boolean; hasAudio: boolean }> {
  const form = new FormData();
  form.append('audio', blob, `referral-${referralId}.webm`);
  const res = await fetch(`/api/referrals/${encodeURIComponent(referralId)}/audio`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Audio upload failed (${res.status})`);
  }
  return res.json();
}

export async function uploadReferralAudioBase64(
  referralId: string,
  audioBase64: string,
  mimeType: string
): Promise<{ ok: boolean; hasAudio: boolean }> {
  return apiJson(`/api/referrals/${encodeURIComponent(referralId)}/audio`, {
    method: 'POST',
    body: JSON.stringify({ audioBase64, mimeType }),
  });
}

export async function sendReferral(
  referralId: string,
  params: {
    chosenFacilityId: string;
    fields?: ReferralFields;
    noteSeconds?: number | null;
    transcript?: string;
    urgencyConfirmed: boolean;
    clinicalReviewConfirmed: boolean;
    incompleteOverrideReason?: string | null;
  }
): Promise<{ referral: ReferralDTO }> {
  return apiJson(`/api/referrals/${encodeURIComponent(referralId)}/send`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function fetchReferralById(
  referralId: string,
  viewer?: 'receiver',
  attempt?: { id: string; token: string } | null
): Promise<{
  referral: ReferralDTO;
  referrerFacility: FacilityDTO | null;
  chosenFacility: FacilityDTO | null;
}> {
  const query = new URLSearchParams();
  if (viewer) query.set('viewer', viewer);
  if (attempt) {
    query.set('attempt', attempt.id);
    query.set('token', attempt.token);
  }
  const qs = query.size ? `?${query.toString()}` : '';
  return apiJson(`/api/referrals/${encodeURIComponent(referralId)}${qs}`, {
    cache: 'no-store',
  });
}

export async function respondToReferral(
  referralId: string,
  action: 'acknowledge' | 'accept' | 'need_info' | 'declined',
  note?: string,
  attempt?: { id: string; token: string } | null,
  staffName?: string
): Promise<{ referral: ReferralDTO }> {
  return apiJson(`/api/referrals/${encodeURIComponent(referralId)}/respond`, {
    method: 'POST',
    body: JSON.stringify({ action, note, staffName, ...(attempt ? { attemptId: attempt.id, receiverToken: attempt.token } : {}) }),
  });
}

export async function submitReferralOutcome(
  referralId: string,
  text: string,
  attempt?: { id: string; token: string } | null
): Promise<{ referral: ReferralDTO }> {
  return apiJson(`/api/referrals/${encodeURIComponent(referralId)}/outcome`, {
    method: 'POST',
    body: JSON.stringify({ text, ...(attempt ? { attemptId: attempt.id, receiverToken: attempt.token } : {}) }),
  });
}

export async function fetchAlternativeHospitals(referralId: string): Promise<MatchResponse> {
  return apiJson(`/api/referrals/${encodeURIComponent(referralId)}/alternatives`, { cache: 'no-store' });
}

export async function rerouteReferral(referralId: string, facilityId: string): Promise<{ referral: ReferralDTO; receiverUrl: string }> {
  return apiJson(`/api/referrals/${encodeURIComponent(referralId)}/reroute`, {
    method: 'POST',
    body: JSON.stringify({ facilityId }),
  });
}

export async function fetchDashboardReferrals(): Promise<{
  referrals: ReferralDTO[];
  stats: DashboardStats;
}> {
  return apiJson('/api/referrals', { cache: 'no-store' });
}

export async function manageReferralAccess(
  referralId: string,
  action: 'revoke' | 'rotate',
  ttlHours?: number
): Promise<{ referral: ReferralDTO }> {
  return apiJson(`/api/referrals/${encodeURIComponent(referralId)}/access`, {
    method: 'POST',
    body: JSON.stringify({ action, ttlHours }),
  });
}

export async function fetchSttStatus(): Promise<{
  configured: boolean;
  provider: 'groq-whisper' | 'custom-whisper' | 'browser';
  model: string | null;
}> {
  return apiJson('/api/transcribe', { cache: 'no-store' });
}

export async function transcribeAudioClip(
  audioBlob: Blob,
  language?: LanguageCode | string,
  mode: 'referral' | 'outcome' = 'referral'
): Promise<{
  transcript: string;
  detectedLanguage: string | null;
  model: string;
  provider: string;
}> {
  const form = new FormData();
  form.append('audio', audioBlob, 'recording.webm');
  if (language) form.append('language', language);
  form.append('mode', mode);

  const res = await fetch('/api/transcribe', {
    method: 'POST',
    body: form,
  });
  const data = (await res.json().catch(() => ({}))) as {
    transcript?: string;
    detectedLanguage?: string | null;
    model?: string;
    provider?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Transcription failed (${res.status})`);
  }
  return {
    transcript: data.transcript || '',
    detectedLanguage: data.detectedLanguage ?? null,
    model: data.model || 'whisper-large-v3-turbo',
    provider: data.provider || 'groq-whisper',
  };
}
