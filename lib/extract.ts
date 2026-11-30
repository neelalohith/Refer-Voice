import {
  LanguageCode,
  ReferralFields,
  UrgencySuggestion,
  Vitals,
} from './types';
import { suggestUrgency } from './urgency';

export const CRITICAL_FIELDS = [
  'patientName',
  'age',
  'chiefComplaint',
  'vitals',
  'treatmentGiven',
  'serviceNeeded',
] as const;

export interface ExtractParams {
  transcript?: string;
  language?: LanguageCode | string;
  existingFields?: Partial<ReferralFields> | null;
  contextField?: string | null;
}

export interface ExtractResult {
  fields: ReferralFields;
  missingCritical: string[];
  urgencySuggestion: UrgencySuggestion;
  mode: string;
  language: string;
}

export function normalizeIndicDigits(text = ''): string {
  const ranges: Array<[number, number]> = [
    [0x0966, 0x096f], // Devanagari ०-९
    [0x0ce6, 0x0cef], // Kannada ೦-೯
    [0x0be6, 0x0bef], // Tamil ௦-௯
    [0x0c66, 0x0c6f], // Telugu ౦-౯
  ];
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    let replaced = ch;
    for (const [start, end] of ranges) {
      if (code >= start && code <= end) {
        replaced = String(code - start);
        break;
      }
    }
    out += replaced;
  }
  return out;
}

const EN_UNITS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

const EN_TEENS: Record<string, number> = {
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const EN_TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const HINDI_NUMBER_WORDS: Record<string, number> = {
  दस: 10,
  बारह: 12,
  चौदह: 14,
  पंद्रह: 15,
  सोलह: 16,
  अठारह: 18,
  उन्नीस: 19,
  बीस: 20,
  इक्कीस: 21,
  बाईस: 22,
  तेईस: 23,
  चौबीस: 24,
  पच्चीस: 25,
  छब्बीस: 26,
  सत्ताईस: 27,
  अट्ठाईस: 28,
  उनतीस: 29,
  तीस: 30,
  इकतीस: 31,
  बत्तीस: 32,
  तैंतीस: 33,
  चौंतीस: 34,
  पैंतीस: 35,
  छत्तीस: 36,
  सैंतीस: 37,
  अड़तीस: 38,
  उनतालीस: 39,
  चालीस: 40,
  पचास: 50,
  साठ: 60,
  सत्तर: 70,
  अस्सी: 80,
  नब्बे: 90,
  सौ: 100,
};

function convertSpokenNumberWords(input: string): string {
  let out = input;

  // 1. Hindi "एक सौ साठ" -> 160
  out = out.replace(/एक\s+सौ\s+([\u0900-\u097F]+)/g, (full, word: string) => {
    const val = HINDI_NUMBER_WORDS[word];
    return typeof val === 'number' ? String(100 + val) : full;
  });

  // 2. Standalone Hindi number words (age, weeks, BP)
  for (const [word, num] of Object.entries(HINDI_NUMBER_WORDS)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, 'gu'), String(num));
  }

  // 3. English "one hundred (and) sixty five" / "two hundred ten"
  out = out.replace(
    /\b(one|two)\s+hundred(?:\s+and)?(?:\s+(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine))?|\s+(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine))?\b/gi,
    (_m, hRaw: string, tensRaw?: string, unitAfterTens?: string, directSub20?: string) => {
      const base = hRaw.toLowerCase() === 'two' ? 200 : 100;
      if (tensRaw) {
        const t = EN_TENS[tensRaw.toLowerCase()] || 0;
        const u = unitAfterTens ? EN_UNITS[unitAfterTens.toLowerCase()] || 0 : 0;
        return String(base + t + u);
      }
      if (directSub20) {
        const key = directSub20.toLowerCase();
        const add = EN_TEENS[key] ?? EN_UNITS[key] ?? 0;
        return String(base + add);
      }
      return String(base);
    }
  );

  // 4. Clinical shorthand 3-digit vitals: "one sixty" -> 160, "one forty six" -> 146, "one ten" -> 110
  out = out.replace(
    /\bone\s+(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine))?\b/gi,
    (_m, tensRaw: string, unitRaw?: string) => {
      const t = EN_TENS[tensRaw.toLowerCase()] || 0;
      const u = unitRaw ? EN_UNITS[unitRaw.toLowerCase()] || 0 : 0;
      return String(100 + t + u);
    }
  );
  out = out.replace(
    /\bone\s+(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/gi,
    (_m, teenRaw: string) => String(100 + (EN_TEENS[teenRaw.toLowerCase()] || 0))
  );

  // 5. Two-digit compound numbers: "twenty six" -> 26, "ninety four" -> 94
  out = out.replace(
    /\b(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine))?\b/gi,
    (_m, tensRaw: string, unitRaw?: string) => {
      const t = EN_TENS[tensRaw.toLowerCase()] || 0;
      const u = unitRaw ? EN_UNITS[unitRaw.toLowerCase()] || 0 : 0;
      return String(t + u);
    }
  );

  // 6. Teens ("eighteen years", "fourteen weeks")
  out = out.replace(
    /\b(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/gi,
    (m) => String(EN_TEENS[m.toLowerCase()] ?? m)
  );

  return out;
}

/**
 * Normalizes Indic numerals, spoken number words, and ASR-spaced/phonetic medical abbreviations
 * across Hindi, Hinglish, English, Kannada, Tamil, and Telugu.
 */
export function normalizeClinicalMultilingualText(rawText = ''): string {
  let out = normalizeIndicDigits(String(rawText || ''));
  out = convertSpokenNumberWords(out);

  // Canonicalize spaced / phonetic ASR medical acronyms safely using Unicode boundaries
  out = out
    .replace(/(?<![\p{L}\p{N}])b\.?\s+p\.?(?![\p{L}\p{N}])/giu, 'BP')
    .replace(/(?<![\p{L}\p{N}])b\.p\.(?![\p{L}\p{N}])/giu, 'BP')
    .replace(/(?:बी\s*पी|ಬಿ\s*ಪಿ|பி\s*பி|బీ\s*పీ)/gu, 'BP')
    .replace(/(?<![\p{L}\p{N}])s\.?\s*p\.?\s*(?:o|0)\.?\s*2(?![\p{L}\p{N}])/giu, 'SpO2')
    .replace(/(?:एस\s*पी\s*ओ\s*2|ಎಸ್\s*ಪಿ\s*ಒ\s*2|எஸ்\s*பி\s*ஓ\s*2|ఎస్\s*పి\s*ఓ\s*2)/gu, 'SpO2')
    .replace(/(?<![\p{L}\p{N}])m\.?\s*g\.?\s*s\.?\s*(?:o|0)\.?\s*4(?![\p{L}\p{N}])/giu, 'MgSO4')
    .replace(/(?<![\p{L}\p{N}])n\.?\s*i\.?\s*c\.?\s*u\.?(?![\p{L}\p{N}])/giu, 'NICU')
    .replace(/(?<![\p{L}\p{N}])(?<!n\.?\s*)i\.?\s*c\.?\s*u\.?(?![\p{L}\p{N}])/giu, 'ICU')
    .replace(/(?<![\p{L}\p{N}])l\.?\s*s\.?\s*c\.?\s*s\.?(?![\p{L}\p{N}])/giu, 'LSCS')
    .replace(/(?<![\p{L}\p{N}])(?:see|sea|c)\s+section(?![\p{L}\p{N}])/giu, 'C-section')
    .replace(/(?<![\p{L}\p{N}])p\.?\s*m\.?\s*j\.?\s*a\.?\s*y\.?(?![\p{L}\p{N}])/giu, 'PMJAY')
    .replace(
      /(?<![\p{L}\p{N}])i\.?\s*v\.?(?=\s+(?:fluids?|drip|line|saline|started|given|diya|lagaya|chalu))/giu,
      'IV'
    )
    .replace(/(\d{2,3})\s*(?:percent|प्रतिशत|ಶೇಕಡಾ|சதவீதம்|శాతం)/giu, '$1%');

  return out.replace(/\s+/g, ' ').trim();
}

