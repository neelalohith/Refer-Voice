import assert from 'node:assert/strict';
import test from 'node:test';
import {
  enrichOsmFacilitiesWithGovRecords,
  parseGovHospitalRecords,
} from '../lib/gov-directory';
import { haversineKm, matchFacilities } from '../lib/match';
import { OverpassElement, ParsedOsmFacility, parseOverpassElements } from '../lib/osm-sync';
import { computeDashboardStats } from '../lib/serializers';
import { FacilityDTO, ReferralDTO } from '../lib/types';
import { suggestUrgency } from '../lib/urgency';

test('Urgency: RED for BP systolic >= 160 or diastolic >= 110', () => {
  const r1 = suggestUrgency({
    vitals: { bpSys: 162, bpDia: 95, pulse: null, spo2: null, temp: null },
  }, '', undefined, true);
  assert.equal(r1.level, 'RED');
  assert.match(r1.reason, /162\/95/);

  const r2 = suggestUrgency({
    vitals: { bpSys: 148, bpDia: 112, pulse: null, spo2: null, temp: null },
  });
  assert.equal(r2.level, 'RED');
  assert.match(r2.reason, /148\/112/);
});

test('Urgency: RED for SpO2 < 90, seizure/fit, or heavy bleeding', () => {
  assert.equal(
    suggestUrgency({ vitals: { bpSys: 120, bpDia: 80, pulse: null, spo2: 88, temp: null } }).level,
    'RED'
  );
  assert.equal(suggestUrgency({ chiefComplaint: 'Seizures / eclampsia' }).level, 'RED');
  assert.equal(suggestUrgency({ chiefComplaint: 'Heavy bleeding / PPH' }).level, 'RED');
});

test('Urgency: AMBER for BP 140-159 / 90-109, complicated labour, or fever + tachycardia', () => {
  assert.equal(
    suggestUrgency({ vitals: { bpSys: 142, bpDia: 88, pulse: null, spo2: null, temp: null } }).level,
    'AMBER'
  );
  assert.equal(
    suggestUrgency({ vitals: { bpSys: 130, bpDia: 92, pulse: null, spo2: null, temp: null } }).level,
    'AMBER'
  );
  assert.equal(
    suggestUrgency({ chiefComplaint: 'Obstructed labour with PROM' }).level,
    'AMBER'
  );
  assert.equal(
    suggestUrgency({ vitals: { bpSys: null, bpDia: null, temp: 101.4, pulse: 112, spo2: null } })
      .level,
    'AMBER'
  );
});

test('Urgency: GREEN when vitals normal and no complications', () => {
  const normalObservations = {
    patientName: 'Synthetic Patient',
    age: 25,
    chiefComplaint: 'Labour pain',
    vitals: { bpSys: 118, bpDia: 76, pulse: 82, spo2: 99, temp: 98.6 },
    treatmentGiven: ['None recorded'],
    serviceNeeded: ['obstetrician'],
  };
  assert.equal(suggestUrgency(normalObservations).level, 'INCOMPLETE');
  const res = suggestUrgency(normalObservations, '', undefined, true);
  assert.equal(res.level, 'GREEN');
  assert.ok(res.reason.length > 10);
});

test('Urgency: empty or missing critical observations are INCOMPLETE, never GREEN', () => {
  assert.equal(suggestUrgency().level, 'INCOMPLETE');
  const missingBp = suggestUrgency({
    patientName: 'Synthetic Patient',
    age: 25,
    chiefComplaint: 'Routine referral',
    vitals: { bpSys: null, bpDia: null, pulse: 82, spo2: 99, temp: 98.6 },
    treatmentGiven: ['None recorded'],
    serviceNeeded: ['obstetrician'],
  });
  assert.equal(missingBp.level, 'INCOMPLETE');
  assert.ok(missingBp.missingCritical.includes('vitals'));
});

