import { ReferralFields, Vitals } from './types';

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validVitals(vitals: Partial<Vitals> | null | undefined): boolean {
  const v = vitals || {};
  const bpSys = v.bpSys;
  const bpDia = v.bpDia;
  if (
    !isFiniteNumber(bpSys) ||
    !isFiniteNumber(bpDia) ||
    bpSys < 50 || bpSys > 280 ||
    bpDia < 30 || bpDia > 180 ||
    bpSys <= bpDia
  ) {
    return false;
  }

  // These are the parser's existing accepted ranges, reused for manually entered values.
  if (v.pulse != null && (!isFiniteNumber(v.pulse) || v.pulse < 30 || v.pulse > 240)) return false;
  if (v.spo2 != null && (!isFiniteNumber(v.spo2) || v.spo2 < 40 || v.spo2 > 100)) return false;
  if (v.temp != null && (!isFiniteNumber(v.temp) || v.temp < 33 || v.temp > 110)) return false;
  return true;
}

export function getMissingCritical(fields: Partial<ReferralFields>, transcript = ''): string[] {
  const missing: string[] = [];
  if (!fields.patientName || !String(fields.patientName).trim()) missing.push('patientName');
  if (typeof fields.age !== 'number' || !Number.isFinite(fields.age)) missing.push('age');
  if (!fields.chiefComplaint || !String(fields.chiefComplaint).trim()) {
    missing.push('chiefComplaint');
  }
  if (!validVitals(fields.vitals)) missing.push('vitals');
  if (!Array.isArray(fields.treatmentGiven) || fields.treatmentGiven.length === 0) {
    missing.push('treatmentGiven');
  }
  if (!Array.isArray(fields.serviceNeeded) || fields.serviceNeeded.length === 0) {
    missing.push('serviceNeeded');
  }
  if (hasConflictingBloodPressureObservations(transcript) && !missing.includes('vitals')) {
    missing.push('vitals');
  }
  return missing;
}

function hasConflictingBloodPressureObservations(transcript: string): boolean {
  const expression = /(?:\b(?:bp|blood\s*pressure)\b|बीपी|रक्तचाप|ರಕ್ತದೊತ್ತಡ|ಬಿಪಿ|ரத்த\s*அழுத்தம்|இரத்த\s*அழுத்தம்|பிபி|రక్తపోటు|బీపీ)\s*(?:is|was|:|=)?\s*(\d{2,3})\s*(?:\/|over|by|upon|bata|बटा|बाय|ಬೈ|ಮೇಲೆ|பை|மற்றும்|బై|మీద)\s*(\d{2,3})/giu;
  const normalizedTranscript = transcript.replace(/[०-९೦-೯௦-௯౦-౯]/gu, (digit) => {
    const code = digit.codePointAt(0) || 0;
    const starts = [0x0966, 0x0ce6, 0x0be6, 0x0c66];
    for (const start of starts) {
      if (code >= start && code <= start + 9) return String(code - start);
    }
    return digit;
  });
  const readings = [...normalizedTranscript.matchAll(expression)].map((match) => `${match[1]}/${match[2]}`);
  return new Set(readings).size > 1;
}

export const CRITICAL_FIELD_LABELS: Record<string, string> = {
  patientName: 'Patient name',
  age: 'Age',
  chiefComplaint: 'Chief complaint',
  vitals: 'Valid blood pressure and vital values',
  treatmentGiven: 'Treatment given (or explicitly none)',
  serviceNeeded: 'Services needed',
};
