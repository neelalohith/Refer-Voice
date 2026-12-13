import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { CRITICAL_FIELD_LABELS } from '@/lib/clinical-assessment';
import { ReferralDTO } from '@/lib/types';

export function ClinicalAssessmentNotice({ referral }: { referral: ReferralDTO }) {
  const urgency = referral.fields?.urgency;
  const override = referral.timeline.find((item) =>
    item.note?.startsWith('Incomplete clinical assessment reviewed for emergency dispatch:')
  );

  if (referral.missingCritical.length > 0) {
    return (
      <Alert variant="warning">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>
          Clinical information incomplete{urgency ? ` • Clinician selected ${urgency}` : ''}
        </AlertTitle>
        <AlertDescription className="space-y-1">
          <p>
            Requires review: {referral.missingCritical
              .map((field) => CRITICAL_FIELD_LABELS[field] || field)
              .join(', ')}.
          </p>
          {referral.clinicalReviewConfirmed && referral.urgencyConfirmed && (
            <p>Clinician reviewed the available information and selected {urgency || 'an urgency level'}.</p>
          )}
          {override?.note && <p>Emergency review reason: {override.note.replace(/^Incomplete clinical assessment reviewed for emergency dispatch:\s*/, '')}</p>}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={referral.urgencyConfirmed && referral.clinicalReviewConfirmed ? 'success' : 'warning'}>
        {referral.urgencyConfirmed && referral.clinicalReviewConfirmed ? (
          <ShieldCheck className="h-3.5 w-3.5" />
        ) : (
          <AlertTriangle className="h-3.5 w-3.5" />
        )}
        {referral.urgencyConfirmed && referral.clinicalReviewConfirmed
          ? `Clinician reviewed and confirmed ${urgency || 'urgency'}`
          : 'Clinician review not recorded'}
      </Badge>
    </div>
  );
}
