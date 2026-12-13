import crypto from 'node:crypto';
import { UrgencyLevel } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import { createEmptyFields, getMissingCritical, mergeFields } from '@/lib/extract';
import { computeDefaultExpiry, generateTokenNonce, PHI_SECURITY_HEADERS } from '@/lib/privacy';
import { prisma } from '@/lib/prisma';
import { computeDashboardStats, serializeReferral } from '@/lib/serializers';
import { LanguageCode, ReferralFields } from '@/lib/types';
import { suggestUrgency } from '@/lib/urgency';

export const dynamic = 'force-dynamic';

const VALID_LANGUAGES = new Set<LanguageCode>(['hi', 'hinglish', 'en', 'kn', 'ta', 'te']);
const VALID_URGENCY = new Set<UrgencyLevel>(['RED', 'AMBER', 'GREEN']);

function sanitizeFields(
  inputFields: Partial<ReferralFields> | undefined,
  transcript = ''
): ReferralFields {
  const merged = mergeFields(createEmptyFields(), inputFields || {});
  if (merged.urgency && !VALID_URGENCY.has(merged.urgency)) {
    merged.urgency = suggestUrgency(merged, transcript).level;
  }
  if (!merged.urgency) {
    merged.urgency = suggestUrgency(merged, transcript).level;
  }
  return merged;
}

