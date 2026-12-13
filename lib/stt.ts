import { LanguageCode } from './types';

export interface SttConfig {
  configured: boolean;
  provider: 'groq-whisper' | 'custom-whisper' | 'browser';
  apiUrl: string;
  apiKey: string | null;
  model: string;
}

const DEFAULT_GROQ_STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const DEFAULT_GROQ_STT_MODEL = 'whisper-large-v3-turbo';

function nonPlaceholderEnv(value: string | undefined): string | null {
  const trimmed = (value || '').trim();
  if (!trimmed || /^your_/i.test(trimmed)) return null;
  return trimmed;
}

export function getSttConfig(): SttConfig {
  const customUrl = nonPlaceholderEnv(process.env.STT_API_URL);
  const apiKey = nonPlaceholderEnv(process.env.GROQ_API_KEY);
  const model = nonPlaceholderEnv(process.env.STT_MODEL) || DEFAULT_GROQ_STT_MODEL;
  const isGroqUrl = !customUrl || /api\.groq\.com/i.test(customUrl);

  if (customUrl && !isGroqUrl) {
    return {
      configured: true,
      provider: 'custom-whisper',
      apiUrl: customUrl,
      apiKey,
      model,
    };
  }

  if (apiKey) {
    return {
      configured: true,
      provider: 'groq-whisper',
      apiUrl: customUrl || DEFAULT_GROQ_STT_URL,
      apiKey,
      model,
    };
  }

  return {
    configured: false,
    provider: 'browser',
    apiUrl: customUrl || DEFAULT_GROQ_STT_URL,
    apiKey: null,
    model,
  };
}

/**
 * Maps ReferVoice language codes to ISO-639-1 codes accepted by Whisper Large v3.
 * Returns undefined for Hinglish so Whisper auto-detects mixed Hindi + English speech.
 */
export function mapLanguageToWhisperIso(language?: string | null): string | undefined {
  const code = (language || '').trim().toLowerCase() as LanguageCode | '';
  if (code === 'hi' || code === 'en' || code === 'kn' || code === 'ta' || code === 'te') {
    return code;
  }
  return undefined;
}

function getClinicalPrompt(mode: 'referral' | 'outcome'): string {
  if (mode === 'outcome') {
    return 'Clinical hospital outcome note: admitted, labour ward, emergency C-section, normal vaginal delivery, live baby, NICU, ICU, PRBC transfused, MgSO4, labetalol, nifedipine, BP, SpO2, postnatal ward, stable, discharged.';
  }
  return 'Multilingual obstetric clinical referral note: patient name, age, weeks pregnant, severe headache, blurred vision, convulsions, eclampsia, heavy bleeding, PPH, labour pain, BP, pulse, SpO2, temperature, MgSO4, magnesium sulfate, nifedipine, labetalol, oxytocin, IV fluids, obstetrician, emergency C-section, blood bank, NICU, ICU, ventilator, 108 ambulance, PMJAY, state scheme.';
}

function extensionForMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  return 'webm';
}

export interface TranscribeAudioResult {
  transcript: string;
  detectedLanguage: string | null;
  model: string;
  provider: SttConfig['provider'];
}

export async function transcribeAudioWithExternalStt({
  audioBuffer,
  mimeType = 'audio/webm',
  language,
  mode = 'referral',
}: {
  audioBuffer: Buffer;
  mimeType?: string;
  language?: string | null;
  mode?: 'referral' | 'outcome';
}): Promise<TranscribeAudioResult> {
  const cfg = getSttConfig();
  if (!cfg.configured) {
    throw new Error('STT API key not configured');
  }

  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
  const ext = extensionForMime(cleanMime);
  const form = new FormData();
  const audioBytes = new Uint8Array(audioBuffer);
  form.append('file', new Blob([audioBytes], { type: cleanMime }), `recording.${ext}`);
  form.append('model', cfg.model);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  form.append('prompt', getClinicalPrompt(mode));

  const isoLang = mapLanguageToWhisperIso(language);
  if (isoLang) {
    form.append('language', isoLang);
  }

  const headers: Record<string, string> = {};
  if (cfg.apiKey) {
    headers.Authorization = `Bearer ${cfg.apiKey}`;
  }

  const res = await fetch(cfg.apiUrl, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(25_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`External STT HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ''}`);
  }

  const json = (await res.json()) as { text?: string; language?: string };
  return {
    transcript: typeof json.text === 'string' ? json.text.trim() : '',
    detectedLanguage: typeof json.language === 'string' ? json.language : isoLang || null,
    model: cfg.model,
    provider: cfg.provider,
  };
}
