import React, { Suspense } from 'react';
import { AlertTriangle } from 'lucide-react';
import { CaptureFlow } from '@/components/CaptureFlow';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { prisma } from '@/lib/prisma';
import { serializeFacility } from '@/lib/serializers';
import { FacilityDTO } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function NewReferralPage() {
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
