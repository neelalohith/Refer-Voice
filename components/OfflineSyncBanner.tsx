'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CloudOff, ExternalLink, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  saveReferralDraft,
  sendReferral,
  uploadReferralAudioBase64,
} from '@/lib/api';
import {
  loadOfflineQueue,
  OfflinePendingReferral,
  removeOfflineReferral,
} from '@/lib/offline';

export function OfflineSyncBanner() {
  const [queue, setQueue] = useState<OfflinePendingReferral[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncedIds, setSyncedIds] = useState<string[]>([]);

  const refreshQueue = useCallback(() => {
    setQueue(loadOfflineQueue());
  }, []);

  const syncPending = useCallback(async () => {
    const items = loadOfflineQueue();
    if (items.length === 0 || syncing) return;
    setSyncing(true);
    const newlySent: string[] = [];
    for (const item of items) {
      try {
        const { referral } = await saveReferralDraft({
          referrerFacilityId: item.referrerFacilityId,
          originLat: item.originLat,
          originLon: item.originLon,
          originLabel: item.originLabel,
          language: item.language,
          transcript: item.transcript,
          fields: item.fields,
          chosenFacilityId: item.chosenFacilityId,
          noteSeconds: item.noteSeconds,
        });
        if (item.audioBase64 && item.audioMimeType) {
          try {
            await uploadReferralAudioBase64(referral.id, item.audioBase64, item.audioMimeType);
          } catch {
            // Audio upload failure does not block referral send
          }
        }
        await sendReferral(referral.id, {
          chosenFacilityId: item.chosenFacilityId,
          fields: item.fields,
          noteSeconds: item.noteSeconds,
          transcript: item.transcript,
          urgencyConfirmed: item.urgencyConfirmed === true,
          clinicalReviewConfirmed: item.clinicalReviewConfirmed === true,
          incompleteOverrideReason: item.incompleteOverrideReason,
        });
        removeOfflineReferral(item.localId);
        newlySent.push(referral.id);
      } catch {
        break;
      }
    }
    setSyncing(false);
    setQueue(loadOfflineQueue());
    if (newlySent.length > 0) {
      setSyncedIds((prev) => [...newlySent, ...prev]);
    }
  }, [syncing]);

  useEffect(() => {
    refreshQueue();
    const onQueueChange = () => refreshQueue();
    const onOnline = () => {
      syncPending();
    };
    window.addEventListener('refervoice-queue-updated', onQueueChange);
    window.addEventListener('online', onOnline);

    const interval = window.setInterval(() => {
      if (loadOfflineQueue().length > 0 && navigator.onLine !== false) {
        syncPending();
      }
    }, 8000);

    return () => {
      window.removeEventListener('refervoice-queue-updated', onQueueChange);
      window.removeEventListener('online', onOnline);
      window.clearInterval(interval);
    };
  }, [refreshQueue, syncPending]);

  if (queue.length === 0 && syncedIds.length === 0) return null;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-3 px-4 pt-4 sm:px-6 lg:px-8">
      {queue.length > 0 && (
        <Alert variant="warning">
          <CloudOff className="h-4 w-4" />
          <AlertTitle>Offline Queue Active ({queue.length} pending)</AlertTitle>
          <AlertDescription className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <span>
              Saved locally on this device and scheduled for automatic transmission when connectivity returns.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={syncPending}
              disabled={syncing}
            >
              <RefreshCw className={syncing ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
              <span>{syncing ? 'Syncing...' : 'Retry Sync Now'}</span>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {syncedIds.length > 0 && (
        <Alert variant="success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Queued Referral Transmitted</AlertTitle>
          <AlertDescription className="mt-2 flex flex-wrap items-center gap-2">
            <span>Synced automatically to PostgreSQL:</span>
            {syncedIds.map((id) => (
              <Button key={id} asChild variant="outline" size="sm">
                <Link href={`/status/${id}`}>
                  <span>Open Status ({id})</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </Button>
            ))}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
