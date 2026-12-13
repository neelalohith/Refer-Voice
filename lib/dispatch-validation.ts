import { getMissingCritical } from './clinical-assessment';
import { ReferralFields, UrgencyLevel } from './types';

export interface DispatchAssessmentInput {
  fields: ReferralFields;
  transcript?: string;
  clinicalReviewConfirmed: boolean;
  urgencyConfirmed: boolean;
  incompleteOverrideReason?: string | null;
}

export interface DispatchAssessmentResult {
  ok: boolean;
  missingCritical: string[];
  overrideReason: string | null;
  error?: string;
}

export function validateDispatchAssessment({
  fields,
  transcript,
  clinicalReviewConfirmed,
  urgencyConfirmed,
  incompleteOverrideReason,
}: DispatchAssessmentInput): DispatchAssessmentResult {
  const missingCritical = getMissingCritical(fields, transcript);
  const overrideReason = incompleteOverrideReason?.trim() || null;

  if (!clinicalReviewConfirmed) {
    return { ok: false, missingCritical, overrideReason, error: 'Clinician review of the available clinical observations is required before dispatch.' };
  }

  if (!urgencyConfirmed) {
    return { ok: false, missingCritical, overrideReason, error: 'Clinician confirmation of urgency is required.' };
  }

  const urgency = fields.urgency as UrgencyLevel | null;
  if (!urgency || !['RED', 'AMBER', 'GREEN'].includes(urgency)) {
    return { ok: false, missingCritical, overrideReason, error: 'Select and confirm an urgency level before dispatch.' };
  }

  if (missingCritical.length > 0) {
    if (urgency === 'GREEN') {
      return {
        ok: false,
        missingCritical,
        overrideReason,
        error: 'GREEN cannot be dispatched while critical clinical information is incomplete.',
      };
    }
    if (!overrideReason) {
      return {
        ok: false,
        missingCritical,
        overrideReason,
        error: 'A clinician review reason is required to dispatch this incomplete emergency referral.',
      };
    }
  }

  return { ok: true, missingCritical, overrideReason };
}
