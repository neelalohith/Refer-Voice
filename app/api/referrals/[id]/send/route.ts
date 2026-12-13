import { UrgencyLevel } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import { createEmptyFields, getMissingCritical, mergeFields } from '@/lib/extract';
import { computeDefaultExpiry, generateTokenNonce, PHI_SECURITY_HEADERS } from '@/lib/privacy';
import { prisma } from '@/lib/prisma';
import { serializeReferral } from '@/lib/serializers';
import { ReferralFields } from '@/lib/types';
import { suggestUrgency } from '@/lib/urgency';

export const dynamic = 'force-dynamic';

const VALID_URGENCY = new Set<UrgencyLevel>(['RED', 'AMBER', 'GREEN']);

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getServerSession();
    if (!user) {
      return NextResponse.json(
        { error: 'Authentication required to dispatch referral.' },
        { status: 401, headers: PHI_SECURITY_HEADERS }
      );
    }
    const { id } = await context.params;
    const existing = await prisma.referral.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
    }
    if (!canUserAccessReferral(user, existing) || user.role === 'RECEIVER') {
      return NextResponse.json(
        { error: 'Forbidden: only the originating clinician can dispatch this referral.' },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }

    if (existing.status !== 'draft') {
      return NextResponse.json(
        { error: `Referral ${id} cannot be sent from status "${existing.status}".` },
        { status: 409 }
      );
    }

    const body = (await req.json()) as {
      chosenFacilityId?: string;
      fields?: Partial<ReferralFields>;
      noteSeconds?: unknown;
      transcript?: unknown;
    };

    const targetId = body.chosenFacilityId || existing.chosenFacilityId;
    if (!targetId) {
      return NextResponse.json(
        { error: 'chosenFacilityId is required to send referral.' },
        { status: 400 }
      );
    }

    const facility = await prisma.facility.findUnique({ where: { id: targetId } });
    if (!facility) {
      return NextResponse.json(
        { error: `Unknown chosenFacilityId: ${targetId}` },
        { status: 400 }
      );
    }

    const nextTranscript =
      typeof body.transcript === 'string' ? body.transcript : existing.transcript;

    let fieldPatch: Record<string, unknown> = {};
    if (body.fields && typeof body.fields === 'object') {
      const merged = mergeFields(createEmptyFields(), body.fields);
      if (!merged.urgency || !VALID_URGENCY.has(merged.urgency)) {
        merged.urgency = suggestUrgency(merged, nextTranscript).level;
      }
      fieldPatch = {
        patientName: merged.patientName,
        age: merged.age,
        sex: merged.sex,
        gestationWeeks: merged.gestationWeeks,
        chiefComplaint: merged.chiefComplaint,
        onsetTime: merged.onsetTime,
        bpSys: merged.vitals.bpSys,
        bpDia: merged.vitals.bpDia,
        pulse: merged.vitals.pulse,
        spo2: merged.vitals.spo2,
        temp: merged.vitals.temp,
        treatmentGiven: merged.treatmentGiven,
        reason: merged.reason,
        serviceNeeded: merged.serviceNeeded,
        urgency: merged.urgency,
        scheme: merged.scheme,
        callback: merged.callback,
        transport: merged.transport,
        missingCritical: getMissingCritical(merged),
      };
    }

    const noteSeconds =
      typeof body.noteSeconds === 'number' && body.noteSeconds >= 0
        ? Math.round(body.noteSeconds)
        : existing.noteSeconds;

    const updated = await prisma.referral.update({
      where: { id },
      data: {
        ...fieldPatch,
        transcript: nextTranscript,
        chosenFacilityId: facility.id,
        noteSeconds,
        status: 'sent',
        accessTokenNonce: existing.accessTokenNonce || generateTokenNonce(),
        accessTokenExpiresAt: computeDefaultExpiry(),
        accessRevokedAt: null,
        timeline: {
          create: {
            event: `Sent to ${facility.name} (24h encrypted casualty link issued)`,
            status: 'sent',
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
      { referral: serializeReferral(updated, { includeAccessToken: true }) },
      { headers: PHI_SECURITY_HEADERS }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to send referral.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