test('Urgency: malformed, invalid, or contradictory vital values require review', () => {
  const base = {
    patientName: 'Synthetic Patient',
    age: 25,
    chiefComplaint: 'Routine referral',
    treatmentGiven: ['None recorded'],
    serviceNeeded: ['obstetrician'],
  };
  assert.equal(suggestUrgency({
    ...base,
    vitals: { bpSys: 118, bpDia: 76, pulse: 82, spo2: 140, temp: 98.6 },
  }).level, 'INCOMPLETE');
  const contradictory = suggestUrgency({
    ...base,
    vitals: { bpSys: 80, bpDia: 120, pulse: null, spo2: null, temp: null },
  });
  assert.equal(contradictory.level, 'RED');
  assert.ok(contradictory.missingCritical.includes('vitals'));
  assert.equal(suggestUrgency({
    ...base,
    vitals: { bpSys: 'unknown' as unknown as number, bpDia: 76, pulse: null, spo2: null, temp: null },
  }).level, 'INCOMPLETE');
  const repeatedReadings = suggestUrgency({
    ...base,
    vitals: { bpSys: 120, bpDia: 80, pulse: 82, spo2: 99, temp: 98.6 },
  }, 'BP 120/80 initially; BP 130/82 on repeat', undefined, true);
  assert.equal(repeatedReadings.level, 'INCOMPLETE');
  assert.ok(repeatedReadings.missingCritical.includes('vitals'));
});

test('Urgency: known RED and AMBER triggers retain priority with incomplete fields', () => {
  assert.equal(suggestUrgency({
    chiefComplaint: 'Seizures',
    vitals: { bpSys: null, bpDia: null, pulse: null, spo2: null, temp: null },
  }).level, 'RED');
  const amber = suggestUrgency({
    chiefComplaint: 'Prolonged labour',
    vitals: { bpSys: null, bpDia: null, pulse: null, spo2: null, temp: null },
  });
  assert.equal(amber.level, 'AMBER');
  assert.ok(amber.missingCritical.includes('vitals'));
});

test('Urgency: completing missing observations recalculates to GREEN when all fields are normal', () => {
  const incomplete = {
    patientName: 'Synthetic Patient',
    age: 25,
    chiefComplaint: 'Routine referral',
    vitals: { bpSys: null, bpDia: null, pulse: 82, spo2: 99, temp: 98.6 },
    treatmentGiven: ['None recorded'],
    serviceNeeded: ['obstetrician'],
  };
  assert.equal(suggestUrgency(incomplete).level, 'INCOMPLETE');
  assert.equal(suggestUrgency({
    ...incomplete,
    vitals: { ...incomplete.vitals, bpSys: 118, bpDia: 76 },
  }).level, 'INCOMPLETE');
  assert.equal(suggestUrgency({
    ...incomplete,
    vitals: { ...incomplete.vitals, bpSys: 118, bpDia: 76 },
  }, '', undefined, true).level, 'GREEN');
});

test('OpenStreetMap parser maps real Overpass tags, filters non-EmOC clinics, and never invents phone or beds', () => {
  const sampleOverpass: OverpassElement[] = [
    {
      type: 'way',
      id: 23948102,
      center: { lat: 12.9635, lon: 77.5748 },
      tags: {
        amenity: 'hospital',
        name: 'Vani Vilas Women and Children Hospital',
        'operator:type': 'government',
        emergency: 'yes',
        'healthcare:speciality': 'gynaecology;paediatrics',
        'addr:street': 'KR Road',
        'addr:city': 'Bengaluru',
      },
    },
    {
      type: 'node',
      id: 88912031,
      lat: 12.9982,
      lon: 77.5712,
      tags: {
        amenity: 'clinic',
        name: 'Urban Primary Health Centre Malleswaram',
        'operator:type': 'government',
      },
    },
    {
      type: 'node',
      id: 99911122,
      lat: 12.98,
      lon: 77.58,
      tags: {
        amenity: 'hospital',
        name: 'Smile Care Dental Hospital',
      },
    },
    {
      type: 'node',
      id: 99911123,
      lat: 12.981,
      lon: 77.581,
      tags: {
        amenity: 'hospital',
        name: 'Netralaya Eye Hospital',
      },
    },
  ];

  const parsed = parseOverpassElements(sampleOverpass);
  assert.equal(parsed.length, 2);

  const vani = parsed.find((p) => p.id === 'osm-way-23948102')!;
  assert.ok(vani);
  assert.equal(vani.osmId, 'way/23948102');
  assert.equal(vani.role, 'receiver');
  assert.equal(vani.phone, ''); // Never invented when omitted in OSM
  assert.equal(vani.beds, 0); // Never invented when omitted in OSM
  assert.ok(vani.services.includes('emergency_csection'));
  assert.ok(vani.services.includes('obstetrician'));
  assert.ok(vani.services.includes('nicu'));
  assert.ok(vani.schemes.includes('PMJAY'));

  const uphc = parsed.find((p) => p.id === 'osm-node-88912031')!;
  assert.ok(uphc);
  assert.equal(uphc.level, 'PHC');
  assert.equal(uphc.role, 'referrer');
});

