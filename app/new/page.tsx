import Link from 'next/link';
import { redirect } from 'next/navigation';
import React, { Suspense } from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { CaptureFlow } from '@/components/CaptureFlow';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getServerSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { serializeFacility } from '@/lib/serializers';
import { FacilityDTO } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function NewReferralPage() {
  const user = await getServerSession();
  if (!user) {
    redirect('/login?next=/new');
  }
  if (user.role === 'RECEIVER') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <Card className="border-amber-200 shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-amber-600" />
              <span>Referring Clinician Role Required</span>
            </CardTitle>
            <CardDescription>
              You are signed in as a Receiving Hospital Officer ({user.name}). Use your Hospital
              Inbox to manage incoming referrals.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/receiver">Go to Hospital Inbox</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  let facilities: FacilityDTO[] = [];
  let dbError: string | null = null;

  try {
    const rows = await prisma.facility.findMany({
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
    const nowMs = Date.now();
    facilities = rows.map((f) => serializeFacility(f, nowMs));
  } catch (err) {
    dbError = err instanceof Error ? err.message : 'Unable to query PostgreSQL';
  }

  if (dbError) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>PostgreSQL Connection Required</AlertTitle>
          <AlertDescription>{dbError}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
          <Card>
            <CardContent className="pt-6 space-y-4">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-36 w-full" />
            </CardContent>
          </Card>
        </div>
      }
    >
      <CaptureFlow facilities={facilities} />
    </Suspense>
  );
}
