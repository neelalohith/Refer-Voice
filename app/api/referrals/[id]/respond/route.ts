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

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const existing = await prisma.referral.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json(
        { error: `Referral not found: ${id}` },
        { status: 404, headers: PHI_SECURITY_HEADERS }
      );
    }
    const user = await getServerSession();
    const check = verifyReferralAccessToken({
      referralId: existing.id,
      nonce: existing.accessTokenNonce,
      token: extractTokenFromRequest(req),
      expiresAt: existing.accessTokenExpiresAt,
      revokedAt: existing.accessRevokedAt,
    });
    const authorized =
      check.valid ||
      (user?.role === 'RECEIVER' && Boolean(user.facilityId && user.facilityId === existing.chosenFacilityId));
    if (!authorized) {
      return NextResponse.json(
        { error: `Unauthorized casualty action (${check.reason || 'invalid'}).` },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }
    if (existing.status === 'draft') {
      return NextResponse.json(
        { error: 'Cannot respond to a draft referral before it is sent.' },
        { status: 409 }
      );
    }

    const body = (await req.json()) as { action?: unknown; note?: unknown };
    const actionMap: Record<string, { status: ReferralStatus; label: string }> = {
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

    const cleanNote =
      typeof body.note === 'string' && body.note.trim() ? body.note.trim() : undefined;

    const updated = await prisma.referral.update({
      where: { id },
      data: {
        status: mapped.status,
        timeline: {
          create: {
            event: mapped.label,
            status: mapped.status,
            ...(cleanNote ? { note: cleanNote } : {}),
          },
        },
      },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
      },
    });

    return NextResponse.json({ referral: serializeReferral(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save response.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
