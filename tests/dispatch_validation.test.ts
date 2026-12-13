import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyFields } from '../lib/extract';
import { validateDispatchAssessment } from '../lib/dispatch-validation';

function completeReferral() {
  return {
    ...createEmptyFields(),
    patientName: 'Synthetic Patient',
    age: 28,
    chiefComplaint: 'Labour pain',
    vitals: { bpSys: 118, bpDia: 76, pulse: 82, spo2: 99, temp: 98.6 },
    treatmentGiven: ['None recorded'],
    serviceNeeded: ['obstetrician'],
    urgency: 'GREEN' as const,
  };
}

test('Dispatch rejects a referral without explicit clinician urgency confirmation', () => {
  const result = validateDispatchAssessment({
    fields: completeReferral(),
    clinicalReviewConfirmed: true,
    urgencyConfirmed: false,
  });
  assert.equal(result.ok, false);
  assert.match(result.error || '', /confirmation/i);
});

test('Dispatch rejects a complete referral until a clinician reviews the observations', () => {
  const result = validateDispatchAssessment({
    fields: completeReferral(),
    clinicalReviewConfirmed: false,
    urgencyConfirmed: true,
  });
  assert.equal(result.ok, false);
  assert.match(result.error || '', /review/i);
});

test('Dispatch rejects incomplete GREEN and incomplete emergency without a review reason', () => {
  const incomplete = { ...completeReferral(), vitals: { ...completeReferral().vitals, bpSys: null } };
  const green = validateDispatchAssessment({ fields: incomplete, clinicalReviewConfirmed: true, urgencyConfirmed: true });
  assert.equal(green.ok, false);
  assert.match(green.error || '', /GREEN/i);

  const red = validateDispatchAssessment({
    fields: { ...incomplete, urgency: 'RED' },
    clinicalReviewConfirmed: true,
    urgencyConfirmed: true,
  });
  assert.equal(red.ok, false);
  assert.match(red.error || '', /reason/i);
});

test('Dispatch allows clinician-reviewed incomplete emergency with a documented reason', () => {
  const result = validateDispatchAssessment({
    fields: { ...completeReferral(), vitals: { ...completeReferral().vitals, bpSys: null }, urgency: 'RED' },
    clinicalReviewConfirmed: true,
    urgencyConfirmed: true,
    incompleteOverrideReason: 'Emergency transfer proceeding while repeat BP is being obtained.',
  });
  assert.equal(result.ok, true);
  assert.ok(result.missingCritical.includes('vitals'));
  assert.match(result.overrideReason || '', /repeat BP/);
});

test('Dispatch preserves the complete, clinician-confirmed referral path', () => {
  const result = validateDispatchAssessment({
    fields: completeReferral(),
    clinicalReviewConfirmed: true,
    urgencyConfirmed: true,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.missingCritical, []);
});
