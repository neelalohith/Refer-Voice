import { NextRequest, NextResponse } from 'next/server';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import { computeDefaultExpiry, generateTokenNonce, PHI_SECURITY_HEADERS } from '@/lib/privacy';
import { prisma } from '@/lib/prisma';
import { serializeReferral } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getServerSession();
    if (!user) {
      return NextResponse.json(
        { error: 'Authentication required to manage referral links.' },
        { status: 401, headers: PHI_SECURITY_HEADERS }
      );
    }
    const { id } = await context.params;
    const existing = await prisma.referral.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json(
        { error: `Referral not found: ${id}` },
        { status: 404, headers: PHI_SECURITY_HEADERS }
      );
    }
    if (!canUserAccessReferral(user, existing) || user.role === 'RECEIVER') {
      return NextResponse.json(
        { error: 'Forbidden: only the originating clinician or admin can revoke or rotate links.' },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }

    const body = (await req.json()) as { action?: unknown; ttlHours?: unknown };
    const action = String(body.action || '').trim().toLowerCase();

    if (action === 'revoke') {
      const updated = await prisma.referral.update({
        where: { id },
        data: {
          accessRevokedAt: new Date(),
          timeline: {
            create: {
              event: 'Secure casualty link revoked by referring clinician',
              status: existing.status,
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
    }

    if (action === 'rotate') {
      const ttlHours =
        typeof body.ttlHours === 'number' && Number.isFinite(body.ttlHours)
          ? Math.min(72, Math.max(1, Math.round(body.ttlHours)))
          : 24;

      const updated = await prisma.referral.update({
        where: { id },
        data: {
          accessTokenNonce: generateTokenNonce(),
          accessTokenExpiresAt: computeDefaultExpiry(ttlHours),
          accessRevokedAt: null,
          timeline: {
            create: {
              event: `New ${ttlHours}h secure casualty link issued (previous link invalidated)`,
              status: existing.status,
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
    }

    return NextResponse.json(
      { error: 'Invalid action. Expected "revoke" or "rotate".' },
      { status: 400, headers: PHI_SECURITY_HEADERS }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update referral link security.';
    return NextResponse.json({ error: msg }, { status: 500, headers: PHI_SECURITY_HEADERS });
  }
}
