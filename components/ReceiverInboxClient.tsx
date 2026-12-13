'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { ReceiverCapacityBar } from '@/components/ReceiverCapacityBar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { fetchDashboardReferrals } from '@/lib/api';
import { FacilityDTO, ReferralDTO } from '@/lib/types';
import { cn } from '@/lib/utils';

const URGENCY_RANK: Record<string, number> = { RED: 0, AMBER: 1, GREEN: 2 };

function sortReferrals(list: ReferralDTO[]): ReferralDTO[] {
  return [...list].sort((a, b) => {
    const uA = URGENCY_RANK[a.fields.urgency || 'GREEN'] ?? 2;
    const uB = URGENCY_RANK[b.fields.urgency || 'GREEN'] ?? 2;
    if (uA !== uB) return uA - uB;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

export function ReceiverInboxClient({
  initialReferrals,
  assignedFacility,
  facilityName,
}: {
  initialReferrals: ReferralDTO[];
  assignedFacility: FacilityDTO | null;
  facilityName: string;
}) {
  const [referrals, setReferrals] = useState<ReferralDTO[]>(() => sortReferrals(initialReferrals));
  const [refreshing, setRefreshing] = useState(false);
  const [lastSynced, setLastSynced] = useState<string>('Just now');

  const refreshInbox = useCallback(async () => {
    setRefreshing(true);
    try {
      const data = await fetchDashboardReferrals();
      setReferrals(sortReferrals(data.referrals || []));
      setLastSynced(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch {
      // Keep current list on transient polling errors
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const id = window.setInterval(refreshInbox, 5000);
    return () => window.clearInterval(id);
  }, [refreshInbox]);

  const pendingCount = referrals.filter((r) => r.status === 'sent' || r.status === 'seen').length;
  const acceptedCount = referrals.filter((r) => r.status === 'accepted').length;
  const closedCount = referrals.filter((r) => r.status === 'outcome').length;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="success">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Hospital-Scoped View</span>
            </Badge>
            <Badge variant="outline">
              <Building2 className="h-3.5 w-3.5" />
              <span>{facilityName}</span>
            </Badge>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Incoming Casualty Referrals Inbox
          </h1>
          <p className="text-sm text-slate-600">
            Live auto-updating queue (5s) for <strong>{facilityName}</strong>. Only referrals
            routed to your hospital appear here.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">Synced {lastSynced}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={refreshInbox}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {/* Live Shift Status Bar */}
      {assignedFacility && <ReceiverCapacityBar initialFacility={assignedFacility} />}

      {/* Mini Hospital KPI Strip */}
      <div className="grid grid-cols-3 gap-3">
        <Card className="shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500">Awaiting Decision</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-amber-600">{pendingCount}</p>
          </CardContent>
        </Card>
        <Card className="shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500">Accepted</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-600">{acceptedCount}</p>
          </CardContent>
        </Card>
        <Card className="shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500">Outcomes Recorded</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-blue-700">{closedCount}</p>
          </CardContent>
        </Card>
      </div>

      {referrals.length === 0 ? (
        <Alert variant="info">
          <AlertTitle>No Incoming Referrals for {facilityName} Yet</AlertTitle>
          <AlertDescription>
            When a referring clinician dispatches a patient to <strong>{facilityName}</strong>, it
            will appear here automatically within 5 seconds.
          </AlertDescription>
        </Alert>
      ) : (
        <div className="space-y-3">
          {referrals.map((ref) => {
            const urgency = ref.fields.urgency || 'GREEN';
            const badgeVariant =
              urgency === 'RED' ? 'critical' : urgency === 'AMBER' ? 'warning' : 'success';
            const href =
              ref.activeAttempt?.receiverToken
                ? `/r/${ref.id}?attempt=${encodeURIComponent(ref.activeAttempt.id)}&token=${encodeURIComponent(ref.activeAttempt.receiverToken)}`
                : ref.accessToken
                ? `/r/${ref.id}?t=${encodeURIComponent(ref.accessToken)}`
                : `/r/${ref.id}`;

            return (
              <Card key={ref.id} className="shadow-sm">
                <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={badgeVariant}>{urgency}</Badge>
                      <Badge variant="outline">{ref.status.toUpperCase()}</Badge>
                      <span className="text-xs text-slate-500">
                        From {ref.referrerFacilityName}
                      </span>
                    </div>
                    <h2 className="text-lg font-bold text-slate-900">
                      {ref.fields.patientName || 'Unnamed Patient'}
                      {ref.fields.age ? ` • ${ref.fields.age} yrs` : ''}
                      {ref.fields.gestationWeeks ? ` • ${ref.fields.gestationWeeks} wks` : ''}
                    </h2>
                    <p className="text-sm text-slate-600">
                      {ref.fields.chiefComplaint || 'Acute clinical referral'}
                    </p>
                  </div>
                  <Button asChild>
                    <Link href={href}>
                      <span>Open Casualty Console</span>
                      <ExternalLink className="h-4 w-4" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
