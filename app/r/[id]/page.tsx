import { notFound } from 'next/navigation';
import React from 'react';
import { ReceiverViewClient } from '@/components/ReceiverViewClient';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

export default async function ReceiverPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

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

  // Opening the receiver link automatically transitions "sent" -> "seen"
  if (row.status === 'sent') {
    row = await prisma.referral.update({
      where: { id },
      data: {
        status: 'seen',
        timeline: {
          create: {
            event: 'Opened by receiving doctor',
            status: 'seen',
          },
        },
      },
      include: {
        timeline: true,
        referrerFacility: true,
        chosenFacility: true,
      },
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
    />
  );
}
