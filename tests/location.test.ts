import assert from 'node:assert/strict';
import test from 'node:test';
import { isUsableCachedGps, parseCachedGpsLocation } from '../lib/location';

test('GPS cache accepts recent, accurate coordinates only', () => {
  const now = 1_800_000_000_000;
  const location = { lat: 12.9, lon: 77.6, accuracy: 80, capturedAt: now - 60_000 };
  assert.equal(isUsableCachedGps(location, now), true);
  assert.equal(isUsableCachedGps({ ...location, capturedAt: now - 16 * 60_000 }, now), false);
  assert.equal(isUsableCachedGps({ ...location, accuracy: 1_001 }, now), false);
  assert.equal(isUsableCachedGps({ ...location, lat: 91 }, now), false);
});

test('GPS cache parser rejects malformed values', () => {
  assert.equal(parseCachedGpsLocation(null), null);
  assert.equal(parseCachedGpsLocation('{bad json'), null);
  assert.equal(parseCachedGpsLocation(JSON.stringify({ lat: 12, lon: 77 })), null);
});
