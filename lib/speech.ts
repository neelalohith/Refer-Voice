import { LANG_TO_BCP47 } from './i18n';
import { LanguageCode } from './types';

export interface DictionaryEntry {
  heard: string;
  corrected: string;
}

const DICT_STORAGE_KEY = 'refervoice_personal_dict_v1';

const DEFAULT_DICTIONARY: DictionaryEntry[] = [
  { heard: 'magnesium sulfate', corrected: 'MgSO4' },
  { heard: 'magnesium sulphate', corrected: 'MgSO4' },
  { heard: 'mg so4', corrected: 'MgSO4' },
  { heard: 'mg so 4', corrected: 'MgSO4' },
  { heard: 'm g s o 4', corrected: 'MgSO4' },
  { heard: 'mag sulf', corrected: 'MgSO4' },
  { heard: 'labeta lol', corrected: 'Labetalol' },
  { heard: 'oxy tocin', corrected: 'Oxytocin' },
  { heard: 'nefedipine', corrected: 'Nifedipine' },
  { heard: 's p o 2', corrected: 'SpO2' },
  { heard: 'spo 2', corrected: 'SpO2' },
  { heard: 'n i c u', corrected: 'NICU' },
  { heard: 'i c u', corrected: 'ICU' },
  { heard: 'see section', corrected: 'C-section' },
];

export function loadPersonalDictionary(): DictionaryEntry[] {
  if (typeof window === 'undefined') return DEFAULT_DICTIONARY;
  try {
    const raw = window.localStorage.getItem(DICT_STORAGE_KEY);
    if (!raw) {
      window.localStorage.setItem(DICT_STORAGE_KEY, JSON.stringify(DEFAULT_DICTIONARY));
      return DEFAULT_DICTIONARY;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : DEFAULT_DICTIONARY;
  } catch {
    return DEFAULT_DICTIONARY;
  }
}

export function savePersonalDictionary(entries: DictionaryEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DICT_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Unicode-safe phrase replacement across Latin, Devanagari, Kannada, Tamil, Telugu, and dotted abbreviations.
 */
export function applyPersonalDictionary(text: string, entries: DictionaryEntry[]): string {
  let out = text;
  const sorted = [...entries].sort((a, b) => b.heard.length - a.heard.length);
  for (const item of sorted) {
    const heard = item.heard.trim();
    const corrected = item.corrected.trim();
    if (!heard || !corrected) continue;
    const escaped = heard.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const rx = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu');
    out = out.replace(rx, corrected);
  }
  return out;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export interface SpeechSessionOptions {
  language: LanguageCode;
  autoRestart?: boolean;
  onResult: (payload: {
    transcript: string;
    interim: string;
    fullText: string;
    isFinal: boolean;
    confidence: number | null;
  }) => void;
  onError: (code: string, message: string) => void;
  onEnd?: (finalMergedText: string) => void;
}

export interface SpeechSessionHandle {
  stop: () => Promise<string>;
  getCurrentText: () => string;
}

interface SpeechRecognitionAlternative {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultItem {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultItem>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export function startSpeechSession(options: SpeechSessionOptions): SpeechSessionHandle | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;

  const shouldAutoRestart = options.autoRestart !== false;

  let committedAcrossRestarts = '';
  let currentSessionFinal = '';
  let currentInterim = '';
  let latestConfidence: number | null = null;

  let stoppedManually = false;
  let fatalError = false;
  let activeRecognition: SpeechRecognitionInstance | null = null;
  let restartTimer: number | null = null;
  let stopResolver: ((text: string) => void) | null = null;
  let stopTimeout: number | null = null;

  const buildCombinedFinal = () =>
    [committedAcrossRestarts, currentSessionFinal].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

  const buildFullLiveText = () =>
    [committedAcrossRestarts, currentSessionFinal, currentInterim]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

  const finalizeAndResolveStop = () => {
    if (stopTimeout !== null) {
      window.clearTimeout(stopTimeout);
      stopTimeout = null;
    }
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
    const full = buildFullLiveText();
    committedAcrossRestarts = full;
    currentSessionFinal = '';
    currentInterim = '';

    if (full) {
      options.onResult({
        transcript: full,
        interim: '',
        fullText: full,
        isFinal: true,
        confidence: latestConfidence,
      });
    }
    options.onEnd?.(full);
    if (stopResolver) {
      const resolve = stopResolver;
      stopResolver = null;
      resolve(full);
    }
  };

  const spawnInstance = (): boolean => {
    if (stoppedManually || fatalError) return false;

    const recognition = new Ctor();
    activeRecognition = recognition;
    recognition.lang = LANG_TO_BCP47[options.language] || 'hi-IN';
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 3;

    currentSessionFinal = '';
    currentInterim = '';

    recognition.onresult = (event) => {
      const sessionFinalParts: string[] = [];
      const sessionInterimParts: string[] = [];
      let gotNewFinal = false;

      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const primary = res[0]?.transcript?.trim() || '';
        if (!primary) continue;

        if (res.isFinal) {
          sessionFinalParts.push(primary);
          if (i >= event.resultIndex) {
            gotNewFinal = true;
            if (typeof res[0]?.confidence === 'number' && res[0].confidence > 0) {
              latestConfidence = res[0].confidence;
            }
          }
        } else {
          sessionInterimParts.push(primary);
        }
      }

      currentSessionFinal = sessionFinalParts.join(' ').trim();
      currentInterim = sessionInterimParts.join(' ').trim();

      options.onResult({
        transcript: buildCombinedFinal(),
        interim: currentInterim,
        fullText: buildFullLiveText(),
        isFinal: gotNewFinal,
        confidence: latestConfidence,
      });
    };

    recognition.onerror = (event) => {
      const code = event?.error || 'unknown';
      if (code === 'aborted' && stoppedManually) return;

      if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
        fatalError = true;
        options.onError(code, 'Microphone permission denied.');
        return;
      }

      if (code === 'no-speech') {
        if (!shouldAutoRestart) {
          options.onError(code, 'No speech detected.');
        }
        return;
      }

      if (code === 'network') {
        fatalError = true;
        options.onError(code, 'Browser speech preview unavailable; using Whisper ASR.');
        return;
      }
    };

    recognition.onend = () => {
      const mergedSegment = [committedAcrossRestarts, currentSessionFinal, currentInterim]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      committedAcrossRestarts = mergedSegment;
      currentSessionFinal = '';
      currentInterim = '';

      if (stoppedManually || fatalError || !shouldAutoRestart) {
        finalizeAndResolveStop();
        return;
      }

      restartTimer = window.setTimeout(() => {
        if (!stoppedManually && !fatalError) {
          const ok = spawnInstance();
          if (!ok) {
            finalizeAndResolveStop();
          }
        }
      }, 120);
    };

    try {
      recognition.start();
      return true;
    } catch (err) {
      fatalError = true;
      options.onError('start-failed', err instanceof Error ? err.message : 'Unable to start speech');
      return false;
    }
  };

  const started = spawnInstance();
  if (!started) return null;

  return {
    getCurrentText: () => buildFullLiveText(),
    stop: () =>
      new Promise<string>((resolve) => {
        if (stoppedManually) {
          resolve(buildFullLiveText());
          return;
        }
        stoppedManually = true;
        if (restartTimer !== null) {
          window.clearTimeout(restartTimer);
          restartTimer = null;
        }
        stopResolver = resolve;

        stopTimeout = window.setTimeout(() => {
          finalizeAndResolveStop();
        }, 450);

        try {
          activeRecognition?.stop();
        } catch {
          finalizeAndResolveStop();
        }
      }),
  };
}

export function speakText(
  text: string,
  language: LanguageCode
): { spoken: boolean; hasVoice: boolean } {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
    return { spoken: false, hasVoice: false };
  }

  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const targetBcp = LANG_TO_BCP47[language] || 'hi-IN';
    const langPrefix = targetBcp.split('-')[0].toLowerCase();
    const voices = synth.getVoices();
    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === targetBcp.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix)) ||
      null;

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = targetBcp;
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }
    utterance.rate = 0.96;
    synth.speak(utterance);

    return { spoken: true, hasVoice: Boolean(matchedVoice) };
  } catch {
    return { spoken: false, hasVoice: false };
  }
}

