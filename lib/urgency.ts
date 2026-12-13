import { ReferralFields, UrgencySuggestion } from './types';
import { getMissingCritical } from './clinical-assessment';

/**
 * Clinical urgency suggestion engine across 6 Indian clinical languages
 * (Hindi, Hinglish, English, Kannada, Tamil, Telugu — native & romanised).
 * Deterministic threshold rules only; the clinician always confirms.
 */

const SEIZURE_REGEX =
  /(?:\b(?:fits?|seizures?|convulsions?|eclampsia|daura|daure|jhatke|mirgi|moorche|murcha|seleta|valippu|janni)\b|दौरा|दौरे|झटके|मिर्गी|एक्लेम्पसिया|ಮೂರ್ಛೆ|ಫಿಟ್ಸ್|ಸೆಳೆತ|ಎಕ್ಲಾಂಪ್ಸಿಯಾ|வலிப்பு|ஜன்னி|மயக்கம்\s*வலிப்பு|ఫిట్స్|మూర్ఛ|గుంజలు)/iu;

const BLEEDING_REGEX =
  /(?:\b(?:heavy\s+bleeding|severe\s+bleeding|vaginal\s+bleeding|bleeding|pph|aph|h(?:a)?emorrhage|khoon(?:\s+(?:beh|aa|jyada|zyada))?|raktasrav(?:a|am)?|raktsrav|rakthasravam|uthirapokku|ratthapokku)\b|खून|रक्तस्राव|ब्लीडिंग|ರಕ್ತಸ್ರಾವ|ತೀವ್ರ\s*ರಕ್ತಸ್ರಾವ|ಬ್ಲೀಡಿಂಗ್|ரத்தப்போக்கு|இரத்தப்போக்கு|உதிரப்போக்கு|రక్తస్రావం|బ్లీడింగ్)/iu;

const NEGATED_BLEEDING_REGEX =
  /(?:\b(?:no|without|nil)\s+(?:active\s+|vaginal\s+)?bleeding\b|bleeding\s+(?:nahi|illa|ledu)|khoon\s+nahi|raktasrava\s+illa|खून\s+नहीं|ब्लीडिंग\s+नहीं|ರಕ್ತಸ್ರಾವ\s*ಇಲ್ಲ|ரத்தப்போக்கு\s*இல்லை|உதிரப்போக்கு\s*இல்லை|రక్తస్రావం\s*లేదు)/iu;

const NEGATED_SEIZURE_REGEX =
  /(?:\b(?:no|without|nil)\s+(?:fits?|seizures?|convulsions?)\b|(?:fits?|daura|valippu)\s+(?:nahi|illa|ledu)|दौरा\s+नहीं|ಫಿಟ್ಸ್\s*ಇಲ್ಲ|ಮೂರ್ಛೆ\s*ಇಲ್ಲ|வலிப்பு\s*இல்லை|ఫిట్స్\s*లేవు|మూర్ఛ\s*లేదు)/iu;

const LABOUR_REGEX =
  /(?:\b(?:labou?r|prasav(?:a)?|delivery\s+pain|contractions?|dard|herige|pirasava|puriti)\b|प्रसव|लेबर|दर्द|ಹೆರಿಗೆ|ನೋವು|பிரசவ|வலி|ప్రసవ|పురిటి|నొప్పి|నొప్పులు)/iu;

const COMPLICATION_REGEX =
  /(?:\b(?:obstructed|prolonged|complication|complicated|prom|leaking\s+pv|water\s+broke|pani\s+chhoot|neeru\s+odedide|panikudam|ummaneeru|meconium|fetal\s+distress|reduced\s+fetal|breech|twin|cord\s+prolapse|placenta\s+previa|abruption|previous\s+(?:c-?section|lscs|scar)|stuck|rupture|ruka)\b|रुका|फंसा|पानी\s+छूट|ದೀರ್ಘಕಾಲದ|ನೀರು\s*ಒಡೆದಿದೆ|ಅಡ್ಡವಾಗಿದೆ|நீண்ட|பனிக்குடம்|தடைபட்ட|దీర్ఘకాల|ఉమ్మనీరు|అడ్డం)/iu;

const FEVER_TEXT_REGEX =
  /(?:\b(?:fever|high\s+fever|bukhar|bukhaar|pyrexia|sepsis|jwara|jwaram|kaichal)\b|बुखार|ಜ್ವರ|காய்ச்சல்|జ్వరం)/iu;