test('Matching: supports Live Browser GPS origin (fromLat, fromLon) and ranks by distance then capacity', () => {
  const now = new Date().toISOString();
  const syncedFacilities: FacilityDTO[] = [
    {
      id: 'osm-way-101',
      name: 'KC General Hospital',
      level: 'DH',
      role: 'receiver',
      lat: 12.996,
      lon: 77.5694,
      services: ['emergency_csection', 'blood_bank', 'obstetrician'],
      schemes: ['PMJAY', 'state scheme', 'cash'],
      capacity: 'available',
      beds: 0, // Unverified beds in OSM
      phone: '',
      address: 'Malleswaram',
      source: 'osm',
      capabilitiesVerified: true,
      updatedAt: now,
    },
    {
      id: 'osm-way-102',
      name: 'Jayanagar General Hospital',
      level: 'DH',
      role: 'receiver',
      lat: 12.9255,
      lon: 77.5928,
      services: ['emergency_csection', 'blood_bank', 'obstetrician'],
      schemes: ['PMJAY', 'state scheme', 'cash'],
      capacity: 'available',
      beds: 20,
      phone: '+918026631920',
      address: 'Jayanagar',
      source: 'osm',
      capabilitiesVerified: true,
      updatedAt: now,
    },
  ];

  // Live GPS near Yelahanka / Hebbal (north of Malleswaram)
  const res = matchFacilities({
    facilities: syncedFacilities,
    serviceNeeded: ['emergency_csection', 'blood_bank'],
    scheme: 'state scheme',
    fromFacilityId: null,
    fromLat: 13.0358,
    fromLon: 77.597,
  });

  assert.equal(res.matches.length, 2);
  assert.equal(res.fallback, null);
  assert.equal(res.matches[0].id, 'osm-way-101');
  assert.match(res.matches[0].reason, /beds unverified/i);
  assert.ok(res.matches[0].distanceKm < res.matches[1].distanceKm);
});

test('Matching: capacity tie-breaker puts available before limited at equal distance', () => {
  const now = new Date().toISOString();
  const customFacilities: FacilityDTO[] = [
    {
      id: 'osm-node-origin',
      name: 'UPHC Origin',
      level: 'PHC',
      role: 'referrer',
      lat: 12.97,
      lon: 77.57,
      services: [],
      schemes: ['cash'],
      capacity: 'available',
      beds: 0,
      phone: '',
      address: 'Origin',
      updatedAt: now,
    },
    {
      id: 'osm-way-limited',
      name: 'Hospital Limited',
      level: 'CHC',
      role: 'receiver',
      lat: 12.99,
      lon: 77.59,
      services: ['emergency_csection'],
      schemes: ['PMJAY'],
      capacity: 'limited',
      beds: 2,
      phone: '',
      address: 'Addr 1',
      capabilitiesVerified: true,
      updatedAt: now,
    },
    {
      id: 'osm-way-available',
      name: 'Hospital Available',
      level: 'DH',
      role: 'receiver',
      lat: 12.99,
      lon: 77.59,
      services: ['emergency_csection'],
      schemes: ['PMJAY'],
      capacity: 'available',
      beds: 15,
      phone: '',
      address: 'Addr 2',
      capabilitiesVerified: true,
      updatedAt: now,
    },
  ];

  const res = matchFacilities({
    facilities: customFacilities,
    serviceNeeded: ['emergency_csection'],
    scheme: 'PMJAY',
    fromFacilityId: 'osm-node-origin',
  });

  assert.equal(res.matches.length, 2);
  assert.equal(res.matches[0].id, 'osm-way-available');
  assert.equal(res.matches[1].id, 'osm-way-limited');
});

