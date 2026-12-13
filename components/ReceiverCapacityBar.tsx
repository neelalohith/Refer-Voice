'use client';

import React, { useState } from 'react';
import { Building2, CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { updateFacilityCapacity } from '@/lib/api';
import { CapacityStatus, FacilityDTO } from '@/lib/types';

export function ReceiverCapacityBar({
  initialFacility,
}: {
  initialFacility: FacilityDTO;
}) {
  const [facility, setFacility] = useState<FacilityDTO>(initialFacility);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const handleToggle = async (nextCap: CapacityStatus) => {
    setSaving(true);
    setNotice(null);
    try {
      const { facility: updated } = await updateFacilityCapacity(
        facility.id,
        nextCap,
        facility.beds
      );
      setFacility(updated);
      setNotice(`Shift status updated to ${updated.capacity.toUpperCase()}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to update capacity.');
    } finally {
      setSaving(false);
    }
  };

  const capVariant =
    facility.capacity === 'available'
      ? 'success'
      : facility.capacity === 'limited'
      ? 'warning'
      : 'critical';

  return (
    <Card className="border-slate-200 bg-slate-50/70 shadow-sm">
      <CardContent className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Building2 className="h-4 w-4 text-blue-600" />
            <span className="font-semibold text-slate-900">{facility.name}</span>
            <Badge variant={capVariant}>{facility.capacity.toUpperCase()}</Badge>
            <span className="text-xs text-slate-500">
              {facility.beds > 0 ? `${facility.beds} beds` : 'Beds unverified'}
            </span>
          </div>
          {notice ? (
            <p className="flex items-center gap-1 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{notice}</span>
            </p>
          ) : (
            <p className="text-xs text-slate-500">
              1-tap shift status update — immediately reflected in referral routing.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['available', 'limited', 'unavailable'] as const).map((status) => (
            <Button
              key={status}
              type="button"
              size="sm"
              disabled={saving}
              variant={
                facility.capacity === status
                  ? status === 'available'
                    ? 'success'
                    : status === 'limited'
                    ? 'warning'
                    : 'destructive'
                  : 'outline'
              }
              onClick={() => handleToggle(status)}
            >
              {status === 'available'
                ? 'Open / Available'
                : status === 'limited'
                ? 'Limited'
                : 'Full / Divert'}
            </Button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
