import { ReferralStatus } from '@prisma/client';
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
import { isAwaitingReceiverAction } from '@/lib/referral-response';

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
    const body = (await req.json()) as { action?: unknown; note?: unknown; staffName?: unknown; attemptId?: unknown; receiverToken?: unknown };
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
        { error: 'Unauthorized casualty action or superseded transfer attempt.' },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }
    const actionMap: Record<string, { status: ReferralStatus; label: string }> = {
      acknowledge: { status: 'acknowledged', label: 'Acknowledged by receiving hospital' },
      acknowledged: { status: 'acknowledged', label: 'Acknowledged by receiving hospital' },
      accept: { status: 'accepted', label: 'Accepted by casualty team' },
      accepted: { status: 'accepted', label: 'Accepted by casualty team' },
      need_info: { status: 'need_info', label: 'Receiver requested more information' },
      declined: { status: 'declined', label: 'Cannot accept at this facility' },
      decline: { status: 'declined', label: 'Cannot accept at this facility' },
    };

    const mapped = actionMap[String(body.action || '').trim().toLowerCase()];
    if (!mapped) {
      return NextResponse.json(
        { error: `Invalid action "${body.action}". Expected accept, need_info, or declined.` },
        { status: 400 }
      );
    }

    if (existing.status === mapped.status) {
      const current = await prisma.referral.findUniqueOrThrow({
        where: { id },
        include: { timeline: true, referrerFacility: true, chosenFacility: true, transferAttempts: true },
      });
      return NextResponse.json({ referral: serializeReferral(current) });
    }

    if (!isAwaitingReceiverAction(existing.status)) {
      return NextResponse.json(
        { error: 'This referral is no longer awaiting a casualty disposition.' },
        { status: 409 }
      );
    }

    const staffName = typeof body.staffName === 'string' ? body.staffName.trim().slice(0, 100) : '';
    if (mapped.status === 'acknowledged' && staffName.length < 2) {
      return NextResponse.json({ error: 'Enter the receiving staff member name to acknowledge receipt.' }, { status: 400 });
    }

    const cleanNote =
      typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 1000) : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.referral.updateMany({
        where: { id, status: existing.status },
        data: { status: mapped.status },
      });
      if (claimed.count !== 1) {
        const latest = await tx.referral.findUnique({ where: { id }, include: { timeline: true, referrerFacility: true, chosenFacility: true, transferAttempts: true } });
        if (latest?.status === mapped.status) return latest;
        throw new Error('CONFLICT: Referral state changed; refresh before responding.');
      }

      await tx.referralTimeline.create({
        data: {
          referralId: id,
          event: mapped.label,
          status: mapped.status,
          ...((mapped.status === 'acknowledged' || cleanNote) ? {
            note: [mapped.status === 'acknowledged' ? `Staff: ${staffName}` : null, cleanNote]
              .filter(Boolean).join(' • '),
          } : {}),
        },
      });
      if (existing.transferAttempts.length) {
        const active = existing.transferAttempts.reduce((latest, item) => item.sequence > latest.sequence ? item : latest);
        await tx.transferAttempt.update({ where: { id: active.id }, data: { status: mapped.status } });
      }
      return tx.referral.findUniqueOrThrow({
        where: { id },
        include: { timeline: true, referrerFacility: true, chosenFacility: true, transferAttempts: true },
      });
    });

    return NextResponse.json({ referral: serializeReferral(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save response.';
    return NextResponse.json({ error: msg.replace(/^CONFLICT:\s*/, '') }, { status: msg.startsWith('CONFLICT:') ? 409 : 500 });
  }
}
