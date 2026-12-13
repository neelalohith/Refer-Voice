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
        { error: `Unauthorized outcome submission (${check.reason || 'invalid'}).` },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }
    if (existing.status === 'draft') {
      return NextResponse.json(
        { error: 'Cannot record outcome for an unsent draft.' },
        { status: 409 }
      );
    }

    const body = (await req.json()) as { text?: unknown };
    if (typeof body.text !== 'string' || !body.text.trim()) {
      return NextResponse.json({ error: 'Outcome text is required.' }, { status: 400 });
    }

    const cleanText = body.text.trim();
    const updated = await prisma.referral.update({
      where: { id },
      data: {
        outcomeText: cleanText,
        status: 'outcome',
        timeline: {
          create: {
            event: 'Outcome recorded',
            status: 'outcome',
            note: cleanText,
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
    const msg = err instanceof Error ? err.message : 'Unable to save outcome.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
