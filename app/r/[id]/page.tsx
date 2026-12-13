import { notFound } from 'next/navigation';
import React from 'react';
import { ReceiverViewClient } from '@/components/ReceiverViewClient';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';
import { isCurrentAttemptAuthorized } from '@/lib/transfer-attempt';
import { getAcknowledgementTimeoutMs } from '@/lib/referral-response';

export const dynamic = 'force-dynamic';

export default async function ReceiverPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ attempt?: string; token?: string }>;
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

  if (!isCurrentAttemptAuthorized(row.transferAttempts, credentials.attempt, credentials.token)) {
    notFound();
  }

  // Opening the receiver link automatically transitions "sent" -> "seen"
  if (row.status === 'sent') {
    row = await prisma.$transaction(async (tx) => {
      const active = row!.transferAttempts.length
        ? row!.transferAttempts.reduce((latest, item) => item.sequence > latest.sequence ? item : latest)
        : null;
      const seen = await tx.referral.updateMany({ where: { id, status: 'sent' }, data: { status: 'seen' } });
      if (seen.count === 1) {
        await tx.referralTimeline.create({ data: { referralId: id, event: 'Opened by receiving doctor', status: 'seen' } });
        if (active) await tx.transferAttempt.updateMany({ where: { id: active.id, status: 'sent' }, data: { status: 'seen' } });
      }
      return tx.referral.findUniqueOrThrow({
        where: { id },
        include: { timeline: true, referrerFacility: true, chosenFacility: true, transferAttempts: true },
      });
    });
  }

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
