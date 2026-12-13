import type { Facility, Referral, ReferralTimeline } from '@prisma/client';
import { formatUpdatedAgo } from './match';
import { createReferralAccessToken, maskPatientName, maskPhoneNumber } from './privacy';
import {
  DashboardStats,
  FacilityDTO,
  LanguageCode,
  ReferralDTO,
  ReferralStatus,
} from './types';

export function serializeFacility(facility: Facility, nowMs = Date.now()): FacilityDTO {
  const updatedAt = facility.updatedAt.toISOString();
  return {
    id: facility.id,
    name: facility.name,
    level: facility.level,
    role: facility.role,
    lat: facility.lat,
    lon: facility.lon,
    services: facility.services,
    schemes: facility.schemes,
    capacity: facility.capacity,
    beds: facility.beds,
    phone: facility.phone,
    address: facility.address,
    source: facility.source,
    osmId: facility.osmId,
    operator: facility.operator,
    capabilitiesVerified: facility.capabilitiesVerified,
    updatedAt,
    updatedAgo: formatUpdatedAgo(updatedAt, nowMs),
  };
}

export type ReferralWithRelations = Referral & {
  timeline: ReferralTimeline[];
  referrerFacility?: Facility | null;
  chosenFacility?: Facility | null;
};

export function serializeReferral(
  row: ReferralWithRelations,
  options?: { maskPii?: boolean; includeAccessToken?: boolean }
): ReferralDTO {
  const maskPii = Boolean(options?.maskPii);
  const includeAccessToken = Boolean(options?.includeAccessToken);

  const fallbackOrigin =
    row.originLabel ||
    (row.originLat != null && row.originLon != null
      ? `GPS (${row.originLat.toFixed(4)}, ${row.originLon.toFixed(4)})`
      : row.referrerFacilityId || 'Live Field Origin');

  const accessToken =
    includeAccessToken && row.accessTokenNonce && !row.accessRevokedAt
      ? createReferralAccessToken(row.id, row.accessTokenNonce)
      : null;

  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    referrerFacilityId: row.referrerFacilityId,
    referrerFacilityName: row.referrerFacility?.name ?? fallbackOrigin,
    originLat: row.originLat,
    originLon: row.originLon,
    originLabel: row.originLabel,
    language: row.language as LanguageCode,
    transcript: maskPii ? '[Protected PHI — open authorized referral link]' : row.transcript,
    fields: {
      patientName: maskPii ? maskPatientName(row.patientName) : row.patientName,
      age: row.age,
      sex: (row.sex as 'F' | 'M' | 'O' | null) ?? null,
      gestationWeeks: row.gestationWeeks,
      chiefComplaint: row.chiefComplaint,
      onsetTime: row.onsetTime,
      vitals: {
        bpSys: row.bpSys,
        bpDia: row.bpDia,
        pulse: row.pulse,
        spo2: row.spo2,
        temp: row.temp,
      },
      treatmentGiven: row.treatmentGiven,
      reason: row.reason,
      serviceNeeded: row.serviceNeeded,
      urgency: row.urgency,
      scheme: row.scheme,
      callback: maskPii ? maskPhoneNumber(row.callback) : row.callback,
      transport: row.transport,
    },
    missingCritical: row.missingCritical,
    chosenFacilityId: row.chosenFacilityId,
    chosenFacilityName: row.chosenFacility?.name ?? null,
    status: row.status,
    timeline: [...row.timeline]
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .map((item) => ({
        id: item.id,
        event: item.event,
        status: item.status,
        at: item.at.toISOString(),
        ...(item.note ? { note: item.note } : {}),
      })),
    noteSeconds: row.noteSeconds,
    outcomeText: row.outcomeText,
    hasAudio: row.hasAudio,
    audioMimeType: row.audioMimeType,
    accessToken,
    accessTokenExpiresAt: row.accessTokenExpiresAt?.toISOString() ?? null,
    accessRevokedAt: row.accessRevokedAt?.toISOString() ?? null,
    accessCount: row.accessCount,
    lastAccessedAt: row.lastAccessedAt?.toISOString() ?? null,
    piiMasked: maskPii,
  };
}

export function computeDashboardStats(referrals: ReferralDTO[]): DashboardStats {
  const byStatus: Record<ReferralStatus, number> = {
    draft: 0,
    sent: 0,
    seen: 0,
    accepted: 0,
    need_info: 0,
    declined: 0,
    outcome: 0,
  };

  let acceptMinutesSum = 0;
  let acceptMinutesCount = 0;
  let nonDraftCount = 0;
  let withOutcomeCount = 0;
  let noteSecondsSum = 0;
  let noteSecondsCount = 0;

  for (const ref of referrals) {
    if (Object.hasOwn(byStatus, ref.status)) {
      byStatus[ref.status] += 1;
    }

    if (ref.status !== 'draft') {
      nonDraftCount += 1;
      if (ref.outcomeText && ref.outcomeText.trim()) {
        withOutcomeCount += 1;
      }
    }

    if (typeof ref.noteSeconds === 'number' && ref.noteSeconds > 0) {
      noteSecondsSum += ref.noteSeconds;
      noteSecondsCount += 1;
    }

    const sentEntry = ref.timeline.find((t) => t.status === 'sent');
    const acceptedEntry = ref.timeline.find((t) => t.status === 'accepted');
    if (sentEntry && acceptedEntry) {
      const sentTs = Date.parse(sentEntry.at);
      const acceptedTs = Date.parse(acceptedEntry.at);
      if (acceptedTs >= sentTs) {
        acceptMinutesSum += (acceptedTs - sentTs) / 60_000;
        acceptMinutesCount += 1;
      }
    }
  }

  return {
    total: referrals.length,
    byStatus,
    avgMinutesToAccept:
      acceptMinutesCount > 0
        ? Math.round((acceptMinutesSum / acceptMinutesCount) * 10) / 10
        : null,
    outcomeFeedbackPercent:
      nonDraftCount > 0 ? Math.round((withOutcomeCount / nonDraftCount) * 100) : 0,
    avgNoteSeconds:
      noteSecondsCount > 0 ? Math.round((noteSecondsSum / noteSecondsCount) * 10) / 10 : null,
  };
}
