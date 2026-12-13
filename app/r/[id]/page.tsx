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
import { serializeFacility, serializeReferral } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

export default async function ReceiverPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { id } = await params;
  const { t } = await searchParams;
  const token = typeof t === 'string' ? t.trim() : null;

  let row = await prisma.referral.findUnique({
    where: { id },
    include: {
      timeline: true,
      referrerFacility: true,
      chosenFacility: true,
    },
  });

  if (!row) {
    notFound();
  }

  const user = await getServerSession();
  const verification = verifyReferralAccessToken({
    referralId: row.id,
    nonce: row.accessTokenNonce,
    token,
    expiresAt: row.accessTokenExpiresAt,
    revokedAt: row.accessRevokedAt,
  });

  const authorizedViaRole =
    user?.role === 'RECEIVER' && Boolean(user.facilityId && user.facilityId === row.chosenFacilityId);

  // Strict role separation: signed-in REFERRER accounts cannot open the receiving casualty console
  const blockedReferrer = user?.role === 'REFERRER';

  if (blockedReferrer || (!verification.valid && !authorizedViaRole)) {
    const reasonText =
      verification.reason === 'revoked'
        ? 'This referral link was revoked by the referring clinician.'
        : verification.reason === 'expired'
        ? 'This 24-hour secure referral link has expired for patient privacy.'
        : 'A valid cryptographic access token (?t=...) is required to view protected patient health information.';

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
              <span>Authorized Casualty Link Required</span>
            </CardTitle>
            <CardDescription>{reasonText}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Alert variant="warning">
              <AlertTitle>Patient Privacy Protection Active</AlertTitle>
              <AlertDescription>
                Patient demographics, vitals, clinical transcript, and audio recordings are hidden
                unless accessed through a valid, non-expired signed referral link. Contact the
                referring PHC to request a freshly rotated link if needed.
              </AlertDescription>
            </Alert>
            <Button asChild variant="outline">
              <Link href="/">Return to ReferVoice Intake</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Record access audit count & timestamp; transition "sent" -> "seen" on first verified open
  row = await prisma.referral.update({
    where: { id },
    data: {
      accessCount: { increment: 1 },
      lastAccessedAt: new Date(),
      ...(row.status === 'sent'
        ? {
            status: 'seen',
            timeline: {
              create: {
                event: 'Opened by receiving doctor (verified secure link)',
                status: 'seen',
              },
            },
          }
        : {}),
    },
    include: {
      timeline: true,
      referrerFacility: true,
      chosenFacility: true,
    },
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
      accessToken={token}
    />
  );
}