export function createEmptyFields(): ReferralFields {
  return {
    patientName: null,
    age: null,
    sex: null,
    gestationWeeks: null,
    chiefComplaint: null,
    onsetTime: null,
    vitals: {
      bpSys: null,
      bpDia: null,
      pulse: null,
      spo2: null,
      temp: null,
    },
    treatmentGiven: [],
    reason: null,
    serviceNeeded: [],
    urgency: null,
    scheme: null,
    callback: null,
    transport: null,
  };
}

export function getMissingCritical(fields: ReferralFields): string[] {
  const missing: string[] = [];
  if (!fields.patientName || !String(fields.patientName).trim()) {
    missing.push('patientName');
  }
  if (typeof fields.age !== 'number' || Number.isNaN(fields.age)) {
    missing.push('age');
  }
  if (!fields.chiefComplaint || !String(fields.chiefComplaint).trim()) {
    missing.push('chiefComplaint');
  }
  const v = fields.vitals || { bpSys: null, bpDia: null, pulse: null, spo2: null, temp: null };
  if (
    typeof v.bpSys !== 'number' ||
    Number.isNaN(v.bpSys) ||
    typeof v.bpDia !== 'number' ||
    Number.isNaN(v.bpDia)
  ) {
    missing.push('vitals');
  }
  if (!Array.isArray(fields.treatmentGiven) || fields.treatmentGiven.length === 0) {
    missing.push('treatmentGiven');
  }
  if (!Array.isArray(fields.serviceNeeded) || fields.serviceNeeded.length === 0) {
    missing.push('serviceNeeded');
  }
  return missing;
}

export function mergeFields(
  existingFields: Partial<ReferralFields> | null = null,
  extracted: Partial<ReferralFields> = {}
): ReferralFields {
  const base = createEmptyFields();
  const prev = existingFields || {};

  const pickScalar = <K extends keyof ReferralFields>(key: K): ReferralFields[K] => {
    const val = extracted[key];
    if (val !== null && val !== undefined && val !== '') return val as ReferralFields[K];
    const oldVal = prev[key];
    if (oldVal !== null && oldVal !== undefined && oldVal !== '') return oldVal as ReferralFields[K];
    return base[key];
  };

  const prevVitals: Partial<Vitals> = prev.vitals || {};
  const newVitals: Partial<Vitals> = extracted.vitals || {};
  const pickVital = (k: keyof Vitals): number | null => {
    const nv = newVitals[k];
    if (typeof nv === 'number' && !Number.isNaN(nv)) return nv;
    const pv = prevVitals[k];
    if (typeof pv === 'number' && !Number.isNaN(pv)) return pv;
    return null;
  };

  const mergeArray = (key: 'treatmentGiven' | 'serviceNeeded'): string[] => {
    const a = Array.isArray(prev[key]) ? (prev[key] as string[]) : [];
    const b = Array.isArray(extracted[key]) ? (extracted[key] as string[]) : [];
    return [...new Set([...a, ...b].filter(Boolean))];
  };

  return {
    patientName: pickScalar('patientName'),
    age: pickScalar('age'),
    sex: pickScalar('sex'),
    gestationWeeks: pickScalar('gestationWeeks'),
    chiefComplaint: pickScalar('chiefComplaint'),
    onsetTime: pickScalar('onsetTime'),
    vitals: {
      bpSys: pickVital('bpSys'),
      bpDia: pickVital('bpDia'),
      pulse: pickVital('pulse'),
      spo2: pickVital('spo2'),
      temp: pickVital('temp'),
    },
    treatmentGiven: mergeArray('treatmentGiven'),
    reason: pickScalar('reason'),
    serviceNeeded: mergeArray('serviceNeeded'),
    urgency: pickScalar('urgency'),
    scheme: pickScalar('scheme'),
    callback: pickScalar('callback'),
    transport: pickScalar('transport'),
  };
}

const NON_NAME_WORDS = new Set([
  'patient',
  'mareez',
  'rogi',
  'mahila',
  'woman',
  'female',
  'male',
  'lady',
  'she',
  'her',
  'he',
  'his',
  'unknown',
  'na',
  'none',
  'arrived',
  'came',
  'brought',
  'admitted',
  'presenting',
  'having',
  'has',
  'with',
  'is',
  'was',
  'needs',
  'given',
  'complaining',
  'suffering',
  'pregnant',
  'primigravida',
  'multigravida',
  'severe',
  'heavy',
  'acute',
  'emergency',
  'मरीज',
  'मरीज़',
  'महिला',
  'गर्भवती',
  'ರೋಗಿ',
  'ಮಹಿಳೆ',
  'ಗರ್ಭಿಣಿ',
  'நோயாளி',
  'பெண்',
  'கர்ப்பிணி',
  'రోగి',
  'మహిళ',
  'గర్భిణి',
  'గర్భిణీ',
]);

