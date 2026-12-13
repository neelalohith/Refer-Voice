import { LanguageCode, ReferralFields, UrgencyLevel, UrgencySuggestion } from './types';

export interface AiTriageConfig {
  configured: boolean;
  provider: 'groq-llm' | 'custom-llm' | 'fallback';
  apiUrl: string;
  apiKey: string | null;
  model: string;
}

const DEFAULT_GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_LLM_MODEL = 'openai/gpt-oss-120b';
const GROQ_FALLBACK_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];

const ALLOWED_SERVICES = new Set([
  'emergency_csection',
  'blood_bank',
  'nicu',
  'icu',
  'ventilator',
  'obstetrician',
  'anaesthetist',
  'mgso4_stock',
]);

function nonPlaceholderEnv(value: string | undefined): string | null {
  const trimmed = (value || '').trim();
  if (!trimmed || /^your_/i.test(trimmed)) return null;
  return trimmed;
}

export function getAiTriageConfig(): AiTriageConfig {
  const customUrl = nonPlaceholderEnv(process.env.LLM_API_URL);
  const apiKey = nonPlaceholderEnv(process.env.GROQ_API_KEY);
  const model = nonPlaceholderEnv(process.env.LLM_MODEL) || DEFAULT_GROQ_LLM_MODEL;
  const isGroqUrl = !customUrl || /api\.groq\.com/i.test(customUrl);

  if (customUrl && !isGroqUrl) {
    return {
      configured: true,
      provider: 'custom-llm',
      apiUrl: customUrl,
      apiKey,
      model,
    };
  }

  if (apiKey) {
    return {
      configured: true,
      provider: 'groq-llm',
      apiUrl: customUrl || DEFAULT_GROQ_CHAT_URL,
      apiKey,
      model,
    };
  }

  return {
    configured: false,
    provider: 'fallback',
    apiUrl: customUrl || DEFAULT_GROQ_CHAT_URL,
    apiKey: null,
    model,
  };
}

const AI_TRIAGE_SYSTEM_PROMPT = `You are a clinical SBAR extraction and acuity triage engine for emergency and specialist hospital referrals across all patient types in India (general medicine, trauma, cardiac, surgical, pediatric, and obstetric).
Input transcripts may be in Hindi, Hinglish, Kannada, Tamil, Telugu, or English (including mixed scripts and voice ASR artifacts).

Your job has TWO parts:
1. EXTRACT structured SBAR referral fields from the transcript (merging with existingFields if provided).
   - NEVER invent or guess values that were not mentioned. Use null for missing scalars and [] for missing arrays.
   - Translate chiefComplaint and reason into concise clinical English while keeping patientName faithful.
   - Respect negations (e.g. "no bleeding", "MgSO4 not given" must NOT be extracted as present).
   - Map serviceNeeded ONLY to these exact IDs: ["emergency_csection", "blood_bank", "nicu", "icu", "ventilator", "obstetrician", "anaesthetist", "mgso4_stock"].
   - Normalize scheme to "PMJAY", "state scheme", or "cash" when mentioned (e.g. Ayushman Bharat -> "PMJAY", Aarogyasri/JSY/JSSK -> "state scheme").
   - Extract callback as a 10-digit Indian mobile number if spoken (do NOT confuse 108/102 ambulance numbers with callback phone).
2. CATEGORIZE clinical severity ("RED", "AMBER", or "GREEN") holistically based on ALL extracted fields (vitals, gestation, symptoms, stabilization given, required services, and maternal/fetal risk):
   - RED: Immediate life-threatening obstetric/maternal emergency requiring resuscitation or immediate surgical/ICU intervention (e.g., severe hypertension/preeclampsia, eclampsia/convulsions, heavy bleeding/PPH, hypoxia, shock, fetal distress, unstable vitals).
   - AMBER: Urgent specialist evaluation or timely transfer needed (e.g., moderate hypertension, active/obstructed/prolonged labour, PROM, maternal fever/tachycardia, prior C-section in labour, high-risk pregnancy needing specialist care).
   - GREEN: Clinically stable transfer for routine specialist review without acute distress or red-flag vitals.
   - Provide a concise 1-sentence clinical rationale in urgencySuggestion.reason citing the specific findings from the filled fields.

Return ONLY valid JSON matching this exact schema:
{
  "fields": {
    "patientName": string | null,
    "age": number | null,
    "sex": "F" | "M" | "O" | null,
    "gestationWeeks": number | null,
    "chiefComplaint": string | null,
    "onsetTime": string | null,
    "vitals": {
      "bpSys": number | null,
      "bpDia": number | null,
      "pulse": number | null,
      "spo2": number | null,
      "temp": number | null
    },
    "treatmentGiven": string[],
    "reason": string | null,
    "serviceNeeded": string[],
    "urgency": "RED" | "AMBER" | "GREEN" | null,
    "scheme": string | null,
    "callback": string | null,
    "transport": string | null
  },
  "urgencySuggestion": {
    "level": "RED" | "AMBER" | "GREEN",
    "reason": string
  }
}`;

function safeNum(v: unknown, min: number, max: number): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) return v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.trim());
    if (Number.isFinite(n) && n >= min && n <= max) return n;
  }
  return null;
}

