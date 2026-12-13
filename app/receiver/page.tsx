import Link from 'next/link';
import { redirect } from 'next/navigation';
import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { ReceiverInboxClient } from '@/components/ReceiverInboxClient';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { serializeFacility, serializeReferral } from '@/lib/serializers';

export const dynamic = 'force-dynamic';

export default async function ReceiverInboxPage() {
  const user = await getServerSession();
  if (!user) {
    redirect('/login?next=/receiver');
  }

  if (user.role !== 'RECEIVER') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <Card className="border-amber-200 shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-amber-600" />
              <span>Receiving Hospital Role Required</span>
            </CardTitle>
            <CardDescription>
              You are signed in as <strong>{user.name}</strong> ({user.role}). Only Receiving
              Hospital Casualty Officers can access a hospital’s incoming referral inbox.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button asChild variant="outline">
              <Link href={user.role === 'ADMIN' ? '/dashboard' : '/'}>
                Go to Your Authorized View
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const [rows, assignedFacilityRow] = await Promise.all([
    user.facilityId
      ? prisma.referral.findMany({
          where: {
            chosenFacilityId: user.facilityId,
            status: { not: 'draft' },
          },
          orderBy: { createdAt: 'desc' },
          include: {
            timeline: true,
            referrerFacility: true,
            chosenFacility: true,
            transferAttempts: true,
          },
        })
      : Promise.resolve([]),
    user.facilityId
      ? prisma.facility.findUnique({ where: { id: user.facilityId } })
      : Promise.resolve(null),
  ]);

  const referrals = rows.map((r) =>
    serializeReferral(r, { includeAccessToken: true, includeReceiverToken: true })
  );
  const assignedFacility = assignedFacilityRow ? serializeFacility(assignedFacilityRow) : null;

  return (
    <ReceiverInboxClient
      initialReferrals={referrals}
      assignedFacility={assignedFacility}
      facilityName={user.facilityName || assignedFacility?.name || 'Assigned Hospital'}
    />
  );
}