export function stopSpeaking(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

const MAX_AUDIO_DURATION_MS = 60_000;
const MAX_AUDIO_SIZE_BYTES = 1_000_000;

export interface AudioRecorderHandle {
  stop: () => Promise<Blob | null>;
}

export async function startAudioClipRecorder(
  onAutoStop?: (blob: Blob | null) => void
): Promise<AudioRecorderHandle | null> {
  if (
    typeof window === 'undefined' ||
    typeof MediaRecorder === 'undefined' ||
    !navigator?.mediaDevices?.getUserMedia
  ) {
    return null;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

    const chunks: BlobPart[] = [];
    let totalBytes = 0;
    let settled = false;
    let resolveStop: ((blob: Blob | null) => void) | null = null;

    const cleanupStream = () => {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupStream();
      const blob =
        chunks.length > 0 ? new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }) : null;
      resolveStop?.(blob);
      if (!resolveStop) {
        onAutoStop?.(blob);
      }
    };

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        if (totalBytes + ev.data.size <= MAX_AUDIO_SIZE_BYTES) {
          chunks.push(ev.data);
          totalBytes += ev.data.size;
        } else if (recorder.state === 'recording') {
          recorder.stop();
        }
      }
    };

    recorder.onstop = finish;
    recorder.onerror = finish;

    const timer = window.setTimeout(() => {
      if (recorder.state === 'recording') {
        recorder.stop();
      }
    }, MAX_AUDIO_DURATION_MS);

    recorder.start(1000);

    return {
      stop: () =>
        new Promise((resolve) => {
          if (settled) {
            const blob =
              chunks.length > 0
                ? new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
                : null;
            resolve(blob);
            return;
          }
          resolveStop = resolve;
          if (recorder.state === 'recording') {
            recorder.stop();
          } else {
            finish();
          }
        }),
    };
  } catch {
    return null;
  }
}

export function evaluateSpeechQuality(params: {
  transcript: string;
  confidence: number | null;
  requireMinWords?: boolean;
}): { ok: boolean; reason?: 'empty' | 'too_short' | 'low_confidence' } {
  const words = params.transcript.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return { ok: false, reason: 'empty' };
  }
  if (params.requireMinWords && words.length < 2) {
    return { ok: false, reason: 'too_short' };
  }
  if (
    words.length < 4 &&
    params.confidence !== null &&
    params.confidence > 0 &&
    params.confidence < 0.15
  ) {
    return { ok: false, reason: 'low_confidence' };
  }
  return { ok: true };
}
