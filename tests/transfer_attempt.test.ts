import test from 'node:test';
import assert from 'node:assert/strict';
import { matchFacilities } from '../lib/match';
import { isCurrentAttemptAuthorized } from '../lib/transfer-attempt';
import { FacilityDTO } from '../lib/types';

const now = new Date().toISOString();
const baseFacility = (id: string, capacityVerified: boolean): FacilityDTO => ({
  id,
  name: `Synthetic facility ${id}`,
  level: 'DH',
  role: 'receiver',
  lat: 12.97,
  lon: 77.59,
  services: ['emergency_csection'],
  capabilitiesVerified: true,
  schemes: ['cash'],
  capacity: 'available',
  beds: 0,
  phone: '',
  address: 'Synthetic address',
  capacityVerified,
  updatedAt: now,
});

test('reroute matching excludes declined, unavailable, and unverified capacity destinations', () => {
  const result = matchFacilities({
    facilities: [baseFacility('declined', true), baseFacility('unknown', false), baseFacility('verified', true), {
      ...baseFacility('unavailable', true), capacity: 'unavailable',
    }],
    serviceNeeded: ['emergency_csection'],
    fromLat: 12.9,
    fromLon: 77.5,
    excludedFacilityIds: ['declined'],
    requireVerifiedAvailableCapacity: true,
  });
  assert.deepEqual(result.matches.map((facility) => facility.id), ['verified']);
  assert.equal(result.fallback, null);
});

test('reroute matching reports no alternative when no destination has verified available capacity', () => {
  const result = matchFacilities({
    facilities: [baseFacility('capacity-unverified', false)],
    serviceNeeded: ['emergency_csection'],
    fromLat: 12.9,
    fromLon: 77.5,
    requireVerifiedAvailableCapacity: true,
  });
  assert.deepEqual(result.matches, []);
  assert.equal(result.fallback, null);
});

test('reroute matching excludes unverified capabilities even when directory tags list a service', () => {
  const result = matchFacilities({
    facilities: [{ ...baseFacility('unverified-capability', true), capabilitiesVerified: false }],
    serviceNeeded: ['emergency_csection'],
    fromLat: 12.9,
    fromLon: 77.5,
    requireVerifiedAvailableCapacity: true,
    requireVerifiedCapabilities: true,
  });
  assert.deepEqual(result.matches, []);
  assert.equal(result.fallback, null);
});

test('matching does not guess a PHC or first facility when location is unavailable', () => {
  const result = matchFacilities({
    facilities: [baseFacility('synthetic-receiver', true)],
    serviceNeeded: ['emergency_csection'],
  });
  assert.deepEqual(result.matches, []);
  assert.equal(result.fallback, null);
});

test('only the active transfer-attempt token authorizes receiver mutations', () => {
  const attempts = [
    { id: 'attempt-1', sequence: 1, receiverToken: 'old-secret' },
    { id: 'attempt-2', sequence: 2, receiverToken: 'current-secret' },
  ];
  assert.equal(isCurrentAttemptAuthorized(attempts, 'attempt-1', 'old-secret'), false);
  assert.equal(isCurrentAttemptAuthorized(attempts, 'attempt-2', 'old-secret'), false);
  assert.equal(isCurrentAttemptAuthorized(attempts, 'attempt-2', 'current-secret'), true);
  assert.equal(isCurrentAttemptAuthorized([], undefined, undefined), false);
});
