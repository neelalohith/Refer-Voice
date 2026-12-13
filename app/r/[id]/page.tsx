import Link from 'next/link';
import { notFound } from 'next/navigation';
import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { ReceiverViewClient } from '@/components/ReceiverViewClient';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerSession } from '@/lib/auth';
import { verifyReferralAccessToken } from '@/lib/privacy';
import { prisma } from '@/lib/prisma';
import { getAcknowledgementTimeoutMs } from '@/lib/referral-response';
import { serializeFacility, serializeReferral } from '@/lib/serializers';
import { isCurrentAttemptAuthorized } from '@/lib/transfer-attempt';

export const dynamic = 'force-dynamic';

export default async function ReceiverPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ attempt?: string; token?: string; t?: string }>;
}) {
  const { id } = await params;
  const credentials = await searchParams;

  let row = await prisma.referral.findUnique({
    where: { id },
    include: {
      timeline: true,
      referrerFacility: true,
      chosenFacility: true,
      transferAttempts: true,
    },
  });

  if (!row) {
    notFound();
  }

  const user = await getServerSession();
  const attemptOk =
    Boolean(credentials.attempt && credentials.token) &&
    isCurrentAttemptAuthorized(row.transferAttempts, credentials.attempt, credentials.token);
  const hmacCheck = verifyReferralAccessToken({
    referralId: row.id,
    nonce: row.accessTokenNonce,
    token: credentials.t?.trim() || null,
    expiresAt: row.accessTokenExpiresAt,
    revokedAt: row.accessRevokedAt,
  });
  const roleOk =
    user?.role === 'RECEIVER' && Boolean(user.facilityId && user.facilityId === row.chosenFacilityId);
  const blockedReferrer = user?.role === 'REFERRER';

  if (blockedReferrer || (!attemptOk && !hmacCheck.valid && !roleOk)) {
    const reasonText = blockedReferrer
      ? 'Referring clinician accounts cannot open the receiving hospital casualty console.'
      : hmacCheck.reason === 'revoked'
      ? 'This referral link was revoked by the referring clinician.'
      : hmacCheck.reason === 'expired'
      ? 'This 24-hour secure referral link has expired for patient privacy.'
      : 'An authorized receiving hospital account or valid signed referral link is required.';

    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <Card className="border-rose-200 shadow-md">
          <CardHeader>
            <div className="mb-2 flex items-center gap-2">
              <Badge variant="critical">Protected Patient Record</Badge>
              <Badge variant="outline">Access Denied</Badge>
            </div>
            <CardTitle className="flex items-center gap-2 text-xl">
              <ShieldAlert className="h-5 w-5 text-rose-600" />
              <span>Authorized Casualty Access Required</span>
            </CardTitle>
            <CardDescription>{reasonText}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Alert variant="warning">
              <AlertTitle>Patient Privacy &amp; Role Separation Active</AlertTitle>
              <AlertDescription>
                Patient demographics, vitals, clinical transcript, and audio recordings are hidden
                unless accessed by the assigned receiving hospital’s casualty team.
              </AlertDescription>
            </Alert>
            <Button asChild variant="outline">
              <Link href="/">Return to ReferVoice</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Record access audit & transition "sent" -> "seen" atomically
  row = await prisma.$transaction(async (tx) => {
    const active = row!.transferAttempts.length
      ? row!.transferAttempts.reduce((latest, item) =>
          item.sequence > latest.sequence ? item : latest
        )
      : null;

    await tx.referral.update({
      where: { id },
      data: {
        accessCount: { increment: 1 },
        lastAccessedAt: new Date(),
      },
    });

    if (row!.status === 'sent') {
      const seen = await tx.referral.updateMany({
        where: { id, status: 'sent' },
        data: { status: 'seen' },
      });
      if (seen.count === 1) {
        await tx.referralTimeline.create({
          data: {
            referralId: id,
            event: 'Opened by receiving doctor (verified access)',
            status: 'seen',
          },
        });
        if (active) {
          await tx.transferAttempt.updateMany({
            where: { id: active.id, status: 'sent' },
            data: { status: 'seen' },
          });
        }
      }
    }

    return tx.referral.findUniqueOrThrow({
      where: { id },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
        transferAttempts: true,
      },
    });
  });

  const nowMs = Date.now();
  return (
    <ReceiverViewClient
      initialReferral={serializeReferral(row)}
      referrerFacility={
        row.referrerFacility ? serializeFacility(row.referrerFacility, nowMs) : null
      }
      chosenFacility={
        row.chosenFacility ? serializeFacility(row.chosenFacility, nowMs) : null
      }
      receiverAttempt={
        row.transferAttempts.length
          ? (() => {
              const active = row.transferAttempts.reduce((latest, item) =>
                item.sequence > latest.sequence ? item : latest
              );
              return { id: active.id, token: active.receiverToken };
            })()
          : null
      }
      acknowledgementTimeoutMs={getAcknowledgementTimeoutMs()}
    />
  );
}
