import { NextRequest, NextResponse } from 'next/server';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import {
  extractTokenFromRequest,
  PHI_SECURITY_HEADERS,
  verifyReferralAccessToken,
} from '@/lib/privacy';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';
import { isCurrentAttemptAuthorized } from '@/lib/transfer-attempt';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const viewer = req.nextUrl.searchParams.get('viewer');
    const attemptId = req.nextUrl.searchParams.get('attempt');
    const receiverToken = req.nextUrl.searchParams.get('token');

    let referral = await prisma.referral.findUnique({
      where: { id },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
        transferAttempts: true,
      },
    });

    if (!referral) {
      return NextResponse.json(
        { error: `Referral not found: ${id}` },
        { status: 404, headers: PHI_SECURITY_HEADERS }
      );
    }

    const user = await getServerSession();
    const hmacCheck = verifyReferralAccessToken({
      referralId: referral.id,
      nonce: referral.accessTokenNonce,
      token: extractTokenFromRequest(req),
      expiresAt: referral.accessTokenExpiresAt,
      revokedAt: referral.accessRevokedAt,
    });
    const attemptAuthorized = isCurrentAttemptAuthorized(
      referral.transferAttempts,
      attemptId,
      receiverToken
    );

    if (viewer === 'receiver') {
      const authorizedReceiver =
        (attemptId && attemptAuthorized) ||
        hmacCheck.valid ||
        (user?.role === 'RECEIVER' && user.facilityId === referral.chosenFacilityId);
      if (!authorizedReceiver || user?.role === 'REFERRER') {
        return NextResponse.json(
          { error: 'Unauthorized or superseded receiving link.' },
          { status: 403, headers: PHI_SECURITY_HEADERS }
        );
      }

      if (referral.status === 'sent') {
        referral = await prisma.referral.update({
          where: { id },
          data: {
            status: 'seen',
            accessCount: { increment: 1 },
            lastAccessedAt: new Date(),
            timeline: {
              create: {
                event: 'Opened by receiving doctor (verified secure link)',
                status: 'seen',
              },
            },
            ...(referral.transferAttempts.length
              ? {
                  transferAttempts: {
                    update: {
                      where: {
                        id: referral.transferAttempts.reduce((latest, item) =>
                          item.sequence > latest.sequence ? item : latest
                        ).id,
                      },
                      data: { status: 'seen' },
                    },
                  },
                }
              : {}),
          },
          include: {
            timeline: true,
            referrerFacility: true,
            chosenFacility: true,
            transferAttempts: true,
          },
        });
      }
    } else if (!canUserAccessReferral(user, referral)) {
      return NextResponse.json(
        { error: user ? 'Forbidden: you do not have access to this referral.' : 'Authentication required.' },
        { status: user ? 403 : 401, headers: PHI_SECURITY_HEADERS }
      );
    }

    const nowMs = Date.now();
    return NextResponse.json(
      {
        referral: serializeReferral(referral, {
          maskPii: user?.role === 'ADMIN' && viewer !== 'receiver',
          includeAccessToken: viewer !== 'receiver' && user?.role !== 'ADMIN',
          includeReceiverToken: viewer === 'receiver' || user?.role === 'RECEIVER',
        }),
        referrerFacility: referral.referrerFacility
          ? serializeFacility(referral.referrerFacility, nowMs)
          : null,
        chosenFacility: referral.chosenFacility
          ? serializeFacility(referral.chosenFacility, nowMs)
          : null,
      },
      { headers: PHI_SECURITY_HEADERS }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to fetch referral.';
    return NextResponse.json({ error: msg }, { status: 500, headers: PHI_SECURITY_HEADERS });
  }
}