export function suggestUrgency(
  fields: Partial<ReferralFields> = {},
  transcript = '',
  knownMissingCritical?: string[],
  observationsConfirmed = false
): UrgencySuggestion {
  const missingCritical = knownMissingCritical || getMissingCritical(fields, transcript);
  const vitals = fields.vitals || { bpSys: null, bpDia: null, pulse: null, spo2: null, temp: null };
  const bpSys = typeof vitals.bpSys === 'number' ? vitals.bpSys : null;
  const bpDia = typeof vitals.bpDia === 'number' ? vitals.bpDia : null;
  const pulse = typeof vitals.pulse === 'number' ? vitals.pulse : null;
  const spo2 = typeof vitals.spo2 === 'number' ? vitals.spo2 : null;
  const temp = typeof vitals.temp === 'number' ? vitals.temp : null;

  const combinedText = `${fields.chiefComplaint || ''} ${fields.reason || ''} ${transcript || ''}`.trim();

  const redReasons: string[] = [];

  if ((bpSys !== null && bpSys >= 160) || (bpDia !== null && bpDia >= 110)) {
    const bpLabel =
      bpSys !== null && bpDia !== null ? `${bpSys}/${bpDia}` : `${bpSys ?? '?'} / ${bpDia ?? '?'}`;
    redReasons.push(`severe hypertension (BP ${bpLabel} mmHg)`);
  }

  if (SEIZURE_REGEX.test(combinedText) && !NEGATED_SEIZURE_REGEX.test(combinedText)) {
    redReasons.push('seizures / suspected eclampsia');
  }

  if (BLEEDING_REGEX.test(combinedText) && !NEGATED_BLEEDING_REGEX.test(combinedText)) {
    redReasons.push('heavy obstetric bleeding / PPH');
  }

  if (spo2 !== null && spo2 < 90) {
    redReasons.push(`hypoxia (SpO2 ${spo2}%)`);
  }

  if (redReasons.length > 0) {
    return {
      level: 'RED',
      reason: `RED suggested due to ${redReasons.join(' and ')} — clinician confirmation required.`,
      missingCritical,
      observationsConfirmed,
    };
  }

  const amberReasons: string[] = [];

  if ((bpSys !== null && bpSys >= 140) || (bpDia !== null && bpDia >= 90)) {
    const bpLabel =
      bpSys !== null && bpDia !== null ? `${bpSys}/${bpDia}` : `${bpSys ?? '?'} / ${bpDia ?? '?'}`;
    amberReasons.push(`elevated BP (${bpLabel} mmHg)`);
  }

  if (
    (LABOUR_REGEX.test(combinedText) && COMPLICATION_REGEX.test(combinedText)) ||
    /\b(?:prolonged\s+labou?r|obstructed\s+labou?r|fetal\s+distress|cord\s+prolapse|prom)\b/i.test(
      combinedText
    )
  ) {
    amberReasons.push('labour with complication');
  }

  const hasFever =
    (temp !== null && ((temp >= 38 && temp <= 45) || temp >= 100.4)) ||
    FEVER_TEXT_REGEX.test(combinedText);
  const hasTachycardia =
    (pulse !== null && pulse >= 100) || /\btachycardia\b/i.test(combinedText);

  if (hasFever && hasTachycardia) {
    amberReasons.push(
      pulse !== null ? `fever with tachycardia (pulse ${pulse} bpm)` : 'fever with tachycardia'
    );
  }

  if (amberReasons.length > 0) {
    return {
      level: 'AMBER',
      reason: `AMBER suggested due to ${amberReasons.join(' and ')} — clinician confirmation required.${missingCritical.length ? ' Clinical information is incomplete and requires review.' : ''}`,
      missingCritical,
      observationsConfirmed,
    };
  }

  if (missingCritical.length > 0 || !observationsConfirmed) {
    return {
      level: 'INCOMPLETE',
      reason: missingCritical.length > 0
        ? 'Insufficient complete clinical information to suggest GREEN. Review the missing or invalid critical observations.'
        : 'Clinical observations are present but have not yet been confirmed by the clinician; GREEN is not suggested until review.',
      missingCritical,
      observationsConfirmed,
    };
  }

  return {
    level: 'GREEN',
    reason:
      'GREEN suggested: no RED or AMBER vital/symptom thresholds crossed — clinician confirmation required.',
    missingCritical,
    observationsConfirmed,
  };
}