function formatAsciiTitleCaseIfLower(name: string): string {
  // Only title-case when the entire string is lowercase ASCII (typical Web Speech / Whisper output)
  if (/^[a-z\s.'-]+$/.test(name)) {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return name;
}

function cleanNameCandidate(raw: string): string | null {
  if (!raw) return null;
  let cleaned = raw
    .replace(/^[:\-\s,]+/, '')
    .replace(
      /\b(?:hai|hain|ji|age|aged|umar|saal|sal|years?|yrs?|ki|ka|ke|bp|from|vayasu|vayassu|varsha|vayathu|varudam|samvatsaralu|ellu|garu|avaru|avarige|avargal)\b.*$/i,
      ''
    )
    .replace(/(?:है|हैं|जी|उम्र|आयु|साल|वर्ष|की|का|के|को).*$/u, '')
    .replace(/(?:ವಯಸ್ಸು|ವರ್ಷ|ವರ್ಷದ|ಅವರು|ಅವರಿಗೆ|ಅವರ|ಮಹಿಳೆ|ಗರ್ಭಿಣಿ).*$/u, '')
    .replace(/(?:வயது|வருடம்|ஆண்டு|அவர்கள்|அவர்களுக்கு|பெண்|கர்ப்பிணி).*$/u, '')
    .replace(/(?:వయస్సు|వయసు|సంవత్సరాలు|సంవత్సరాల|ఏళ్లు|ఏళ్ళు|గారు|గారికి|మహిళ|గర్భిణి|గర్భిణీ).*$/u, '')
    .replace(/[.,;!?।]+$/g, '')
    .trim();

  if (!cleaned || cleaned.length < 2 || /\d/.test(cleaned)) return null;

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  if (tokens.some((t) => NON_NAME_WORDS.has(t.toLowerCase()))) {
    return null;
  }

  if (tokens.length > 3) {
    cleaned = tokens.slice(0, 3).join(' ');
  }
  return formatAsciiTitleCaseIfLower(cleaned);
}

const NAME_STOP_LOOKAHEAD =
  '(?=\\s*(?:,|\\.|;|\\n|\\d|\\b(?:age|aged|umar|saal|sal|years?|yrs?|female|male|mahila|woman|pregnant|bp|vayasu|vayassu|varsha|vayathu|varudam|samvatsaralu|ellu|hai|hain)\\b|उम्र|आयु|साल|वर्ष|महिला|गर्भवती|है|हैं|की|ವಯಸ್ಸು|ವರ್ಷ|ವರ್ಷದ|ಮಹಿಳೆ|ಗರ್ಭಿಣಿ|ಅವರು|ಅವರಿಗೆ|வயது|வருடம்|ஆண்டு|பெண்|கர்ப்பிணி|அவர்கள்|వయస్సు|వయసు|సంవత్సరాలు|ఏళ్లు|ఏళ్ళు|మహిళ|గర్భిణి|గారు|$))';

function extractPatientName(text: string, contextField: string | null): string | null {
  const patterns: RegExp[] = [
    // English & Hinglish explicit name labels
    new RegExp(
      `(?:mareez\\s+ka\\s+naam|patient(?:'s)?\\s+ka\\s+naam|patient(?:'s)?\\s+name\\s*(?:is)?|rogiya\\s+hesaru|rogi\\s+hesaru|hesaru|noyali(?:yin)?\\s+peyar|peyar|rogi\\s+peru|peru|name\\s*(?:is|:))\\s*[:\\-]?\\s*([^\\d,;\\n.]+?)${NAME_STOP_LOOKAHEAD}`,
      'iu'
    ),
    // Hindi Devanagari
    new RegExp(
      `(?:मरीज़\\s+का\\s+नाम|मरीज\\s+का\\s+नाम|रोगी\\s+का\\s+नाम|पेशेंट\\s+का\\s+नाम|नाम)\\s*[:\\-]?\\s*([^\\d,;\\n.।]+?)${NAME_STOP_LOOKAHEAD}`,
      'iu'
    ),
    // Kannada script ("ರೋಗಿಯ ಹೆಸರು ಸುನೀತಾ ದೇವಿ", "ಹೆಸರು ರೇಖಾ ನಾಯರ್")
    new RegExp(
      `(?:ರೋಗಿಯ\\s+ಹೆಸರು|ಗರ್ಭಿಣಿಯ\\s+ಹೆಸರು|ಪೇಷೆಂಟ್\\s+ಹೆಸರು|ಹೆಸರು)\\s*[:\\-]?\\s*([^\\d,;\\n.]+?)${NAME_STOP_LOOKAHEAD}`,
      'iu'
    ),
    // Tamil script ("நோயாளியின் பெயர் கவிதா", "பெயர் ரேகா நாயர்")
    new RegExp(
      `(?:நோயாளியின்\\s+பெயர்|நோயாளி\\s+பெயர்|கர்ப்பிணியின்\\s+பெயர்|பெயர்)\\s*[:\\-]?\\s*([^\\d,;\\n.]+?)${NAME_STOP_LOOKAHEAD}`,
      'iu'
    ),
    // Telugu script ("రోగి పేరు సునీత దేవి", "పేరు రేఖ నాయర్")
    new RegExp(
      `(?:రోగి\\s+పేరు|పేషెంట్\\s+పేరు|గర్భిణి\\s+పేరు|పేరు)\\s*[:\\-]?\\s*([^\\d,;\\n.]+?)${NAME_STOP_LOOKAHEAD}`,
      'iu'
    ),
    // "naam X hai" / "hesaru X"
    /(?:naam)\s+([^\d,;\n.]+?)\s+(?:hai|hain)\b/iu,
    // Honorific prefix (Mrs / Smt / Kumari / ಶ್ರೀಮತಿ / திருமதி / శ్రీమతి)
    /(?:Mrs\.?|Smt\.?|Ms\.?|Shri|Kumari|श्रीमती|सुश्री|ಶ್ರೀಮತಿ|ಕುಮಾರಿ|திருமதி|செல்வி|శ్రీమతి|కుమారి)\s+([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,2})/iu,
    // Case-insensitive "Patient Sunita Devi, 25..." / "Mareez Pooja Verma 25 saal..." / "ರೋಗಿ ಸುನೀತಾ 26 ವರ್ಷ"
    new RegExp(
      `(?:\\b(?:patient|mareez)\\b|ರೋಗಿ|நோயாளி|రోగి)\\s+([\\p{L}\\p{M}]+(?:\\s+[\\p{L}\\p{M}]+){0,2}?)(?=\\s*(?:,|\\.|\\b(?:age|aged|umar|saal|sal|years?|yrs?|vayasu|vayassu|varsha|vayathu|samvatsaralu)\\b|\\d|उम्र|साल|ವಯಸ್ಸು|ವರ್ಷ|வயது|వయస్సు|సంవత్సరాలు))`,
      'iu'
    ),
  ];

  for (const rx of patterns) {
    const m = text.match(rx);
    if (m && m[1]) {
      const candidate = cleanNameCandidate(m[1]);
      if (candidate) return candidate;
    }
  }

  if (contextField === 'patientName') {
    const trimmed = text
      .replace(
        /^(?:mareez\s+ka\s+naam|patient\s+name\s+is|naam|name|hesaru|peyar|peru|is|hai|नाम|ಹೆಸರು|பெயர்|పేరు)\s*[:\-]?\s*/iu,
        ''
      )
      .trim();
    const candidate = cleanNameCandidate(trimmed);
    if (candidate) return candidate;
  }

  return null;
}

function extractAge(text: string, contextField: string | null): number | null {
  const patterns: RegExp[] = [
    // "<N> years / saal / ವರ್ಷ / வயது / సంవత్సరాలు / ఏళ్లు"
    /(\d{1,3})\s*(?:saal|sal|years?\s*old|years?|yrs?|yr|y\/o|varsh(?:a|ada)?|vayasu|vayassu|vayathu|varudam|aandu(?:gal)?|samvatsar(?:alu|ala)|ellu|साल|वर्ष|ವರ್ಷ(?:ದ|ಗಳ)?|ವಯಸ್ಸು|வயது|வருடம்|ஆண்டு(?:கள்)?|సంవత్సరాలు|సంవత్సరాల|ఏళ్లు|ఏళ్ళు|వయస్సు|వయసు)/iu,
    // "age / umar / ವಯಸ್ಸು / வயது / వయస్సు <N>"
    /(?:age|aged|umar|vayasu|vayassu|vayathu|उम्र|आयु|ವಯಸ್ಸು|வயது|వయస్సు|వయసు)\s*(?:is|hai|:|-|की|ಇದೆ)?\s*(\d{1,3})\b/iu,
    /\b(\d{1,3})\s*\/?\s*[FM]\b/,
  ];

  for (const rx of patterns) {
    const m = text.match(rx);
    if (m && m[1]) {
      const n = Number.parseInt(m[1], 10);
      if (n >= 1 && n <= 110) return n;
    }
  }

  if (contextField === 'age') {
    const m = text.match(/\b(\d{1,3})\b/);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n >= 1 && n <= 110) return n;
    }
  }

  return null;
}

