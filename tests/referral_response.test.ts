import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_ACKNOWLEDGEMENT_TIMEOUT_MS,
  elapsedSince,
  formatElapsed,
  getAcknowledgementTimeoutMs,
  isAwaitingReceiverAction,
} from '../lib/referral-response';

test('response timeout is configurable and safely defaults on invalid values', () => {
  assert.equal(getAcknowledgementTimeoutMs('45000'), 45_000);
  assert.equal(getAcknowledgementTimeoutMs('500'), DEFAULT_ACKNOWLEDGEMENT_TIMEOUT_MS);
  assert.equal(getAcknowledgementTimeoutMs('not-a-number'), DEFAULT_ACKNOWLEDGEMENT_TIMEOUT_MS);
});

test('response timer derives elapsed time from persisted timestamps', () => {
  assert.equal(elapsedSince('2026-01-01T00:00:00.000Z', Date.parse('2026-01-01T00:01:02.000Z')), 62_000);
  assert.equal(formatElapsed(62_999), '01:02');
  assert.equal(formatElapsed(3_661_000), '01:01:01');
});

test('acknowledgement and disposition remain available only while referral is awaiting response', () => {
  assert.equal(isAwaitingReceiverAction('sent'), true);
  assert.equal(isAwaitingReceiverAction('seen'), true);
  assert.equal(isAwaitingReceiverAction('acknowledged'), true);
  assert.equal(isAwaitingReceiverAction('declined'), false);
  assert.equal(isAwaitingReceiverAction('accepted'), false);
});
