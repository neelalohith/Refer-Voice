export const VALID_SERVICES = [
  'emergency_csection',
  'blood_bank',
  'nicu',
  'icu',
  'ventilator',
  'obstetrician',
  'anaesthetist',
  'mgso4_stock',
] as const;

export const VALID_SCHEMES = ['PMJAY', 'state scheme', 'cash'] as const;
export const VALID_CAPACITIES = ['available', 'limited', 'unavailable'] as const;