function extractSex(text: string): 'F' | 'M' | null {
  if (
    /(?:\b(?:purush|aadmi|male|man|mard|gandu|aan|purushudu)\b|पुरुष|आदमी|ಪುರುಷ|ಗಂಡು|ஆண்|పురుషుడు|మగ)/iu.test(
      text
    )
  ) {
    return 'M';
  }
  if (
    /(?:\b(?:mahil(?:a|e)|aurat|female|woman|lady|stree|garbh(?:vati|ini)|karppini|pregnant|primigravida|primi|multigravida|multi|anc|pnc|pph|aph|eclampsia|c-?section|lscs|obstetric|deliver(?:y|ed)|prasav(?:a)?|herige)\b|महिला|औरत|गर्भवती|प्रसूता|स्त्री|ಮಹಿಳೆ|ಗರ್ಭಿಣಿ|ಹೆಣ್ಣು|ಬಾಣಂತಿ|பெண்|கர்ப்பிணி|பிரசவம்|మహిళ|గర్భిణి|గర్భిణీ|స్త్రీ|బాలింత)/iu.test(
      text
    )
  ) {
    return 'F';
  }
  const cleanWithoutTemp = text.replace(
    /(?:temp(?:erature)?|bukhar|bukhaar|fever|jwara|jwaram|kaichal|तापमान|बुखार|ಜ್ವರ|ತಾಪಮಾನ|காய்ச்சல்|வெப்பநிலை|జ్వరం|ఉష్ణోగ్రత)\s*(?:is|hai|:|-|at|was)?\s*\d{2,3}(?:\.\d{1,2})?\s*°?\s*[FC]/giu,
    ''
  );
  if (/\b\d{1,2}\s*\/\s*F\b|\b(?:[1-8]\d)\s*F\b/.test(cleanWithoutTemp)) {
    return 'F';
  }
  if (/\b\d{1,2}\s*\/\s*M\b|\b(?:[1-8]\d)\s*M\b/.test(cleanWithoutTemp)) {
    return 'M';
  }
  return null;
}

function extractGestationWeeks(text: string): number | null {
  const wkMatch = text.match(
    /(\d{1,2})\s*(?:weeks?|wks?|hafta|hafte|hapte|vaar(?:a|agala|ada|am|angal|alu|ala)?|सप्ताह|हफ्ते|हफ़्ते|ವಾರ(?:ಗಳ|ದ)?|வாரம்|வாரங்கள்|வார|వారాలు|వారాల|వారం)/iu
  );
  if (wkMatch) {
    const w = Number.parseInt(wkMatch[1], 10);
    if (w >= 4 && w <= 44) return w;
  }

  const pogMatch = text.match(/(?:pog|gestation|ga)\s*[:\-]?\s*(\d{1,2})\b/i);
  if (pogMatch) {
    const w = Number.parseInt(pogMatch[1], 10);
    if (w >= 4 && w <= 44) return w;
  }

  const monthMatch = text.match(
    /(\d{1,2})\s*(?:months?|mahin(?:e|a)|tingal(?:u|a)|maadh(?:am|angal)|nelal(?:u|a)|महीने|महीना|ತಿಂಗಳು|ತಿಂಗಳ|மாதம்|மாதங்கள்|மாத|నెలలు|నెలల|నెల)/iu
  );
  if (
    monthMatch &&
    /(?:pregnant|garbh|karpp|anc|delivery|गर्भ|ಗರ್ಭ|கர்ப்ப|గర్భ|గర్భి)/iu.test(text)
  ) {
    const m = Number.parseInt(monthMatch[1], 10);
    if (m >= 1 && m <= 10) return m * 4;
  }

  return null;
}

const BP_LABEL_SRC =
  '(?:bp|blood\\s*pressure|बीपी|रक्तचाप|ಬಿಪಿ|ರಕ್ತದೊತ್ತಡ|பிபி|ரத்த\\s*அழுத்தம்|இரத்த\\s*அழுத்தம்|బీపీ|రక్తపోటు)';
const BP_SEP_SRC = '(?:\\/|by|over|upon|bar|slash|bata|-|बटा|बाय|ಬೈ|ಮೇಲೆ|பை|மற்றும்|బై|మీద)';

function extractVitals(text: string, contextField: string | null): Vitals {
  let bpSys: number | null = null;
  let bpDia: number | null = null;
  let pulse: number | null = null;
  let spo2: number | null = null;
  let temp: number | null = null;

  // 1. Explicit BP label + separator (supports '-', '/', 'by', 'over', 'ಬೈ', 'பை', 'బై', etc.)
  const labeledBp = text.match(
    new RegExp(`${BP_LABEL_SRC}\\s*(?:is|hai|:|=)?\\s*(\\d{2,3})\\s*${BP_SEP_SRC}\\s*(\\d{2,3})`, 'iu')
  );
  // 2. Unlabeled unambiguous clinical BP separator ('/', 'by', 'over', 'bata', 'ಬೈ', 'பை', 'బై')
  const unlabeledBp = !labeledBp
    ? text.match(
        /(\d{2,3})\s*(?:\/|by|over|upon|bata|बटा|बाय|ಬೈ|பை|బై)\s*(\d{2,3})/iu
      )
    : null;

  const bpHit = labeledBp || unlabeledBp;
  if (bpHit) {
    const sys = Number.parseInt(bpHit[1], 10);
    const dia = Number.parseInt(bpHit[2], 10);
    if (sys >= 50 && sys <= 280 && dia >= 30 && dia <= 180 && sys > dia) {
      bpSys = sys;
      bpDia = dia;
    }
  } else {
    const bpSpaced = text.match(
      new RegExp(`${BP_LABEL_SRC}\\s*(?:is|hai|:|=)?\\s*(\\d{2,3})\\s+(\\d{2,3})\\b`, 'iu')
    );
    if (bpSpaced) {
      const sys = Number.parseInt(bpSpaced[1], 10);
      const dia = Number.parseInt(bpSpaced[2], 10);
      if (sys >= 50 && sys <= 280 && dia >= 30 && dia <= 180 && sys > dia) {
        bpSys = sys;
        bpDia = dia;
      }
    } else if (contextField === 'vitals') {
      const pair = text.match(/\b(\d{2,3})\s*(?:\/|-|\s)\s*(\d{2,3})\b/);
      if (pair) {
        const sys = Number.parseInt(pair[1], 10);
        const dia = Number.parseInt(pair[2], 10);
        if (sys >= 50 && sys <= 280 && dia >= 30 && dia <= 180 && sys > dia) {
          bpSys = sys;
          bpDia = dia;
        }
      }
    }
  }

  const pulseMatch =
    text.match(
      /(?:pulse(?:\s*rate)?|hr|heart\s*(?:rate|beat)|naadi|nadi|dhadkan|पल्स|नाड़ी|धड़कन|ಪಲ್ಸ್|ನಾಡಿ(?:ಮಿಡಿತ)?|ಹೃದಯ\s*ಬಡಿತ|பல்ஸ்|நாடி(?:த்\s*துடிப்பு)?|இதயத்\s*துடிப்பு|పల్స్|నాడి|గుండె\s*వేగం)\s*(?:is|hai|:|-|at|was)?\s*(\d{2,3})\b/iu
    ) || text.match(/\b(\d{2,3})\s*(?:bpm|beats\s*per\s*minute|ನಿಮಿಷಕ್ಕೆ)\b/iu);
  if (pulseMatch) {
    const p = Number.parseInt(pulseMatch[1], 10);
    if (p >= 30 && p <= 240) pulse = p;
  }

  const spo2Match =
    text.match(
      /(?:spo2|sp02|o2\s*sat(?:uration)?|oxygen\s*(?:level|sat(?:uration)?)?|saturation|ऑक्सीजन(?:\s*स्तर)?|एसपीओ2|ಆಕ್ಸಿಜನ್|ಎಸ್\s*ಪಿ\s*ಒ\s*2|ஆக்சிஜன்|ஆக்ஸிஜன்|ఆక్సిజన్)\s*(?:is|hai|:|-|at|was)?\s*(\d{2,3})\s*%?/iu
    ) || text.match(/\b(\d{2,3})\s*%\s*(?:spo2|o2|oxygen|sat(?:uration)?|ಆಕ್ಸಿಜನ್|ஆக்சிஜன்|ఆక్సిజన్)?\b/iu);
  if (spo2Match) {
    const s = Number.parseInt(spo2Match[1], 10);
    if (s >= 40 && s <= 100) spo2 = s;
  }

  const tempMatch =
    text.match(
      /(?:temp(?:erature)?|bukhar|bukhaar|fever|jwara|jwaram|kaichal|तापमान|बुखार|ಜ್ವರ|ತಾಪಮಾನ|காய்ச்சல்|வெப்பநிலை|జ్వరం|ఉష్ణోగ్రత)\s*(?:is|hai|:|-|at|was)?\s*(\d{2,3}(?:\.\d{1,2})?)\s*(?:°?\s*[FC]|degree|deg|ಡಿಗ್ರಿ|டிகிரி|డిగ్రీ)?/iu
    ) || text.match(/\b(\d{2,3}(?:\.\d{1,2})?)\s*°\s*[FC]\b/i);
  if (tempMatch) {
    const t = Number.parseFloat(tempMatch[1]);
    if (t >= 33 && t <= 110) temp = t;
  }

  return { bpSys, bpDia, pulse, spo2, temp };
}

