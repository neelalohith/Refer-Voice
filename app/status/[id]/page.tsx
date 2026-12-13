import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { StatusTrackerClient } from '@/components/StatusTrackerClient';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getAcknowledgementTimeoutMs } from '@/lib/referral-response';
import { serializeFacility, serializeReferral } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

export default async function ReferralStatusPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getServerSession();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/status/${id}`)}`);
  }

  const row = await prisma.referral.findUnique({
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

  if (!canUserAccessReferral(user, row)) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <Card className="border-rose-200 shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-rose-600" />
              <span>Access Denied — Not Your Referral</span>
            </CardTitle>
            <CardDescription>
              This patient referral belongs to another clinician or facility. Role-based access
              control prevents viewing other clinicians’ patient records.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href={user.role === 'RECEIVER' ? '/receiver' : '/'}>
                Return to Authorized View
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const nowMs = Date.now();
  return (
    <StatusTrackerClient
      initialReferral={serializeReferral(row, {
        maskPii: user.role === 'ADMIN',
        includeAccessToken: user.role !== 'ADMIN',
        includeReceiverToken: false,
      })}
      initialReferrerFacility={
        row.referrerFacility ? serializeFacility(row.referrerFacility, nowMs) : null
      }
      initialChosenFacility={
        row.chosenFacility ? serializeFacility(row.chosenFacility, nowMs) : null
      }
      acknowledgementTimeoutMs={getAcknowledgementTimeoutMs()}
    />
  );
}
