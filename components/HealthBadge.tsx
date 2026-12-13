'use client';

import React from 'react';
import { Cpu, Database, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export function HealthBadge({
  dbConnected,
  aiTriageLabel,
}: {
  dbConnected: boolean;
  aiTriageLabel?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={dbConnected ? 'success' : 'critical'}>
        <Database className="h-3.5 w-3.5" />
        <span>{dbConnected ? 'PostgreSQL Connected' : 'PostgreSQL Disconnected'}</span>
      </Badge>
      {aiTriageLabel ? (
        <Badge variant="success">
          <Sparkles className="h-3.5 w-3.5" />
          <span>AI Extraction &amp; Triage: {aiTriageLabel}</span>
        </Badge>
      ) : (
        <Badge variant="info">
          <Cpu className="h-3.5 w-3.5" />
          <span>Extraction: Local Fallback (Set GROQ_API_KEY for AI Triage)</span>
        </Badge>
      )}
    </div>
  );
}
