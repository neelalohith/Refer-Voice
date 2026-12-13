import { notFound } from 'next/navigation';
import React from 'react';
import { StatusTrackerClient } from '@/components/StatusTrackerClient';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';
import { getAcknowledgementTimeoutMs } from '@/lib/referral-response';

export const dynamic = 'force-dynamic';

export default async function ReferralStatusPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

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

  const nowMs = Date.now();
  return (
    <StatusTrackerClient
      initialReferral={serializeReferral(row, true)}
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