const COMPLAINT_RULES: Array<{ label: string; rx: RegExp; negated?: RegExp }> = [
  {
    label: 'Seizures / eclampsia',
    rx: /(?:\b(?:fits?|seizures?|convulsions?|eclampsia|daura|daure|jhatke|mirgi|moorche|murcha|seleta|valippu|janni)\b|दौरा|दौरे|झटके|मिर्गी|एक्लेम्पसिया|ಮೂರ್ಛೆ|ಫಿಟ್ಸ್|ಸೆಳೆತ|ಎಕ್ಲಾಂಪ್ಸಿಯಾ|வலிப்பு|ஜன்னி|ఫిట్స్|మూర్ఛ|గుంజలు)/iu,
    negated:
      /(?:\b(?:no|without|nil)\s+(?:fits?|seizures?)\b|(?:fits?|daura|valippu)\s+(?:nahi|illa|ledu)|दौरा\s+नहीं|ಫಿಟ್ಸ್\s*ಇಲ್ಲ|ಮೂರ್ಛೆ\s*ಇಲ್ಲ|வலிப்பு\s*இல்லை|ఫిట్స్\s*లేవు)/iu,
  },
  {
    label: 'Heavy bleeding / PPH',
    rx: /(?:\b(?:heavy\s+bleeding|severe\s+bleeding|vaginal\s+bleeding|bleeding|pph|aph|h(?:a)?emorrhage|khoon|raktasrav(?:a|am)?|raktsrav|rakthasravam|uthirapokku|ratthapokku)\b|खून|रक्तस्राव|ब्लीडिंग|ರಕ್ತಸ್ರಾವ|ಬ್ಲೀಡಿಂಗ್|ரத்தப்போக்கு|இரத்தப்போக்கு|உதிரப்போக்கு|రక్తస్రావం|బ్లీడింగ్)/iu,
    negated:
      /(?:\b(?:no|without|nil)\s+(?:active\s+)?bleeding\b|bleeding\s+(?:nahi|illa|ledu)|khoon\s+nahi|raktasrava\s+illa|खून\s+नहीं|ರಕ್ತಸ್ರಾವ\s*ಇಲ್ಲ|ரத்தப்போக்கு\s*இல்லை|உதிரப்போக்கு\s*இல்லை|రక్తస్రావం\s*లేదు)/iu,
  },
  {
    label: 'Obstructed / prolonged labour',
    rx: /(?:\b(?:obstructed\s+labou?r|prolonged\s+labou?r|fetal\s+distress|cord\s+prolapse|meconium|prom|water\s+broke|pani\s+chhoot|neeru\s+odedide|panikudam|ummaneeru|leaking\s+pv|breech)\b|पानी\s+छूट|ದೀರ್ಘಕಾಲದ\s*ಹೆರಿಗೆ|ನೀರು\s*ಒಡೆದಿದೆ|நீண்ட\s*பிரசவ|பனிக்குடம்\s*உடைந்தது|దీర్ఘకాల\s*ప్రసవ|ఉమ్మనీరు)/iu,
  },
  {
    label: 'Labour pain',
    rx: /(?:\b(?:labou?r\s*pain|delivery\s*pain|prasav(?:a)?\s*(?:peeda|vali|noppi)|herige\s*novu|puriti\s*noppulu|labou?r|dard|contractions?)\b|प्रसव\s*पीड़ा|लेबर\s*पेन|दर्द|ಹೆರಿಗೆ\s*ನೋವು|ನೋವು|பிரசவ\s*வலி|வலி|ప్రసవ\s*నొప్పి|పురిటి\s*నొప్పులు|నొప్పులు)/iu,
  },
  {
    label: 'Breathlessness',
    rx: /(?:\b(?:breathless(?:ness)?|shortness\s+of\s+breath|difficulty\s+breathing|dyspno?ea|saans\s*(?:phool|nahi|lena|ki\s+dikkat)?|usiratada\s*tondare|moochu\s*thinara?l|oopiri)\b|सांस|साँस|दम\s+फूल|ಉಸಿರಾಟದ\s*ತೊಂದರೆ|ಉಸಿರು\s*ಕಟ್ಟುತ್ತಿದೆ|மூச்சுத்\s*திணறல்|மூச்சு\s*விட\s*சிரமம்|ఊపిరి\s*ఆడకపోవడం|శ్వాస\s*ఇబ్బంది)/iu,
  },
  {
    label: 'Severe hypertension / headache',
    rx: /(?:\b(?:high\s+bp|severe\s+headache|headache|blurred\s+vision|pre-?eclampsia|sar\s*dard|talenovu|thalaivali|talanoppi|dhundhla)\b|सिर\s*दर्द|सिरदर्द|हाई\s*बीपी|ತಲೆನೋವು|ತೀವ್ರ\s*ತಲೆನೋವು|ದೃಷ್ಟಿ\s*ಮಂಜು|தலைவலி|கடுமையான\s*தலைவலி|பார்வை\s*மங்கல்|తలనొప్పి|చూపు\s*మసక)/iu,
  },
  {
    label: 'High fever / sepsis',
    rx: /(?:\b(?:high\s+fever|fever|bukhar|bukhaar|sepsis|jwara|jwaram|kaichal)\b|बुखार|ಜ್ವರ|காய்ச்சல்|జ్వరం)/iu,
  },
  {
    label: 'Unconscious / altered sensorium',
    rx: /(?:\b(?:unconscious|behosh|drowsy|altered|prajne\s*tappide|mayakkam|spruha\s*tappindi)\b|बेहोश|ಪ್ರಜ್ಞೆ\s*ತಪ್ಪಿದೆ|ಮೂರ್ಛೆ\s*ಹೋಗಿದ್ದಾರೆ|மயக்கம்|சுயநினைவு\s*இல்லை|స్పృహ\s*తప్పింది)/iu,
  },
];