export async function GET() {
  try {
    const user = await getServerSession();
    if (!user) {
      return NextResponse.json(
        { error: 'Authentication required to view referrals.' },
        { status: 401, headers: PHI_SECURITY_HEADERS }
      );
    }

    const where =
      user.role === 'ADMIN'
        ? {}
        : user.role === 'REFERRER'
        ? {
            OR: [
              { createdByUserId: user.id },
              ...(user.facilityId ? [{ referrerFacilityId: user.facilityId }] : []),
            ],
          }
        : user.facilityId
        ? { chosenFacilityId: user.facilityId, status: { not: 'draft' as const } }
        : { id: '__none__' };

    const rows = await prisma.referral.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
      },
    });
    const referrals = rows.map((r) =>
      serializeReferral(r, {
        maskPii: user.role === 'ADMIN',
        includeAccessToken: user.role === 'REFERRER' || user.role === 'RECEIVER',
      })
    );
    const stats = computeDashboardStats(referrals);
    return NextResponse.json({ referrals, stats }, { headers: PHI_SECURITY_HEADERS });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to load referrals.';
    return NextResponse.json({ error: msg }, { status: 500, headers: PHI_SECURITY_HEADERS });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getServerSession();
    if (!user) {
      return NextResponse.json(
        { error: 'Sign in as a Referring Clinician to create referrals.' },
        { status: 401, headers: PHI_SECURITY_HEADERS }
      );
    }
    if (user.role !== 'REFERRER' && user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Only Referring Clinicians or District Admins can create referrals.' },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }
    const body = (await req.json()) as {
      id?: string;
      referrerFacilityId?: string | null;
      originLat?: unknown;
      originLon?: unknown;
      originLabel?: unknown;
      language?: LanguageCode;
      transcript?: unknown;
      fields?: Partial<ReferralFields>;
      chosenFacilityId?: string | null;
      noteSeconds?: unknown;
    };

    if (typeof body.transcript !== 'string') {
      return NextResponse.json({ error: 'transcript must be a string.' }, { status: 400 });
    }

    const referrerFacilityId =
      typeof body.referrerFacilityId === 'string' && body.referrerFacilityId.trim()
        ? body.referrerFacilityId.trim()
        : null;

    const originLat =
      typeof body.originLat === 'number' && Number.isFinite(body.originLat)
        ? body.originLat
        : null;
    const originLon =
      typeof body.originLon === 'number' && Number.isFinite(body.originLon)
        ? body.originLon
        : null;
    const originLabel =
      typeof body.originLabel === 'string' && body.originLabel.trim()
        ? body.originLabel.trim()
        : null;

    if (!referrerFacilityId && (originLat === null || originLon === null)) {
      return NextResponse.json(
        {
          error:
            'Either a referring facility (referrerFacilityId) or live GPS coordinates (originLat, originLon) must be provided.',
        },
        { status: 400 }
      );
    }

    if (referrerFacilityId) {
      const referrer = await prisma.facility.findUnique({ where: { id: referrerFacilityId } });
      if (!referrer) {
        return NextResponse.json(
          { error: `Unknown referrerFacilityId: ${referrerFacilityId}` },
          { status: 400 }
        );
      }
    }

    const chosenFacilityId = body.chosenFacilityId || null;
    if (chosenFacilityId) {
      const target = await prisma.facility.findUnique({ where: { id: chosenFacilityId } });
      if (!target) {
        return NextResponse.json(
          { error: `Unknown chosenFacilityId: ${chosenFacilityId}` },
          { status: 400 }
        );
      }
    }

    const lang: LanguageCode =
      body.language && VALID_LANGUAGES.has(body.language) ? body.language : 'hi';
    const cleanFields = sanitizeFields(body.fields, body.transcript);
    const missingCritical = getMissingCritical(cleanFields);
    const noteSeconds =
      typeof body.noteSeconds === 'number' && body.noteSeconds >= 0
        ? Math.round(body.noteSeconds)
        : null;

    if (body.id) {
      const existing = await prisma.referral.findUnique({ where: { id: body.id } });
      if (existing) {
        if (!canUserAccessReferral(user, existing)) {
          return NextResponse.json(
            { error: 'You do not have permission to edit this referral.' },
            { status: 403, headers: PHI_SECURITY_HEADERS }
          );
        }
        if (existing.status !== 'draft') {
          return NextResponse.json(
            {
              error: `Referral ${body.id} has already been sent (status: ${existing.status}) and cannot be overwritten as a draft.`,
            },
            { status: 409 }
          );
        }

        const updated = await prisma.referral.update({
          where: { id: body.id },
          data: {
            referrerFacilityId,
            originLat,
            originLon,
            originLabel,
            chosenFacilityId: chosenFacilityId ?? existing.chosenFacilityId,
            language: lang,
            transcript: body.transcript,
            patientName: cleanFields.patientName,
            age: cleanFields.age,
            sex: cleanFields.sex,
            gestationWeeks: cleanFields.gestationWeeks,
            chiefComplaint: cleanFields.chiefComplaint,
            onsetTime: cleanFields.onsetTime,
            bpSys: cleanFields.vitals.bpSys,
            bpDia: cleanFields.vitals.bpDia,
            pulse: cleanFields.vitals.pulse,
            spo2: cleanFields.vitals.spo2,
            temp: cleanFields.vitals.temp,
            treatmentGiven: cleanFields.treatmentGiven,
            reason: cleanFields.reason,
            serviceNeeded: cleanFields.serviceNeeded,
            urgency: cleanFields.urgency,
            scheme: cleanFields.scheme,
            callback: cleanFields.callback,
            transport: cleanFields.transport,
            missingCritical,
            ...(noteSeconds !== null ? { noteSeconds } : {}),
          },
          include: {
            timeline: true,
            referrerFacility: true,
            chosenFacility: true,
          },
        });

        return NextResponse.json(
          { referral: serializeReferral(updated, { includeAccessToken: true }) },
          { headers: PHI_SECURITY_HEADERS }
        );
      }
    }

    const newId = body.id || `ref-${crypto.randomBytes(6).toString('hex')}`;
    const created = await prisma.referral.create({
      data: {
        id: newId,
        createdByUserId: user.id,
        referrerFacilityId,
        originLat,
        originLon,
        originLabel,
        chosenFacilityId,
        language: lang,
        transcript: body.transcript,
        patientName: cleanFields.patientName,
        age: cleanFields.age,
        sex: cleanFields.sex,
        gestationWeeks: cleanFields.gestationWeeks,
        chiefComplaint: cleanFields.chiefComplaint,
        onsetTime: cleanFields.onsetTime,
        bpSys: cleanFields.vitals.bpSys,
        bpDia: cleanFields.vitals.bpDia,
        pulse: cleanFields.vitals.pulse,
        spo2: cleanFields.vitals.spo2,
        temp: cleanFields.vitals.temp,
        treatmentGiven: cleanFields.treatmentGiven,
        reason: cleanFields.reason,
        serviceNeeded: cleanFields.serviceNeeded,
        urgency: cleanFields.urgency,
        scheme: cleanFields.scheme,
        callback: cleanFields.callback,
        transport: cleanFields.transport,
        missingCritical,
        status: 'draft',
        noteSeconds,
        accessTokenNonce: generateTokenNonce(),
        accessTokenExpiresAt: computeDefaultExpiry(),
        timeline: {
          create: {
            event: 'Draft created',
            status: 'draft',
          },
        },
      },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
      },
    });

    return NextResponse.json(
      { referral: serializeReferral(created, { includeAccessToken: true }) },
      { status: 201, headers: PHI_SECURITY_HEADERS }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save referral.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
