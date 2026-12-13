import { UrgencyLevel } from '@prisma/client';
import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import { mergeFields } from '@/lib/extract';
import { computeDefaultExpiry, generateTokenNonce, PHI_SECURITY_HEADERS } from '@/lib/privacy';
import { prisma } from '@/lib/prisma';
import { serializeReferral } from '@/lib/serializers';
import { ReferralFields } from '@/lib/types';
import { validateDispatchAssessment } from '@/lib/dispatch-validation';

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
      urgencyConfirmed?: unknown;
      clinicalReviewConfirmed?: unknown;
      incompleteOverrideReason?: unknown;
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

    const existingFields: ReferralFields = {
      patientName: existing.patientName,
      age: existing.age,
      sex: (existing.sex as ReferralFields['sex']) ?? null,
      gestationWeeks: existing.gestationWeeks,
      chiefComplaint: existing.chiefComplaint,
      onsetTime: existing.onsetTime,
      vitals: {
        bpSys: existing.bpSys,
        bpDia: existing.bpDia,
        pulse: existing.pulse,
        spo2: existing.spo2,
        temp: existing.temp,
      },
      treatmentGiven: existing.treatmentGiven,
      reason: existing.reason,
      serviceNeeded: existing.serviceNeeded,
      urgency: existing.urgency && VALID_URGENCY.has(existing.urgency) ? existing.urgency : null,
      scheme: existing.scheme,
      callback: existing.callback,
      transport: existing.transport,
    };
    const merged = mergeFields(
      existingFields,
      body.fields && typeof body.fields === 'object' ? body.fields : {}
    );
    if (merged.urgency && !VALID_URGENCY.has(merged.urgency)) merged.urgency = null;

    const validation = validateDispatchAssessment({
      fields: merged,
      transcript: nextTranscript,
      clinicalReviewConfirmed: body.clinicalReviewConfirmed === true,
      urgencyConfirmed: body.urgencyConfirmed === true,
      incompleteOverrideReason:
        typeof body.incompleteOverrideReason === 'string' ? body.incompleteOverrideReason : null,
    });
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error, missingCritical: validation.missingCritical },
        { status: 400 }
      );
    }

    const fieldPatch: Record<string, unknown> = {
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
      missingCritical: validation.missingCritical,
    };

    const noteSeconds =
      typeof body.noteSeconds === 'number' && body.noteSeconds >= 0
        ? Math.round(body.noteSeconds)
        : existing.noteSeconds;

    const receiverToken = crypto.randomBytes(32).toString('base64url');
    await prisma.$transaction(async (tx) => {
      await tx.referral.update({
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
          create: [
            {
              event: 'Clinical observations reviewed by clinician',
              status: 'sent',
            },
            {
              event: `Urgency confirmed by clinician: ${merged.urgency}`,
              status: 'sent',
            },
            {
              event: `Sent to ${facility.name}`,
              status: 'sent',
              ...(validation.overrideReason
                ? { note: `Incomplete clinical assessment reviewed for emergency dispatch: ${validation.overrideReason}` }
                : {}),
            },
          ],
        },
        },
      });
      await tx.transferAttempt.create({
        data: { referralId: id, sequence: 1, facilityId: facility.id, status: 'sent', receiverToken },
      });
    });
    const withAttempt = await prisma.referral.findUniqueOrThrow({
      where: { id },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
        transferAttempts: true,
      },
    });

    return NextResponse.json({ referral: serializeReferral(withAttempt) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to send referral.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