function extractChiefComplaint(text: string, contextField: string | null): string | null {
  const hits: string[] = [];
  for (const rule of COMPLAINT_RULES) {
    if (rule.rx.test(text) && !(rule.negated && rule.negated.test(text))) {
      hits.push(rule.label);
    }
  }
  if (hits.length > 0) {
    return hits.join(', ');
  }

  // Fallback for explicit free-text complaint labels in any of the 6 languages
  const explicit = text.match(
    /(?:chief\s+complaint|complaint\s+is|presenting\s+with|takleef|समस्या|तकलीफ|ಮುಖ್ಯ\s+ತೊಂದರೆ|ಸಮಸ್ಯೆ|முக்கிய\s+பிரச்சனை|பிரச்சனை|ప్రధాన\s+సమస్య|సమస్య)\s*[:\-]?\s*([^.,;\n]{4,80})/iu
  );
  if (explicit && explicit[1]) {
    return explicit[1].trim();
  }

  if (contextField === 'chiefComplaint') {
    const cleaned = text.trim();
    if (cleaned.length >= 3) return cleaned;
  }
  return null;
}

function extractOnsetTime(text: string): string | null {
  const patterns: RegExp[] = [
    /\b(\d+\s*(?:hours?|hrs?|ghante|ghanta|gante|mani\s*neram|gantalu|minutes?|mins?|min|nimisha|nimidam|nimishalu|days?|din|dina|naal|rojulu)\s*(?:ago|se|pehle|pahle|back|inda|irundhu|nundi)?)\b/iu,
    /(\d+\s*(?:घंटे|मिनट|दिन|ಗಂಟೆ(?:ಗಳಿಂದ)?|ನಿಮಿಷ(?:ಗಳಿಂದ)?|ದಿನ(?:ಗಳಿಂದ)?|மணி\s*நேரமாக|நிமிடமாக|நாட்களாக|గంటల\s*నుండి|నిమిషాల\s*నుండి|రోజుల\s*నుండి)\s*(?:से|पहले|ಹಿಂದೆ)?)/iu,
    /\b(since\s+(?:morning|last\s+night|night|yesterday|evening)|subah\s+se|raat\s+se|kal\s+se|belagge\s+inda|kaalai\s+irundhu|udayam\s+nundi)\b/iu,
    /(सुबह\s+से|रात\s+से|कल\s+से|शाम\s+से|ಬೆಳಿಗ್ಗೆಯಿಂದ|ರಾತ್ರಿಯಿಂದ|ನಿನ್ನೆಯಿಂದ|காலை\s*முதல்|இரவு\s*முதல்|உదయం\s*నుండి|ఉదయం\s*నుండి|రాత్రి\s*నుండి)/iu,
  ];
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m && m[1]) return m[1].trim();
  }
  return null;
}