test('Matching: unverified directory capacity is labeled unknown and never treated as confirmed', () => {
  const now = new Date().toISOString();
  const facility: FacilityDTO = {
    id: 'synthetic-unverified-capacity', name: 'Synthetic Facility', level: 'DH', role: 'receiver',
    lat: 12.98, lon: 77.59, services: ['obstetrician'], schemes: ['cash'], capacity: 'available',
    capacityVerified: false, beds: 0, phone: '', address: 'Synthetic', updatedAt: now,
  };
  const normal = matchFacilities({ facilities: [facility], serviceNeeded: ['obstetrician'], fromLat: 12.97, fromLon: 77.59 });
  assert.equal(normal.matches[0]?.capacityVerified, false);
  assert.match(normal.matches[0]?.reason || '', /Capacity: UNKNOWN \(not verified/i);
  const strict = matchFacilities({
    facilities: [facility], serviceNeeded: ['obstetrician'], fromLat: 12.97, fromLon: 77.59,
    requireVerifiedAvailableCapacity: true,
  });
  assert.deepEqual(strict.matches, []);
  assert.equal(strict.fallback, null);
});

test('Matching: supplied PostGIS distances control geographic ranking without changing clinical tiers', () => {
  const now = new Date().toISOString();
  const facilities: FacilityDTO[] = [
    { id: 'spatial-far', name: 'Synthetic Far', level: 'DH', role: 'receiver', lat: 12.98, lon: 77.60, services: ['obstetrician'], schemes: ['cash'], capacity: 'available', capacityVerified: true, beds: 2, phone: '', address: 'A', updatedAt: now },
    { id: 'spatial-near', name: 'Synthetic Near', level: 'DH', role: 'receiver', lat: 12.99, lon: 77.60, services: ['obstetrician'], schemes: ['cash'], capacity: 'available', capacityVerified: true, beds: 2, phone: '', address: 'B', updatedAt: now },
  ];
  const result = matchFacilities({
    facilities, serviceNeeded: ['obstetrician'], fromLat: 12.97, fromLon: 77.59,
    distanceByFacilityId: new Map([['spatial-far', 1], ['spatial-near', 10]]),
  });
  assert.equal(result.matches[0].id, 'spatial-far');
  assert.equal(result.matches[0].distanceKm, 1);
});

test('Matching: fallback provides OpenStreetMap directions and null telHref when OSM phone is missing', () => {
  const now = new Date().toISOString();
  const facilities: FacilityDTO[] = [
    {
      id: 'osm-way-dh',
      name: 'District Hospital Unverified Phone',
      level: 'DH',
      role: 'receiver',
      lat: 12.996,
      lon: 77.5694,
      services: [],
      schemes: ['PMJAY'],
      capacity: 'unavailable',
      beds: 0,
      phone: '',
      address: 'Malleswaram',
      updatedAt: now,
    },
  ];

  const res = matchFacilities({
    facilities,
    serviceNeeded: ['emergency_csection', 'ventilator'],
    scheme: 'PMJAY',
    fromLat: 13.01,
    fromLon: 77.58,
  });

  assert.deepEqual(res.matches, []);
  assert.ok(res.fallback);
  assert.equal(res.fallback.telHref, null);
  assert.match(res.fallback.mapsHref, /^https:\/\/www\.openstreetmap\.org\/directions/);
});

test('Matching: tiered matching ranks exact > partial > nearby open hospitals without inventing capabilities', () => {
  const now = new Date().toISOString();
  const facilities: FacilityDTO[] = [
    {
      id: 'osm-way-nearby-untagged',
      name: 'Nearest Untapped Hospital',
      level: 'DH',
      role: 'receiver',
      lat: 12.972,
      lon: 77.595,
      services: [],
      schemes: ['PMJAY', 'state scheme', 'cash'],
      capacity: 'available',
      beds: 0,
      phone: '',
      address: 'Near Origin',
      capabilitiesVerified: false,
      updatedAt: now,
    },
    {
      id: 'osm-way-partial',
      name: 'Maternity Home Partial',
      level: 'CHC',
      role: 'receiver',
      lat: 12.98,
      lon: 77.6,
      services: ['obstetrician'],
      schemes: ['PMJAY', 'state scheme', 'cash'],
      capacity: 'available',
      beds: 0,
      phone: '',
      address: 'Mid Distance',
      capabilitiesVerified: true,
      updatedAt: now,
    },
    {
      id: 'osm-way-exact',
      name: 'Tertiary Medical College',
      level: 'MC',
      role: 'receiver',
      lat: 12.995,
      lon: 77.61,
      services: ['obstetrician', 'blood_bank', 'nicu'],
      schemes: ['PMJAY', 'state scheme', 'cash'],
      capacity: 'available',
      beds: 40,
      phone: '+918012345678',
      address: 'Farther Distance',
      capabilitiesVerified: true,
      updatedAt: now,
    },
  ];

  const res = matchFacilities({
    facilities,
    serviceNeeded: ['obstetrician', 'blood_bank', 'nicu'],
    scheme: 'PMJAY',
    fromLat: 12.9716,
    fromLon: 77.5946,
  });

  assert.equal(res.matches.length, 3);
  assert.equal(res.fallback, null);

  assert.equal(res.matches[0].id, 'osm-way-exact');
  assert.equal(res.matches[0].matchTier, 'exact');
  assert.deepEqual(res.matches[0].unverifiedServices, []);

  assert.equal(res.matches[1].id, 'osm-way-partial');
  assert.equal(res.matches[1].matchTier, 'partial');
  assert.deepEqual(res.matches[1].matchedServices, ['obstetrician']);
  assert.deepEqual(res.matches[1].unverifiedServices, ['blood_bank', 'nicu']);
  assert.match(res.matches[1].reason, /confirm by phone/i);

  assert.equal(res.matches[2].id, 'osm-way-nearby-untagged');
  assert.equal(res.matches[2].matchTier, 'nearby');
  assert.deepEqual(res.matches[2].services, []);
  assert.deepEqual(res.matches[2].unverifiedServices, ['obstetrician', 'blood_bank', 'nicu']);
});

test('Haversine distance computes inter-hospital km accurately', () => {
  const d = haversineKm(13.1, 77.596, 12.996024, 77.569371);
  assert.ok(d > 10 && d < 14);
});

test('Dashboard stats computes zero-dummy-data baseline and dynamic KPI metrics', () => {
  const emptyStats = computeDashboardStats([]);
  assert.equal(emptyStats.total, 0);
  assert.equal(emptyStats.avgMinutesToAccept, null);
  assert.equal(emptyStats.outcomeFeedbackPercent, 0);

  const t0 = new Date('2026-11-29T10:00:00Z').toISOString();
  const t1 = new Date('2026-11-29T10:05:00Z').toISOString();
  const sample: ReferralDTO = {
    id: 'ref-unit-1',
    createdAt: t0,
    referrerFacilityId: null,
    originLat: 13.01,
    originLon: 77.58,
    originLabel: 'Live GPS (13.0100, 77.5800)',
    language: 'en',
    transcript: 'Obstetric transfer note',
    fields: {
      patientName: 'Clinical Test Case',
      age: 28,
      sex: 'F',
      gestationWeeks: 36,
      chiefComplaint: 'Labour pain',
      onsetTime: null,
      vitals: { bpSys: 140, bpDia: 90, pulse: 96, spo2: 98, temp: null },
      treatmentGiven: ['IV fluids'],
      reason: null,
      serviceNeeded: ['emergency_csection'],
      urgency: 'AMBER',
      scheme: 'PMJAY',
      callback: null,
      transport: null,
    },
    missingCritical: [],
    chosenFacilityId: 'osm-way-101',
    status: 'outcome',
    timeline: [
      { event: 'Sent', status: 'sent', at: t0 },
      { event: 'Accepted', status: 'accepted', at: t1 },
    ],
    noteSeconds: 22,
    outcomeText: 'Outcome recorded.',
    hasAudio: false,
  };

  const stats = computeDashboardStats([sample]);
  assert.equal(stats.total, 1);
  assert.equal(stats.avgMinutesToAccept, 5);
  assert.equal(stats.outcomeFeedbackPercent, 100);
  assert.equal(stats.avgNoteSeconds, 22);
});

function osmFacility(overrides: Partial<ParsedOsmFacility>): ParsedOsmFacility {
  return {
    id: 'osm-node-1',
    osmId: 'node/1',
    name: 'Example Maternity Home',
    level: 'Private',
    role: 'receiver',
    lat: 12.97,
    lon: 77.59,
    services: [],
    schemes: ['cash'],
    beds: 0,
    phone: '',
    address: 'OpenStreetMap Coordinates: 12.97000, 77.59000',
    operator: null,
    capabilitiesVerified: false,
    ...overrides,
  };
}

test('data.gov.in parser maps directory fields and drops placeholder values', () => {
  const parsed = parseGovHospitalRecords([
    {
      hospital_name: 'Example Maternity Home',
      telephone: '080-23456789',
      total_num_beds: '30',
      specialties: 'Obstetrics and Gynaecology, Blood Bank',
      hospital_category: 'Public',
      latitude: '12.9705',
      longitude: '77.5905',
    },
    { hospital_name: 'No Data Clinic', telephone: 'NA', total_num_beds: '0' },
    { telephone: '123' },
  ]);

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].phone, '080-23456789');
  assert.equal(parsed[0].beds, 30);
  assert.deepEqual(parsed[0].services.sort(), ['blood_bank', 'obstetrician']);
  assert.equal(parsed[1].phone, '');
  assert.equal(parsed[1].beds, 0);
});

