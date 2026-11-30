import { FacilityDTO, LanguageCode, ReferralDTO } from './types';

export interface LanguageOption {
  code: LanguageCode;
  label: string;
  nativeLabel: string;
  bcp47: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', bcp47: 'hi-IN' },
  { code: 'hinglish', label: 'Hinglish', nativeLabel: 'Hinglish', bcp47: 'en-IN' },
  { code: 'en', label: 'English', nativeLabel: 'English (IN)', bcp47: 'en-IN' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', bcp47: 'kn-IN' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', bcp47: 'ta-IN' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు', bcp47: 'te-IN' },
];

export const LANG_TO_BCP47: Record<LanguageCode, string> = {
  hi: 'hi-IN',
  hinglish: 'en-IN',
  en: 'en-IN',
  kn: 'kn-IN',
  ta: 'ta-IN',
  te: 'te-IN',
};

export const YES_VOICE_COMMANDS: string[] = [
  'haan',
  'ha',
  'yes',
  'send',
  'bhejo',
  'ok',
  'okay',
  'houdu',
  'aam',
  'avunu',
  'हाँ',
  'हा',
  'भेजो',
  'ठीक है',
  'ಹೌದು',
  'ஆம்',
  'అవును',
];

export const NO_VOICE_COMMANDS: string[] = [
  'nahi',
  'nahin',
  'na',
  'no',
  'illa',
  'vendam',
  'kaadu',
  'नहीं',
  'ना',
  'ಇಲ್ಲ',
  'இல்லை',
  'வேண்டாம்',
  'కాదు',
];

export function matchVoiceCommand(input: string): 'yes' | 'no' | null {
  const normalized = input.trim().toLowerCase().replace(/[.,!?।]+/g, ' ');
  if (!normalized) return null;
  const tokens = normalized.split(/\s+/).filter(Boolean);

  for (const phrase of NO_VOICE_COMMANDS) {
    if (normalized === phrase || tokens.includes(phrase)) {
      return 'no';
    }
  }
  for (const phrase of YES_VOICE_COMMANDS) {
    if (normalized === phrase || tokens.includes(phrase)) {
      return 'yes';
    }
  }
  return null;
}

export const SERVICE_LABELS: Record<string, string> = {
  emergency_csection: 'Emergency C-section',
  blood_bank: 'Blood Bank',
  nicu: 'NICU',
  icu: 'ICU',
  ventilator: 'Ventilator',
  obstetrician: 'Obstetrician',
  anaesthetist: 'Anaesthetist',
  mgso4_stock: 'MgSO4 Stock',
};

export function formatServiceName(serviceId: string): string {
  return SERVICE_LABELS[serviceId] || serviceId;
}

export function detectLanguageMismatch(
  transcript: string,
  selected: LanguageCode
): { suggested: LanguageCode; label: string } | null {
  const text = transcript.trim();
  if (text.length < 12) return null;

  if (/[\u0900-\u097F]/.test(text) && selected !== 'hi') {
    return { suggested: 'hi', label: 'Hindi (हिन्दी)' };
  }
  if (/[\u0C80-\u0CFF]/.test(text) && selected !== 'kn') {
    return { suggested: 'kn', label: 'Kannada (ಕನ್ನಡ)' };
  }
  if (/[\u0B80-\u0BFF]/.test(text) && selected !== 'ta') {
    return { suggested: 'ta', label: 'Tamil (தமிழ்)' };
  }
  if (/[\u0C00-\u0C7F]/.test(text) && selected !== 'te') {
    return { suggested: 'te', label: 'Telugu (తెలుగు)' };
  }

  const hasRomanHindi =
    /\b(?:mareez|saal|mahila|daura|khoon|dard|bukhar|chahiye|diya|bhejo|hai|nahi|saans)\b/i.test(
      text
    );
  if (hasRomanHindi && selected === 'en') {
    return { suggested: 'hinglish', label: 'Hinglish' };
  }

  const isPureAscii = !/[^\x00-\x7F]/.test(text);
  if (isPureAscii && !hasRomanHindi && selected === 'hi' && text.split(/\s+/).length >= 5) {
    return { suggested: 'en', label: 'English' };
  }

  return null;
}

/**
 * Single English source template for the patient family travel & document slip.
 * Translated dynamically at runtime via `/api/translate` (no static translation files).
 */
export function buildEnglishFamilyMessage(params: {
  facility: FacilityDTO | null;
  referral: ReferralDTO;
}): string {
  const { facility, referral } = params;
  const hospName = facility?.name || 'Receiving Hospital';
  const hospAddress = facility?.address || 'Emergency Casualty Reception';
  const hospPhone = facility?.phone || 'Hospital Reception';
  const patient = referral.fields?.patientName || 'Patient';

  return (
    `Hospital Referral Message (${patient}):\n` +
    `Please go directly to: ${hospName}\n` +
    `Address: ${hospAddress}\n` +
    `Phone: ${hospPhone}\n` +
    `What to carry: 1) ANC / Mother card, 2) Photo ID / ABHA / PMJAY card, 3) Previous lab & scan reports, 4) Current medicines & referral slip.`
  );
}
