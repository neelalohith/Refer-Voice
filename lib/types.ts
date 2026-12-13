export type LanguageCode = 'hi' | 'hinglish' | 'en' | 'kn' | 'ta' | 'te';

export type FacilityLevel = 'PHC' | 'CHC' | 'DH' | 'MC' | 'Private';
export type FacilityRole = 'referrer' | 'receiver';
export type CapacityStatus = 'available' | 'limited' | 'unavailable';
export type UrgencyLevel = 'RED' | 'AMBER' | 'GREEN';
export type UrgencyAssessmentLevel = UrgencyLevel | 'INCOMPLETE';
export type ReferralStatus =
  | 'draft'
  | 'sent'
  | 'seen'
  | 'acknowledged'
  | 'accepted'
  | 'need_info'
  | 'declined'
  | 'outcome';

export interface FacilityDTO {
  id: string;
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
  source?: string;
  osmId?: string | null;
  operator?: string | null;
  capabilitiesVerified?: boolean;
  capacityVerified?: boolean;
  updatedAt: string;
  updatedAgo?: string;
}

export interface Vitals {
  bpSys: number | null;
  bpDia: number | null;
  pulse: number | null;
  spo2: number | null;
  temp: number | null;
}

export interface ReferralFields {
  patientName: string | null;
  age: number | null;
  sex: 'F' | 'M' | 'O' | null;
  gestationWeeks: number | null;
  chiefComplaint: string | null;
  onsetTime: string | null;
  vitals: Vitals;
  treatmentGiven: string[];
  reason: string | null;
  serviceNeeded: string[];
  urgency: UrgencyLevel | null;
  scheme: string | null;
  callback: string | null;
  transport: string | null;
}

export interface UrgencySuggestion {
  level: UrgencyAssessmentLevel;
  reason: string;
  missingCritical: string[];
  observationsConfirmed?: boolean;
}

export interface ExtractResponse {
  fields: ReferralFields;
  missingCritical: string[];
  urgencySuggestion: UrgencySuggestion;
  mode: string;
  language: LanguageCode;
}

export type FacilityMatchTier = 'exact' | 'partial' | 'nearby';

export interface FacilityMatch {
  id: string;
  name: string;
  level: FacilityLevel;
  distanceKm: number;
  capacity: CapacityStatus;
  capacityVerified?: boolean;
  beds: number;
  services: string[];
  schemes: string[];
  phone: string;
  address: string;
  lat: number;
  lon: number;
  capabilitiesVerified?: boolean;
  matchTier?: FacilityMatchTier;
  matchedServices?: string[];
  unverifiedServices?: string[];
  schemeMatched?: boolean;
  updatedAt: string;
  updatedAgo: string;
  reason: string;
}

export interface MatchFallback {
  facilityId: string;
  name: string;
  level: FacilityLevel;
  phone: string;
  telHref: string | null;
  mapsHref: string;
  distanceKm: number;
  address: string;
  updatedAgo: string;
  reason: string;
}

export interface MatchResponse {
  fromFacilityId?: string | null;
  originLat?: number;
  originLon?: number;
  matches: FacilityMatch[];
  fallback: MatchFallback | null;
}

export interface TimelineItem {
  id?: string;
  event: string;
  status: ReferralStatus;
  at: string;
  note?: string;
}

export interface ReferralDTO {
  id: string;
  createdAt: string;
  referrerFacilityId: string | null;
  referrerFacilityName?: string;
  originLat?: number | null;
  originLon?: number | null;
  originLabel?: string | null;
  language: LanguageCode;
  transcript: string;
  fields: ReferralFields;
  missingCritical: string[];
  urgencyConfirmed?: boolean;
  clinicalReviewConfirmed?: boolean;
  chosenFacilityId: string | null;
  chosenFacilityName?: string | null;
  status: ReferralStatus;
  timeline: TimelineItem[];
  noteSeconds: number | null;
  outcomeText: string | null;
  hasAudio: boolean;
  audioMimeType?: string | null;
  activeAttempt?: {
    id: string;
    sequence: number;
    facilityId: string;
    status: ReferralStatus;
    receiverToken?: string;
  } | null;
  accessToken?: string | null;
  accessTokenExpiresAt?: string | null;
  accessRevokedAt?: string | null;
  accessCount?: number;
  lastAccessedAt?: string | null;
  piiMasked?: boolean;
}

export interface DashboardStats {
  total: number;
  byStatus: Record<ReferralStatus, number>;
  avgMinutesToAccept: number | null;
  outcomeFeedbackPercent: number;
  avgNoteSeconds: number | null;
}

export interface OsmSyncResponse {
  ok: boolean;
  syncedCount: number;
  createdCount: number;
  updatedCount: number;
  center: { lat: number; lon: number; label: string };
  radiusKm: number;
  govEnrichment?: {
    configured: boolean;
    enrichedCount: number;
    recordsFetched?: number;
    error?: string;
  };
}
