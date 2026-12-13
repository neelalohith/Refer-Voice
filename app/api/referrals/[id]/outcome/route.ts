import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';
import {
  extractTokenFromRequest,
  PHI_SECURITY_HEADERS,
  verifyReferralAccessToken,
} from '@/lib/privacy';
import { prisma } from '@/lib/prisma';
import { serializeReferral } from '@/lib/serializers';
import { isCurrentAttemptAuthorized } from '@/lib/transfer-attempt';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const existing = await prisma.referral.findUnique({ where: { id }, include: { transferAttempts: true } });
    if (!existing) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
    }
    if (existing.status !== 'accepted') {
      return NextResponse.json(
        { error: 'The active destination must accept before recording the post-arrival outcome.' },
        { status: 409 }
      );
    }

    const body = (await req.json()) as { text?: unknown; attemptId?: unknown; receiverToken?: unknown };
    const user = await getServerSession();
    const hmacCheck = verifyReferralAccessToken({
      referralId: existing.id,
      nonce: existing.accessTokenNonce,
      token: extractTokenFromRequest(req),
      expiresAt: existing.accessTokenExpiresAt,
      revokedAt: existing.accessRevokedAt,
    });
    const attemptOk =
      Boolean(body.attemptId && body.receiverToken) &&
      isCurrentAttemptAuthorized(existing.transferAttempts, body.attemptId, body.receiverToken);
    const roleOk =
      user?.role === 'RECEIVER' &&
      Boolean(user.facilityId && user.facilityId === existing.chosenFacilityId);
    if (!attemptOk && !hmacCheck.valid && !roleOk) {
      return NextResponse.json(
        { error: 'Unauthorized outcome submission or superseded transfer attempt.' },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }
    const active = existing.transferAttempts.length
      ? existing.transferAttempts.reduce((latest, item) => item.sequence > latest.sequence ? item : latest)
      : null;
    if (active && active.status !== 'accepted') {
      return NextResponse.json({ error: 'The active destination must accept before an outcome can be recorded.' }, { status: 409 });
    }
    if (typeof body.text !== 'string' || !body.text.trim()) {
      return NextResponse.json({ error: 'Outcome text is required.' }, { status: 400 });
    }

    const cleanText = body.text.trim();
    const updated = await prisma.$transaction(async (tx) => {
      await tx.referral.update({
        where: { id },
        data: { outcomeText: cleanText, status: 'outcome', timeline: { create: { event: 'Outcome recorded', status: 'outcome', note: cleanText } } },
      });
      if (active) await tx.transferAttempt.update({ where: { id: active.id }, data: { status: 'outcome' } });
      return tx.referral.findUniqueOrThrow({
        where: { id },
        include: { timeline: true, referrerFacility: true, chosenFacility: true, transferAttempts: true },
      });
    });

    return NextResponse.json({ referral: serializeReferral(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save outcome.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