test('data.gov.in enrichment fills only missing phone, beds, and capabilities for confident matches', () => {
  const gov = parseGovHospitalRecords([
    {
      hospital_name: 'Example Maternity Home',
      telephone: '080-23456789',
      total_num_beds: '30',
      specialties: 'Obstetrics',
      latitude: '12.9705',
      longitude: '77.5905',
    },
  ]);

  const { facilities, enrichedCount } = enrichOsmFacilitiesWithGovRecords(
    [
      osmFacility({}),
      osmFacility({ id: 'osm-node-2', name: 'Unrelated Eye Centre', lat: 12.9705, lon: 77.5905 }),
      osmFacility({ id: 'osm-node-3', phone: '+91-80-1111-2222', beds: 10 }),
    ],
    gov
  );

  assert.equal(enrichedCount, 2);
  assert.equal(facilities[0].phone, '080-23456789');
  assert.equal(facilities[0].beds, 30);
  assert.ok(facilities[0].services.includes('obstetrician'));
  assert.equal(facilities[0].capabilitiesVerified, true);

  // No confident name match: nothing is invented
  assert.equal(facilities[1].phone, '');
  assert.equal(facilities[1].beds, 0);
  assert.deepEqual(facilities[1].services, []);

  // Existing OSM values are never overwritten
  assert.equal(facilities[2].phone, '+91-80-1111-2222');
  assert.equal(facilities[2].beds, 10);
});

test('data.gov.in enrichment ignores same-name hospitals farther than 2.5 km', () => {
  const gov = parseGovHospitalRecords([
    {
      hospital_name: 'Example Maternity Home',
      telephone: '080-23456789',
      total_num_beds: '30',
      latitude: '13.2',
      longitude: '77.9',
    },
  ]);
  const { facilities, enrichedCount } = enrichOsmFacilitiesWithGovRecords([osmFacility({})], gov);
  assert.equal(enrichedCount, 0);
  assert.equal(facilities[0].phone, '');
});