const TREATMENT_RULES: Array<{ name: string; rx: RegExp; negated?: RegExp }> = [
  {
    name: 'MgSO4',
    rx: /(?:\b(?:mgso4|mg\s*so\s*4|mag(?:nesium)?\s*sul(?:ph|f)[ae]te?|magsulf)\b|मैग्नीशियम\s*सल्फेट|एमजीएसओ4|ಮೆಗ್ನೀಸಿಯಮ್\s*ಸಲ್ಫೇಟ್|ಎಂಜಿಎಸ್ಒ4|மெக்னீசியம்\s*சல்பேட்|మెగ్నీషియం\s*సల్ఫేట్)/iu,
    negated:
      /(?:mgso4|magnesium|ಮೆಗ್ನೀಸಿಯಮ್|மெக்னீசியம்|మెగ్నీషియం)\s+(?:nahi|not\s+given|chahiye|needed|stock|ಕೊಟ್ಟಿಲ್ಲ|கொடுக்கவில்லை|ఇవ్వలేదు)/iu,
  },
  {
    name: 'Oxytocin',
    rx: /(?:\b(?:ox[iy]\s*t[oa]c[iy]n|pitocin|syntocinon)\b|ऑक्सीटोसिन|ಆಕ್ಸಿಟೋಸಿನ್|ஆக்சிடோசின்|ஆக்ஸிடோசின்|ఆక్సిటోసిన్)/iu,
  },
  {
    name: 'Labetalol',
    rx: /(?:\b(?:l[ae]b[ei]t[aeo]\s*l[oa]l)\b|लाबेटालोल|ಲಬೆಟಾಲಾಲ್|ಲ್ಯಾಬೆಟಲಾಲ್|லபெடலால்|లబెటలాల్)/iu,
  },
  {
    name: 'Nifedipine',
    rx: /(?:\b(?:n[iey]f[aeiy]d[aeiy]p[iey]ne?|depin)\b|निफेडिपिन|ನಿಫೆಡಿಪಿನ್|நிஃபெடிபைன்|நிபெடிபைன்|నిఫెడిపిన్)/iu,
  },
  {
    name: 'IV fluids',
    rx: /(?:\b(?:(?:ivf?|i\.?\s*v\.?|n\.?i\.?v\.?)\s*fluids?|ivf?\s*drip|iv\s*line|ringer\s*lactate|normal\s*saline|rl\s+drip|ns\s+drip|drip\s+(?:lagaya|started|diya|chalu)|saline)\b|आईवी\s*फ्लूइड|ड्रिप|सलाइन|ಐವಿ\s*ಫ್ಲೂಯಿಡ್ಸ್?|ಡ್ರಿಪ್|ಗ್ಲುಕೋಸ್|ಸಲೈನ್|ஐவி\s*திரவம்|டிரிப்|சலைன்|குளுக்கோஸ்|ఐవి\s*ఫ్లూయిడ్స్?|డ్రిప్|సెలైన్|గ్లూకోజ్)/iu,
  },
  {
    name: 'Misoprostol',
    rx: /(?:\b(?:m[iy]s[oa]\s*pr[oa]st[oa]l)\b|मिसोप्रोस्टोल|ಮಿಸೋಪ್ರೊಸ್ಟಾಲ್|மிசோப்ரோஸ்டால்|మిసోప్రోస్టాల్)/iu,
  },
  {
    name: 'Tranexamic acid',
    rx: /(?:\b(?:tranexamic(?:\s+acid)?|txa)\b|ಟ್ರಾನೆಕ್ಸಾಮಿಕ್|டிரானெக்சாமிக்|ట్రానెక్సామిక్)/iu,
  },
  {
    name: 'Antibiotics',
    rx: /(?:\b(?:antibiotics?|anti\s*biotics?|ceftriaxone|ampicillin|metronidazole)\b|एंटीबायोटिक|ಆಂಟಿಬಯೋಟಿಕ್ಸ್?|ಆಂಟಿಬಯೋಟಿಕ್|ஆன்டிபயாடிக்|యాంటీబయాటిక్స్?)/iu,
  },
  {
    name: 'Oxygen',
    rx: /(?:\b(?:on\s+oxygen|oxygen\s+(?:diya|started|given|lagaya|mask|chalu|support)|o2\s+(?:started|given|mask|support))\b|ऑक्सीजन\s+(?:दिया|लगाया|चालू)|ಆಕ್ಸಿಜನ್\s*(?:ಕೊಟ್ಟಿದ್ದೇವೆ|ಹಾಕಲಾಗಿದೆ|ನೀಡಲಾಗಿದೆ)|ஆக்சிஜன்\s*(?:கொடுக்கப்பட்டது|வைக்கப்பட்டுள்ளது)|ఆక్సిజన్\s*(?:ఇచ్చాము|పెట్టాము))/iu,
  },
  {
    name: 'Dexamethasone',
    rx: /(?:\b(?:dexamethasone|betamethasone)\b|ಡೆಕ್ಸಾಮೆಥಾಸೋನ್|டெக்சாமெதாசோன்|డెక్సామెథాసోన్)/iu,
  },
  {
    name: 'Foley catheter',
    rx: /(?:\b(?:catheter|foley(?:'s)?)\b|ಕ್ಯಾಥೆಟರ್|கத்தீட்டர்|కాథెటర్)/iu,
  },
];

function extractTreatmentGiven(text: string, contextField: string | null): string[] {
  const found: string[] = [];
  for (const rule of TREATMENT_RULES) {
    if (rule.rx.test(text) && !(rule.negated && rule.negated.test(text))) {
      found.push(rule.name);
    }
  }
  if (found.length === 0 && contextField === 'treatmentGiven') {
    const cleaned = text.trim();
    if (
      cleaned.length >= 2 &&
      !/^(?:none|nothing|kuch\s+nahi|nahi|ಏನೂ\s*ಇಲ್ಲ|எதுவும்\s*இல்லை|ఏమీ\s*లేదు)$/iu.test(cleaned)
    ) {
      found.push(cleaned);
    }
  }
  return [...new Set(found)];
}

const SERVICE_RULES: Array<{ id: string; rx: RegExp }> = [
  {
    id: 'emergency_csection',
    rx: /(?:\b(?:c-?\s*section|csection|caesarean|cesarean|operation|lscs|lscc|emergency\s+ot|surgery)\b|सिजेरियन|सी-?सेक्शन|ऑपरेशन|ಸಿ-?\s*ಸೆಕ್ಷನ್|ಸಿಸೇರಿಯನ್|ಆಪರೇಷನ್|ಶಸ್ತ್ರಚಿಕಿತ್ಸೆ|சி-?\s*செக்ஷன்|சிசேரியன்|அறுவை\s*சிகிச்சை|ஆபரேஷன்|సి-?\s*సెక్షన్|సిజేరియన్|ఆపరేషన్|శస్త్రచికిత్స)/iu,
  },
  {
    id: 'blood_bank',
    rx: /(?:\b(?:blood\s*bank|blood\s+(?:chahiye|needed|required|transfusion|units?|beku|thevai|kavali)|prbc|ffp|khoon\s+(?:chahiye|ki\s+zaroorat)|rakta\s+beku|rattham\s+thevai|raktham\s+kavali)\b|ब्लड\s*बैंक|ब्लड\s*चाहिए|खून\s*(?:की\s*जरूरत|चाहिए)|ಬ್ಲಡ್\s*ಬ್ಯಾಂಕ್|ರಕ್ತ\s*ಬೇಕು|ರಕ್ತ\s*ನಿಧಿ|இரத்த\s*வங்கி|ரத்த\s*வங்கி|பிளட்\s*பேங்க்|ரத்தம்\s*தேவை|బ్లడ్\s*బ్యాంక్|రక్తం\s*కావాలి|రక్త\s*నిధి)/iu,
  },
  {
    id: 'nicu',
    rx: /(?:\b(?:nicu|baby\s+icu|newborn\s+icu|neonatal)\b|एनआईसीयू|ಎನ್ಐಸಿಯು|ನವಜಾತ\s*ಶಿಶು|என்ஐசியு|பச்சிளம்\s*குழந்தை|ఎన్ఐసియు|నవజాత\s*శిశు)/iu,
  },
  {
    id: 'icu',
    rx: /(?:(?<!n)\bicu\b|\bintensive\s+care\b|(?<!एन)आईसीयू|(?<!ಎನ್)ಐಸಿಯು|ತುರ್ತು\s*ಚಿಕಿತ್ಸಾ\s*ಘಟಕ|(?<!என்)ஐசியு|தீவிர\s*சிகிச்சை|(?<!ఎన్)ఐసియు|అత్యవసర\s*చికిత్స)/iu,
  },
  {
    id: 'ventilator',
    rx: /(?:\b(?:ventilator|vent\s+support|intubat(?:e|ion))\b|वेंटिलेटर|ವೆಂಟಿಲೇಟರ್|ಕೃತಕ\s*ಉಸಿರಾಟ|வென்டிலேட்டர்|செயற்கை\s*சுவாசம்|వెంటిలేటర్)/iu,
  },
  {
    id: 'obstetrician',
    rx: /(?:\b(?:obstetrician|gyn(?:a)?ecologist|ob-?gyn|lady\s+doctor|gynac|maternity\s+specialist)\b|प्रसूति\s*(?:रोग)?\s*विशेषज्ञ|गायनेकोलॉजिस्ट|ಹೆರಿಗೆ\s*ತಜ್ಞರು|ಸ್ತ್ರೀರೋಗ\s*ತಜ್ಞರು|ಗೈನಕಾಲಜಿಸ್ಟ್|மகப்பேறு\s*மருத்துவர்|கைனகாலஜிஸ்ட்|ప్రసూతి\s*వైద్యులు|గైనకాలజిస్ట్)/iu,
  },
  {
    id: 'anaesthetist',
    rx: /(?:\b(?:an(?:a)?esthetist|an(?:a)?esthesia)\b|एनेस्थेटिस्ट|ಅರಿವಳಿಕೆ\s*ತಜ್ಞರು|ಅನೆಸ್ಥೆಟಿಸ್ಟ್|மயக்க\s*மருந்து\s*நிபுணர்|మత్తు\s*వైద్యులు|అనస్థీషియా)/iu,
  },
  {
    id: 'mgso4_stock',
    rx: /(?:\b(?:mgso4\s+(?:chahiye|needed|stock|beku|thevai|kavali)|magnesium\s+(?:chahiye|needed|stock))\b)/iu,
  },
];

function extractServiceNeeded(text: string, contextField: string | null = null): string[] {
  const found: string[] = [];
  for (const rule of SERVICE_RULES) {
    if (rule.rx.test(text)) {
      found.push(rule.id);
    }
  }
  if (!found.includes('blood_bank') && /\bneed(?:s|ed)?\s+blood\b/i.test(text)) {
    found.push('blood_bank');
  }
  if (found.length === 0 && contextField === 'serviceNeeded') {
    if (/\b(?:maternity|delivery|obstetric)\b/i.test(text)) {
      found.push('obstetrician');
    }
  }
  return [...new Set(found)];
}

function extractScheme(text: string): string | null {
  if (
    /(?:\b(?:pm-?\s*jay|ayushman(?:\s+bharat)?|golden\s+card|abha)\b|आयुष्मान|पीएमजेएवाई|ಆಯುಷ್ಮಾನ್|ಪಿಎಂಜೆಎವೈ|ஆயுஷ்மான்|ఆయుష్మాన్)/iu.test(
      text
    )
  ) {
    return 'PMJAY';
  }
  if (
    /(?:\b(?:state\s+scheme|jsy|jssk|janani\s+suraksha|aarogyasri|arogyasri|arogya\s+karnataka|cmchistn|yeshasvini|bpl|govt\s+scheme)\b|सरकारी\s+योजना|जननी\s+सुरक्षा|ಆರೋಗ್ಯ\s*ಕರ್ನಾಟಕ|ಯಶಸ್ವಿನಿ|ಬಿಪಿಎಲ್|ಸರ್ಕಾರಿ\s*ಯೋಜನೆ|முதலமைச்சர்\s*காப்பீடு|அரசு\s*திட்டம்|ఆరోగ్యశ్రీ|ప్రభుత్వ\s*పథకం)/iu.test(
      text
    )
  ) {
    return 'state scheme';
  }
  if (/(?:\b(?:cash|self\s*pay)\b|कैश|ನಗದು|ಕ್ಯಾಶ್|ரொக்கம்|నగదు|క్యాష్)/iu.test(text)) {
    return 'cash';
  }
  return null;
}

function extractCallback(text: string): string | null {
  // 1. Spaced or contiguous 10-digit Indian mobile number (+91 optional): e.g. 9845012345, 98450 12345, 984 501 2345
  const indianMobile = text.match(
    /(?:\+91[\s-]?)?\b([6-9]\d{4}[\s-]?\d{5}|[6-9]\d{2}[\s-]?\d{3}[\s-]?\d{4})\b/
  );
  if (indianMobile && indianMobile[1]) {
    return indianMobile[1].replace(/[^\d]/g, '');
  }

  // 2. Explicit phone/contact label in any of the 6 languages
  const labeled = text.match(
    /(?:callback|phone|mobile|contact|संपर्क|फोन|नंबर|ಫೋನ್|ಮೊಬೈಲ್|ಸಂಪರ್ಕ|தொலைபேசி|போன்|கைபேசி|ఫోన్|మొబైల్|సంప్రదించండి)\s*(?:no|number|:|-)?\s*(\+?[\d\s-]{8,15})/iu
  );
  if (!labeled) return null;
  const digits = labeled[1].replace(/[^\d+]/g, '');
  return digits.length >= 8 ? digits : null;
}

function extractTransport(text: string): string | null {
  if (
    /(?:\b108\s*(?:ambulance|van|service)?\b(?!\s*(?:bpm|%|mmhg|°)))(?=.*(?:ambulance|एम्बुलेंस|ಆಂಬ್ಯುಲೆನ್ಸ್|ஆம்புலன்ஸ்|అంబులెన్స్))|(?:\b(?:ambulance|एम्बुलेंस|ಆಂಬ್ಯುಲೆನ್ಸ್|ஆம்புலன்ஸ்|అంబులెన్స్)\s*108\b)/iu.test(
      text
    )
  ) {
    return '108 ambulance';
  }
  if (
    /(?:\b102\s*(?:ambulance|van|service)?\b(?!\s*(?:bpm|%|mmhg|°)))(?=.*(?:ambulance|एम्बुलेंस|ಆಂಬ್ಯುಲೆನ್ಸ್|ஆம்புலன்ஸ்|అంబులెన్స్))|(?:\b(?:ambulance|एम्बुलेंस|ಆಂಬ್ಯುಲೆನ್ಸ್|ஆம்புலன்ஸ்|అంబులెన్స్)\s*102\b)/iu.test(
      text
    )
  ) {
    return '102 ambulance';
  }
  if (/(?:\bambulance\b|एम्बुलेंस|ಆಂಬ್ಯುಲೆನ್ಸ್|ಆಂಬುಲೆನ್ಸ್|ஆம்புலன்ஸ்|అంబులెన్స్)/iu.test(text)) {
    return 'Ambulance';
  }
  if (/(?:\bauto\b|rickshaw|ऑटो|ಆಟೋ|ஆட்டோ|ఆటో)/iu.test(text)) return 'Auto-rickshaw';
  if (
    /(?:\bprivate\s*(?:car|vehicle|jeep|van)|own\s+vehicle\b|ಸ್ವಂತ\s*ವಾಹನ|சொந்த\s*வாகனம்|సొంత\s*వాహనం)/iu.test(
      text
    )
  ) {
    return 'Private vehicle';
  }
  return null;
}

function extractReason(
  text: string,
  chiefComplaint: string | null,
  serviceNeeded: string[]
): string | null {
  const explicit = text.match(
    /(?:refer(?:ring|red)?\s+for|need(?:s|ed)?\s+for|because\s+of|reason\s*[:\-])\s*([^.\n]{5,90})/i
  );
  if (explicit && explicit[1]) {
    return explicit[1].trim();
  }
  if (chiefComplaint && serviceNeeded.length > 0) {
    return `${chiefComplaint} requiring ${serviceNeeded.join(', ')}`;
  }
  return null;
}

function runSingleTextRules(normalizedText: string, contextField: string | null): ReferralFields {
  const extracted = createEmptyFields();
  if (!normalizedText) return extracted;

  extracted.patientName = extractPatientName(normalizedText, contextField);
  extracted.age = extractAge(normalizedText, contextField);
  extracted.sex = extractSex(normalizedText);
  extracted.gestationWeeks = extractGestationWeeks(normalizedText);
  extracted.vitals = extractVitals(normalizedText, contextField);
  extracted.chiefComplaint = extractChiefComplaint(normalizedText, contextField);
  extracted.onsetTime = extractOnsetTime(normalizedText);
  extracted.treatmentGiven = extractTreatmentGiven(normalizedText, contextField);
  extracted.serviceNeeded = extractServiceNeeded(normalizedText, contextField);
  extracted.scheme = extractScheme(normalizedText);
  extracted.callback = extractCallback(normalizedText);
  extracted.transport = extractTransport(normalizedText);
  extracted.reason = extractReason(
    normalizedText,
    extracted.chiefComplaint,
    extracted.serviceNeeded
  );
  return extracted;
}

export function extractWithRules({
  transcript = '',
  language = 'hi',
  existingFields = null,
  contextField = null,
}: ExtractParams): ExtractResult {
  const normalizedPrimary = normalizeClinicalMultilingualText(String(transcript || ''));
  const combinedExtracted = runSingleTextRules(normalizedPrimary, contextField);

  const merged = mergeFields(existingFields, combinedExtracted);
  const urgencySuggestion = suggestUrgency(merged, normalizedPrimary);
  if (!merged.urgency) {
    merged.urgency = urgencySuggestion.level;
  }
  const missingCritical = getMissingCritical(merged);

  return {
    fields: merged,
    missingCritical,
    urgencySuggestion,
    mode: 'rules',
    language,
  };
}

export async function extractReferralFields({
  transcript = '',
  language = 'hi',
  existingFields = null,
  contextField = null,
}: ExtractParams): Promise<ExtractResult> {
  return extractWithRules({
    transcript,
    language,
    existingFields,
    contextField,
  });
}