function safeStr(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s : null;
}

function safeUrgency(v: unknown): UrgencyLevel | null {
  if (v === 'RED' || v === 'AMBER' || v === 'GREEN') return v;
  if (typeof v === 'string') {
    const u = v.trim().toUpperCase();
    if (u === 'RED' || u === 'AMBER' || u === 'GREEN') return u;
  }
  return null;
}

export function sanitizeAiTriagePayload(raw: unknown): {
  fields: Partial<ReferralFields>;
  urgencySuggestion: UrgencySuggestion | null;
} {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const f = (obj.fields && typeof obj.fields === 'object' ? obj.fields : obj) as Record<
    string,
    unknown
  >;
  const v = (f.vitals && typeof f.vitals === 'object' ? f.vitals : {}) as Record<string, unknown>;

  const rawServices = Array.isArray(f.serviceNeeded) ? f.serviceNeeded : [];
  const serviceNeeded = [
    ...new Set(
      rawServices
        .map((s) => String(s || '').trim().toLowerCase())
        .filter((s) => ALLOWED_SERVICES.has(s))
    ),
  ];

  const rawTreatments = Array.isArray(f.treatmentGiven) ? f.treatmentGiven : [];
  const treatmentGiven = [
    ...new Set(
      rawTreatments
        .map((t) => (typeof t === 'string' ? t.trim() : ''))
        .filter(Boolean)
    ),
  ];

  const sexRaw = typeof f.sex === 'string' ? f.sex.trim().toUpperCase() : null;
  const sex = sexRaw === 'F' || sexRaw === 'M' || sexRaw === 'O' ? sexRaw : null;

  const suggRaw = (
    obj.urgencySuggestion && typeof obj.urgencySuggestion === 'object'
      ? obj.urgencySuggestion
      : null
  ) as Record<string, unknown> | null;
  const suggLevel = safeUrgency(suggRaw?.level) || safeUrgency(f.urgency);
  const suggReason = safeStr(suggRaw?.reason);

  const urgencySuggestion: UrgencySuggestion | null = suggLevel
    ? {
        level: suggLevel,
        reason:
          suggReason ||
          `AI clinical triage categorized this case as ${suggLevel} based on extracted vitals and presentation.`,
        missingCritical: [],
      }
    : null;

  const fields: Partial<ReferralFields> = {
    patientName: safeStr(f.patientName),
    age: safeNum(f.age, 1, 110),
    sex,
    gestationWeeks: safeNum(f.gestationWeeks, 4, 45),
    chiefComplaint: safeStr(f.chiefComplaint),
    onsetTime: safeStr(f.onsetTime),
    vitals: {
      bpSys: safeNum(v.bpSys, 50, 280),
      bpDia: safeNum(v.bpDia, 25, 180),
      pulse: safeNum(v.pulse, 30, 240),
      spo2: safeNum(v.spo2, 40, 100),
      temp: safeNum(v.temp, 30, 108),
    },
    treatmentGiven,
    reason: safeStr(f.reason),
    serviceNeeded,
    urgency: safeUrgency(f.urgency) || suggLevel,
    scheme: safeStr(f.scheme),
    callback: safeStr(f.callback),
    transport: safeStr(f.transport),
  };

  return { fields, urgencySuggestion };
}

export async function extractAndTriageWithAi({
  transcript,
  language,
  existingFields = null,
  contextField = null,
}: {
  transcript: string;
  language: LanguageCode | string;
  existingFields?: Partial<ReferralFields> | null;
  contextField?: string | null;
}): Promise<{
  fields: Partial<ReferralFields>;
  urgencySuggestion: UrgencySuggestion | null;
  model: string;
  provider: AiTriageConfig['provider'];
}> {
  const cfg = getAiTriageConfig();
  if (!cfg.configured) {
    throw new Error('AI triage API key not configured');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.apiKey) {
    headers.Authorization = `Bearer ${cfg.apiKey}`;
  }

  const candidateModels =
    cfg.provider === 'groq-llm'
      ? [...new Set([cfg.model, ...GROQ_FALLBACK_MODELS])]
      : [cfg.model];

  let lastError: Error | null = null;

  for (const modelName of candidateModels) {
    try {
      const res = await fetch(cfg.apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelName,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: AI_TRIAGE_SYSTEM_PROMPT },
            {
              role: 'user',
              content: JSON.stringify({
                language,
                contextField: contextField || null,
                existingFields: existingFields || null,
                transcript,
              }),
            },
          ],
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = new Error(
          `AI triage HTTP ${res.status} (${modelName})${errText ? `: ${errText.slice(0, 160)}` : ''}`
        );
        if (res.status === 404 || res.status === 429 || res.status >= 500) {
          continue;
        }
        throw lastError;
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = data?.choices?.[0]?.message?.content;
      if (!rawContent) {
        lastError = new Error(`Empty AI triage response (${modelName})`);
        continue;
      }

      const cleaned = rawContent
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '');
      const parsed = JSON.parse(cleaned) as unknown;
      const sanitized = sanitizeAiTriagePayload(parsed);

      return {
        ...sanitized,
        model: modelName,
        provider: cfg.provider,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('AI triage failed for all candidate models');
}
