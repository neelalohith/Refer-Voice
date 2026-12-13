'use client';

import React from 'react';
import { Cpu, Database } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export function HealthBadge({ dbConnected }: { dbConnected: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={dbConnected ? 'success' : 'critical'}>
        <Database className="h-3.5 w-3.5" />
        <span>{dbConnected ? 'PostgreSQL Connected' : 'PostgreSQL Disconnected'}</span>
      </Badge>
      <Badge variant="info">
        <Cpu className="h-3.5 w-3.5" />
        <span>Extraction: Deterministic Rules</span>
      </Badge>
    </div>
  );
}
