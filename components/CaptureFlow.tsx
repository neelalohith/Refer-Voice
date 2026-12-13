'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  CheckCircle2,
  CircleDashed,
  Clock,
  CloudOff,
  ExternalLink,
  HeartPulse,
  Languages,
  LocateFixed,
  MapPin,
  Mic,
  MicOff,
  Navigation,
  PhoneCall,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Volume2,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { Waveform } from '@/components/Waveform';
import {
  extractTranscript,
  fetchSttStatus,
  matchHospitals,
  saveReferralDraft,
  sendReferral,
  syncOsmFacilities,
  transcribeAudioClip,
  uploadReferralAudio,
} from '@/lib/api';
import {
  detectLanguageMismatch,
  formatServiceName,
  LANGUAGE_OPTIONS,
  matchVoiceCommand,
} from '@/lib/i18n';
import { blobToBase64, enqueueOfflineReferral } from '@/lib/offline';
import { CRITICAL_FIELD_LABELS, getMissingCritical } from '@/lib/clinical-assessment';
import { validateDispatchAssessment } from '@/lib/dispatch-validation';
import { suggestUrgency } from '@/lib/urgency';
import {
  GPS_CACHE_KEY,
  GPS_MAX_ACCURACY_METERS,
  GPS_TIMEOUT_MS,
  isUsableCachedGps,
  isValidCoordinates,
  parseCachedGpsLocation,
} from '@/lib/location';
import { translateTextsClient, useDynamicTranslations } from '@/lib/useTranslate';
import {
  applyPersonalDictionary,
  AudioRecorderHandle,
  DictionaryEntry,
  evaluateSpeechQuality,
  isSpeechRecognitionSupported,
  loadPersonalDictionary,
  savePersonalDictionary,
  speakText,
  SpeechSessionHandle,
  startAudioClipRecorder,
  startSpeechSession,
  stopSpeaking,
} from '@/lib/speech';
import {
  FacilityDTO,
  FacilityMatch,
  LanguageCode,
  MatchFallback,
  ReferralFields,
  UrgencyLevel,
} from '@/lib/types';
import { cn } from '@/lib/utils';

const CAPTURE_SOURCE_STRINGS = {
  unclearSpeech: 'Speech was unclear or too short. Please speak again.',
  readBackAskSend: 'Should I send this referral now? Say Yes or Send, or tap Confirm & Send.',
  continueBtn: 'Continue',
  sendBtn: 'Confirm & Send Referral',
  retryBtn: 'Retry Speaking',
  promptPatientName: "What is the patient's name?",
  promptAge: "What is the patient's age in years?",
  promptChiefComplaint: 'What is the chief complaint (e.g. seizures, bleeding, labour pain)?',
  promptVitals: "What is the patient's blood pressure (e.g. 160 over 110)?",
  promptTreatmentGiven:
    'What treatment or drugs have been given so far (e.g. MgSO4, Oxytocin, IV fluids)?',
  promptServiceNeeded:
    'Which hospital services are needed (e.g. Emergency C-section, Blood bank, NICU, ICU)?',
};

function getFollowUpPromptKey(field: string): keyof typeof CAPTURE_SOURCE_STRINGS | null {
  if (field === 'patientName') return 'promptPatientName';
  if (field === 'age') return 'promptAge';
  if (field === 'chiefComplaint') return 'promptChiefComplaint';
  if (field === 'vitals') return 'promptVitals';
  if (field === 'treatmentGiven') return 'promptTreatmentGiven';
  if (field === 'serviceNeeded') return 'promptServiceNeeded';
  return null;
}

type FlowStep = 'capture' | 'review' | 'followup' | 'urgency' | 'hospitals' | 'readback';

const STEP_META: Array<{ key: FlowStep; shortLabel: string }> = [
  { key: 'capture', shortLabel: '1. Capture' },
  { key: 'review', shortLabel: '2. SBAR Card' },
  { key: 'followup', shortLabel: '3. Follow-Up' },
  { key: 'urgency', shortLabel: '4. Acuity' },
  { key: 'hospitals', shortLabel: '5. Routing' },
  { key: 'readback', shortLabel: '6. Sign-Off' },
];

const ALL_SERVICES = [
  'emergency_csection',
  'blood_bank',
  'nicu',
  'icu',
  'ventilator',
  'obstetrician',
  'anaesthetist',
  'mgso4_stock',
];

const COMMON_DRUGS = [
  'MgSO4',
  'Oxytocin',
  'Labetalol',
  'Nifedipine',
  'IV fluids',
  'Misoprostol',
  'Antibiotics',
  'Oxygen',
];

function emptyFields(): ReferralFields {
  return {
    patientName: null,
    age: null,
    sex: null,
    gestationWeeks: null,
    chiefComplaint: null,
    onsetTime: null,
    vitals: { bpSys: null, bpDia: null, pulse: null, spo2: null, temp: null },
    treatmentGiven: [],
    reason: null,
    serviceNeeded: [],
    urgency: null,
    scheme: null,
    callback: null,
    transport: null,
  };
}

function FieldStatusIcon({ filled }: { filled: boolean }) {
  return filled ? (
    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-label="Populated" />
  ) : (
    <CircleDashed className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" aria-label="Missing" />
  );
}

export function CaptureFlow({ facilities }: { facilities: FacilityDTO[] }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialLangParam = (searchParams.get('lang') || 'hi') as LanguageCode;
  const initialLang: LanguageCode = LANGUAGE_OPTIONS.some((l) => l.code === initialLangParam)
    ? initialLangParam
    : 'hi';

  const referringFacilities = useMemo(
    () => facilities.filter((f) => f.role === 'referrer' || f.level === 'PHC'),
    [facilities]
  );

  const requestedFacility = searchParams.get('facility');
  const paramLatRaw = searchParams.get('lat');
  const paramLonRaw = searchParams.get('lon');
  const paramLabel = searchParams.get('label');
  const parsedParamLat = paramLatRaw !== null ? Number.parseFloat(paramLatRaw) : Number.NaN;
  const parsedParamLon = paramLonRaw !== null ? Number.parseFloat(paramLonRaw) : Number.NaN;
  const initialGpsOrigin =
    Number.isFinite(parsedParamLat) && Number.isFinite(parsedParamLon)
      ? {
          lat: parsedParamLat,
          lon: parsedParamLon,
          label:
            paramLabel ||
            `Live GPS (${parsedParamLat.toFixed(4)}, ${parsedParamLon.toFixed(4)})`,
        }
      : null;

  const GPS_ORIGIN_ID = '__live_gps__';
  const defaultFacility = initialGpsOrigin
    ? GPS_ORIGIN_ID
    : (requestedFacility && facilities.find((f) => f.id === requestedFacility)?.id) ||
      referringFacilities[0]?.id ||
      facilities[0]?.id ||
      '';

  const [facilityId, setFacilityId] = useState(defaultFacility);
  const [gpsOrigin, setGpsOrigin] = useState<{
    lat: number;
    lon: number;
    label: string;
    source?: 'cached' | 'live' | 'manual';
    accuracy?: number;
    capturedAt?: number;
  } | null>(initialGpsOrigin);
  const [locatingGps, setLocatingGps] = useState(false);
  const [manualLat, setManualLat] = useState('');
  const [manualLon, setManualLon] = useState('');
  const gpsRequestPendingRef = useRef(false);
  const [emptySyncQuery, setEmptySyncQuery] = useState('');
  const [syncingEmptyOsm, setSyncingEmptyOsm] = useState(false);
  const [step, setStep] = useState<FlowStep>('capture');
  const [language, setLanguage] = useState<LanguageCode>(initialLang);
  const [transcript, setTranscript] = useState('');
  const liveTranscriptRef = useRef('');

  const [interimText, setInterimText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [sttEngine, setSttEngine] = useState<{
    configured: boolean;
    provider: 'groq-whisper' | 'custom-whisper' | 'browser';
    model: string | null;
  }>({ configured: false, provider: 'browser', model: null });
  const [transcribingExternal, setTranscribingExternal] = useState(false);
  const recordingPrefixRef = useRef('');
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const [unclearSpeechWarning, setUnclearSpeechWarning] = useState<string | null>(null);
  const [spokenCaption, setSpokenCaption] = useState<string | null>(null);
  const [usedVoiceCapture, setUsedVoiceCapture] = useState(false);
  const [lastConfidence, setLastConfidence] = useState<number | null>(null);

  const [dictionary, setDictionary] = useState<DictionaryEntry[]>([]);
  const [dictHeard, setDictHeard] = useState('');
  const [dictCorrected, setDictCorrected] = useState('');

  const { t: ui } = useDynamicTranslations(language, CAPTURE_SOURCE_STRINGS);

  const startTimeRef = useRef<number | null>(null);
  const [noteSeconds, setNoteSeconds] = useState(0);
  const speechHandleRef = useRef<SpeechSessionHandle | null>(null);
  const audioRecorderRef = useRef<AudioRecorderHandle | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);

  const [fields, setFields] = useState<ReferralFields>(emptyFields);
  const [missingCritical, setMissingCritical] = useState<string[]>([]);
  const [clinicalReviewConfirmed, setClinicalReviewConfirmed] = useState(false);
  const urgencySuggestion = useMemo(
    () => suggestUrgency(fields, transcript, getMissingCritical(fields, transcript), clinicalReviewConfirmed),
    [fields, transcript, clinicalReviewConfirmed]
  );
  const [confirmedUrgency, setConfirmedUrgency] = useState<UrgencyLevel | null>(null);
  const [incompleteOverrideReason, setIncompleteOverrideReason] = useState('');
  const [extractMode, setExtractMode] = useState<string>('rules');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [correctingVoice, setCorrectingVoice] = useState(false);
  const [customDrugInput, setCustomDrugInput] = useState('');

  const [followUpAnswer, setFollowUpAnswer] = useState('');
  const [followUpListening, setFollowUpListening] = useState(false);

  const [matches, setMatches] = useState<FacilityMatch[]>([]);
  const [fallbackDh, setFallbackDh] = useState<MatchFallback | null>(null);
  const [selectedHospitalId, setSelectedHospitalId] = useState<string | null>(null);

  const [vitalsConfirmed, setVitalsConfirmed] = useState(false);
  const [confirmListening, setConfirmListening] = useState(false);
  const [voiceConfirmHint, setVoiceConfirmHint] = useState<string | null>(null);
  const [savedOfflineNotice, setSavedOfflineNotice] = useState(false);

  useEffect(() => {
    const browserSupported = isSpeechRecognitionSupported();
    setSpeechSupported(browserSupported);
    setDictionary(loadPersonalDictionary());
    fetchSttStatus()
      .then((status) => {
        setSttEngine(status);
        if (!status.configured && !browserSupported) {
          setSpeechNotice(
            'Web Speech API is unavailable in this browser (requires Chrome on localhost/HTTPS) and GROQ_API_KEY is not set. Enter notes via keyboard or set GROQ_API_KEY for Whisper Large v3.'
          );
        }
      })
      .catch(() => {
        if (!browserSupported) {
          setSpeechNotice(
            'Web Speech API is unavailable in this browser (requires Chrome on localhost/HTTPS). Enter notes via keyboard or external dictation.'
          );
        }
      });
  }, []);

  useEffect(() => {
    return () => {
      speechHandleRef.current?.stop();
      audioRecorderRef.current?.stop();
      stopSpeaking();
    };
  }, []);

  const announce = useCallback(
    (text: string) => {
      const { hasVoice } = speakText(text, language);
      setSpokenCaption(
        hasVoice ? text : `${text} (Displayed on screen — local TTS voice not installed)`
      );
    },
    [language]
  );

  useEffect(() => {
    if (!isListening) return;
    const id = window.setInterval(() => {
      if (startTimeRef.current) {
        setNoteSeconds(Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000)));
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [isListening]);

  const stopRecordingSession = useCallback(async (): Promise<string> => {
    setIsListening(false);
    setInterimText('');

    let flushedSpoken = '';
    if (speechHandleRef.current) {
      try {
        flushedSpoken = await speechHandleRef.current.stop();
      } catch {
        // ignore stop errors
      }
      speechHandleRef.current = null;
    }

    let recordedBlob: Blob | null = null;
    if (audioRecorderRef.current) {
      recordedBlob = await audioRecorderRef.current.stop();
      audioRecorderRef.current = null;
      if (recordedBlob && recordedBlob.size > 0) {
        setAudioBlob(recordedBlob);
      }
    }

    if (startTimeRef.current) {
      setNoteSeconds(Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000)));
    }

    if (flushedSpoken.trim() && !liveTranscriptRef.current.includes(flushedSpoken.trim())) {
      const next = [liveTranscriptRef.current.trim(), flushedSpoken.trim()]
        .filter(Boolean)
        .join(' ')
        .trim();
      liveTranscriptRef.current = next;
      setTranscript(next);
    }

    if (sttEngine.configured && recordedBlob && recordedBlob.size > 0) {
      setTranscribingExternal(true);
      setSpeechNotice(null);
      try {
        const res = await transcribeAudioClip(recordedBlob, language, 'referral');
        if (res.transcript.trim()) {
          const combined = [recordingPrefixRef.current, res.transcript.trim()]
            .filter(Boolean)
            .join(' ')
            .trim();
          liveTranscriptRef.current = combined;
          setTranscript(combined);
          setLastConfidence(0.95);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'External Whisper transcription failed.';
        setSpeechNotice(
          liveTranscriptRef.current.trim()
            ? `${msg} Kept browser Web Speech transcript.`
            : msg
        );
      } finally {
        setTranscribingExternal(false);
      }
    }

    return liveTranscriptRef.current;
  }, [language, sttEngine.configured]);

  const startRecordingSession = async () => {
    setUnclearSpeechWarning(null);
    setErrorMsg(null);
    setSpeechNotice(null);
    if (!startTimeRef.current) {
      startTimeRef.current = Date.now();
    }

    const browserSupported = isSpeechRecognitionSupported();
    if (!sttEngine.configured && !browserSupported) {
      setSpeechSupported(false);
      setSpeechNotice(
        'Web Speech API is not supported in this browser and GROQ_API_KEY is not set. Type directly into the clinical transcript field.'
      );
      return;
    }

    const basePrefix = liveTranscriptRef.current.trim();
    recordingPrefixRef.current = basePrefix;
    setUsedVoiceCapture(true);
    setLastConfidence(null);

    const rec = await startAudioClipRecorder((autoBlob) => {
      if (autoBlob) setAudioBlob(autoBlob);
    });
    audioRecorderRef.current = rec;

    if (browserSupported) {
      const handle = startSpeechSession({
        language,
        autoRestart: true,
        onResult: ({ transcript: spokenFinal, interim, confidence }) => {
          const combined = [basePrefix, spokenFinal].filter(Boolean).join(' ').trim();
          liveTranscriptRef.current = combined;
          setTranscript(combined);
          setInterimText(interim);
          if (confidence !== null) {
            setLastConfidence(confidence);
          }
        },
        onError: (code, msg) => {
          if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
            if (!sttEngine.configured) {
              setSpeechNotice(msg);
              setIsListening(false);
            }
          } else if (code !== 'no-speech' && !sttEngine.configured) {
            setSpeechNotice(msg);
          }
        },
        onEnd: () => {
          if (!sttEngine.configured) {
            setIsListening(false);
            setInterimText('');
          }
        },
      });

      if (handle) {
        speechHandleRef.current = handle;
      }
    }

    if (rec || speechHandleRef.current) {
      setIsListening(true);
    } else {
      setSpeechNotice('Microphone permission was denied or no microphone was detected.');
    }
  };

  const handleToggleMic = async () => {
    if (isListening) {
      await stopRecordingSession();
    } else {
      await startRecordingSession();
    }
  };

  const languageMismatch = useMemo(
    () => detectLanguageMismatch(transcript, language),
    [transcript, language]
  );

  const handleAddDictionaryEntry = () => {
    if (!dictHeard.trim() || !dictCorrected.trim()) return;
    const next = [
      ...dictionary.filter((d) => d.heard.toLowerCase() !== dictHeard.trim().toLowerCase()),
      { heard: dictHeard.trim(), corrected: dictCorrected.trim() },
    ];
    setDictionary(next);
    savePersonalDictionary(next);
    setDictHeard('');
    setDictCorrected('');
  };

  const handleRemoveDictionaryEntry = (heard: string) => {
    const next = dictionary.filter((d) => d.heard !== heard);
    setDictionary(next);
    savePersonalDictionary(next);
  };

  const handleExtractAndContinue = async () => {
    setUnclearSpeechWarning(null);
    setErrorMsg(null);

    let activeText = liveTranscriptRef.current || transcript;

    if (isListening) {
      activeText = await stopRecordingSession();
    }

    const cleanedTranscript = applyPersonalDictionary(activeText, dictionary).trim();
    if (cleanedTranscript !== transcript.trim()) {
      liveTranscriptRef.current = cleanedTranscript;
      setTranscript(cleanedTranscript);
    }

    const quality = evaluateSpeechQuality({
      transcript: cleanedTranscript,
      confidence: usedVoiceCapture ? lastConfidence : null,
      requireMinWords: true,
    });

    if (!quality.ok) {
      const msg = ui.unclearSpeech;
      setUnclearSpeechWarning(msg);
      announce(msg);
      return;
    }

    if (startTimeRef.current) {
      setNoteSeconds(Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000)));
    } else {
      setNoteSeconds((prev) => prev || 15);
    }

    setBusy(true);
    try {
      const res = await extractTranscript({
        transcript: cleanedTranscript,
        language,
        existingFields: null,
      });
      setFields(res.fields);
      setMissingCritical(getMissingCritical(res.fields, cleanedTranscript));
      setConfirmedUrgency(null);
      setIncompleteOverrideReason('');
      setClinicalReviewConfirmed(false);
      setExtractMode(res.mode);
      setStep('review');
    } catch {
      setErrorMsg(
        'Extraction service unreachable. Enter or verify SBAR fields manually below; your handoff can still be queued offline.'
      );
      setMissingCritical(getMissingCritical(fields, transcript));
      setStep('review');
    } finally {
      setBusy(false);
    }
  };

  const handleVoiceCorrectionOnReview = () => {
    if (!isSpeechRecognitionSupported()) {
      setSpeechNotice('Speech recognition unavailable; edit any clinical field directly below.');
      return;
    }
    setCorrectingVoice(true);
    setErrorMsg(null);

    const handle = startSpeechSession({
      language,
      autoRestart: false,
      onResult: async ({ transcript: spoken, isFinal, confidence }) => {
        if (!isFinal || !spoken.trim()) return;
        await handle?.stop();
        setCorrectingVoice(false);
        const quality = evaluateSpeechQuality({
          transcript: spoken,
          confidence,
          requireMinWords: false,
        });
        if (!quality.ok) {
          const msg = ui.unclearSpeech;
          setUnclearSpeechWarning(msg);
          announce(msg);
          return;
        }
        const normalized = applyPersonalDictionary(spoken, dictionary);
        setBusy(true);
        try {
          const res = await extractTranscript({
            transcript: normalized,
            language,
            existingFields: fields,
          });
          setFields(res.fields);
          setMissingCritical(getMissingCritical(res.fields, transcript));
          setConfirmedUrgency(null);
          setIncompleteOverrideReason('');
          setClinicalReviewConfirmed(false);
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Could not apply voice correction.');
        } finally {
          setBusy(false);
        }
      },
      onError: (_code, msg) => {
        setCorrectingVoice(false);
        setSpeechNotice(msg);
      },
      onEnd: () => setCorrectingVoice(false),
    });
    if (handle) {
      speechHandleRef.current = handle;
    }
  };

  const updateFieldsAndMissing = (updater: (prev: ReferralFields) => ReferralFields) => {
    setFields((prev) => {
      const next = updater(prev);
      setMissingCritical(getMissingCritical(next, transcript));
      setConfirmedUrgency(null);
      setIncompleteOverrideReason('');
      setClinicalReviewConfirmed(false);
      return next;
    });
  };

  const handleReviewContinue = () => {
    const missing = getMissingCritical(fields, transcript);
    setMissingCritical(missing);
    if (missing.length > 0) {
      setStep('followup');
    } else {
      setStep('urgency');
    }
  };

  const handleEmergencyReview = () => {
    setMissingCritical(getMissingCritical(fields, transcript));
    setStep('urgency');
  };

  const currentFollowUpField = missingCritical[0] || null;

  const followUpPromptText = useMemo(() => {
    if (!currentFollowUpField) return '';
    const key = getFollowUpPromptKey(currentFollowUpField);
    return key ? ui[key] : `Please provide ${currentFollowUpField}`;
  }, [currentFollowUpField, ui]);

  useEffect(() => {
    if (step === 'followup' && currentFollowUpField) {
      announce(followUpPromptText);
      setFollowUpAnswer('');
      setUnclearSpeechWarning(null);
    }
  }, [step, currentFollowUpField, followUpPromptText, announce]);

  const handleFollowUpSubmit = async (answerText: string) => {
    if (!currentFollowUpField) {
      setStep('urgency');
      return;
    }
    const cleaned = applyPersonalDictionary(answerText, dictionary).trim();
    if (!cleaned) {
      const msg = ui.unclearSpeech;
      setUnclearSpeechWarning(msg);
      announce(msg);
      return;
    }

    setBusy(true);
    setUnclearSpeechWarning(null);
    try {
      const res = await extractTranscript({
        transcript: cleaned,
        language,
        existingFields: fields,
        contextField: currentFollowUpField,
      });
      setFields(res.fields);
      setMissingCritical(getMissingCritical(res.fields, transcript));
      setConfirmedUrgency(null);
      setIncompleteOverrideReason('');
      setClinicalReviewConfirmed(false);
      setFollowUpAnswer('');

      if (res.missingCritical.length === 0) {
        setStep('urgency');
      }
    } catch {
      updateFieldsAndMissing((prev) => {
        const copy = { ...prev, vitals: { ...prev.vitals } };
        if (currentFollowUpField === 'patientName') copy.patientName = cleaned;
        if (currentFollowUpField === 'age') {
          const n = Number.parseInt(cleaned, 10);
          if (!Number.isNaN(n)) copy.age = n;
        }
        if (currentFollowUpField === 'chiefComplaint') copy.chiefComplaint = cleaned;
        if (currentFollowUpField === 'treatmentGiven') {
          copy.treatmentGiven = [...new Set([...prev.treatmentGiven, cleaned])];
        }
        if (currentFollowUpField === 'serviceNeeded') {
          copy.serviceNeeded = [...new Set([...prev.serviceNeeded, cleaned])];
        }
        if (currentFollowUpField === 'vitals') {
          const m = cleaned.match(/(\d{2,3})\s*(?:\/|by|over|\s)\s*(\d{2,3})/i);
          if (m) {
            copy.vitals.bpSys = Number.parseInt(m[1], 10);
            copy.vitals.bpDia = Number.parseInt(m[2], 10);
          }
        }
        return copy;
      });
      setFollowUpAnswer('');
    } finally {
      setBusy(false);
    }
  };

  const handleFollowUpSpeak = () => {
    if (!isSpeechRecognitionSupported()) {
      setSpeechNotice('Speech recognition unavailable; type the answer below.');
      return;
    }
    setFollowUpListening(true);
    setUnclearSpeechWarning(null);

    const handle = startSpeechSession({
      language,
      autoRestart: false,
      onResult: async ({ transcript: spoken, interim, isFinal, confidence }) => {
        setFollowUpAnswer(spoken || interim);
        if (isFinal && spoken.trim()) {
          await handle?.stop();
          setFollowUpListening(false);
          const quality = evaluateSpeechQuality({
            transcript: spoken,
            confidence,
            requireMinWords: false,
          });
          if (!quality.ok) {
            const msg = ui.unclearSpeech;
            setUnclearSpeechWarning(msg);
            announce(msg);
            return;
          }
          handleFollowUpSubmit(spoken);
        }
      },
      onError: (_c, msg) => {
        setFollowUpListening(false);
        setSpeechNotice(msg);
      },
      onEnd: () => setFollowUpListening(false),
    });
    if (handle) speechHandleRef.current = handle;
  };

  const requestFreshGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMsg('Browser GPS is unavailable. Use a registered facility or enter coordinates manually.');
      return;
    }
    if (gpsRequestPendingRef.current) return;
    gpsRequestPendingRef.current = true;
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lon, accuracy } = pos.coords;
        const capturedAt = Date.now();
        if (!isValidCoordinates(lat, lon) || !Number.isFinite(accuracy) || accuracy > GPS_MAX_ACCURACY_METERS) {
          setErrorMsg(`GPS accuracy is outside the ${GPS_MAX_ACCURACY_METERS} m limit. Correct the location manually or select a registered facility.`);
        } else {
          const location = { lat, lon, accuracy, capturedAt };
          try { window.localStorage.setItem(GPS_CACHE_KEY, JSON.stringify(location)); } catch { /* cache is optional */ }
          setGpsOrigin({ lat, lon, accuracy, capturedAt, source: 'live', label: `Live GPS ±${Math.round(accuracy)} m (${lat.toFixed(4)}, ${lon.toFixed(4)})` });
          setFacilityId(GPS_ORIGIN_ID);
          setErrorMsg(null);
        }
        setLocatingGps(false);
        gpsRequestPendingRef.current = false;
      },
      (geoErr) => {
        setLocatingGps(false);
        gpsRequestPendingRef.current = false;
        setErrorMsg(`Unable to refresh GPS (${geoErr.message}). Use the cached location, a registered facility, or enter coordinates manually.`);
      },
      { enableHighAccuracy: true, timeout: GPS_TIMEOUT_MS, maximumAge: 0 }
    );
  };

  const handleCaptureLiveGps = () => {
    setErrorMsg(null);
    let cached: ReturnType<typeof parseCachedGpsLocation> = null;
    try { cached = parseCachedGpsLocation(window.localStorage.getItem(GPS_CACHE_KEY)); } catch { /* storage is optional */ }
    if (cached && isUsableCachedGps(cached)) {
      const label = `Cached GPS ±${Math.round(cached.accuracy)} m (${cached.lat.toFixed(4)}, ${cached.lon.toFixed(4)})`;
      setGpsOrigin({ ...cached, source: 'cached', label });
      setFacilityId(GPS_ORIGIN_ID);
    }
    requestFreshGps();
  };

  const handleManualLocation = () => {
    const lat = Number(manualLat);
    const lon = Number(manualLon);
    if (!isValidCoordinates(lat, lon)) {
      setErrorMsg('Enter a valid latitude (−90 to 90) and longitude (−180 to 180).');
      return;
    }
    setGpsOrigin({ lat, lon, source: 'manual', label: `Manual location (${lat.toFixed(4)}, ${lon.toFixed(4)})` });
    setFacilityId(GPS_ORIGIN_ID);
    setErrorMsg(null);
  };

  useEffect(() => {
    if (!isListening || facilityId !== GPS_ORIGIN_ID || gpsOrigin?.source === 'manual') return;
    if (gpsOrigin?.source === 'live' && gpsOrigin.capturedAt && Date.now() - gpsOrigin.capturedAt < 60_000) return;
    requestFreshGps();
  }, [isListening, facilityId, gpsOrigin?.source, gpsOrigin?.capturedAt]);

  const handleFindHospitals = async (overrideScheme?: string | null) => {
    const updatedFields: ReferralFields = { ...fields, urgency: confirmedUrgency };
    const validation = validateDispatchAssessment({
      fields: updatedFields,
      clinicalReviewConfirmed,
      urgencyConfirmed: confirmedUrgency !== null,
      incompleteOverrideReason,
    });
    if (!validation.ok) {
      setErrorMsg(validation.error || 'Review the clinical assessment before continuing.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setFields(updatedFields);

    const schemeToUse = overrideScheme !== undefined ? overrideScheme : updatedFields.scheme;
    const isGps = facilityId === GPS_ORIGIN_ID && gpsOrigin !== null;

    try {
      const res = await matchHospitals({
        serviceNeeded: updatedFields.serviceNeeded,
        scheme: schemeToUse,
        fromFacilityId: isGps ? null : facilityId || null,
        fromLat: isGps ? gpsOrigin.lat : null,
        fromLon: isGps ? gpsOrigin.lon : null,
      });
      setMatches(res.matches);
      setFallbackDh(res.fallback);
      setSelectedHospitalId(res.matches[0]?.id || res.fallback?.facilityId || null);
      setStep('hospitals');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to query hospitals from PostgreSQL.');
    } finally {
      setBusy(false);
    }
  };

  const selectedHospital = useMemo(() => {
    return matches.find((m) => m.id === selectedHospitalId) || null;
  }, [matches, selectedHospitalId]);

  const readBackSummaryText = useMemo(() => {
    const patientPart = fields.patientName ? `Patient ${fields.patientName}` : 'Patient unnamed';
    const agePart = fields.age ? `Age ${fields.age} years` : 'Age unknown';
    const gestationPart = fields.gestationWeeks
      ? `${fields.gestationWeeks} weeks pregnant`
      : null;
    const complaintPart = fields.chiefComplaint
      ? `Complaint: ${fields.chiefComplaint}`
      : null;
    const bpPart =
      fields.vitals.bpSys && fields.vitals.bpDia
        ? `BP ${fields.vitals.bpSys} over ${fields.vitals.bpDia}`
        : 'BP not recorded';
    const pulsePart = fields.vitals.pulse ? `Pulse ${fields.vitals.pulse} bpm` : null;
    const spo2Part = fields.vitals.spo2 ? `SpO2 ${fields.vitals.spo2}%` : null;
    const tempPart = fields.vitals.temp ? `Temp ${fields.vitals.temp}` : null;
    const treatmentPart =
      fields.treatmentGiven.length > 0
        ? `Stabilization given: ${fields.treatmentGiven.join(', ')}`
        : 'No stabilization recorded';
    const servicePart =
      fields.serviceNeeded.length > 0
        ? `Services needed: ${fields.serviceNeeded.map(formatServiceName).join(', ')}`
        : null;
    const schemePart = fields.scheme ? `Scheme: ${fields.scheme}` : null;
    const transportPart = fields.transport ? `Transport: ${fields.transport}` : null;
    const hospName =
      selectedHospital?.name || fallbackDh?.name || 'selected receiving hospital';

    const parts = [
      patientPart,
      agePart,
      gestationPart,
      complaintPart,
      bpPart,
      pulsePart,
      spo2Part,
      tempPart,
      treatmentPart,
      servicePart,
      `Urgency ${confirmedUrgency || 'not confirmed'}`,
      `Destination: ${hospName}`,
      schemePart,
      transportPart,
    ].filter(Boolean);

    return `Read-back: ${parts.join(', ')}. ${ui.readBackAskSend}`;
  }, [fields, confirmedUrgency, selectedHospital, fallbackDh, ui.readBackAskSend]);

  useEffect(() => {
    if (step === 'readback') {
      setVitalsConfirmed(false);
      setVoiceConfirmHint(null);
      if (language === 'en' || language === 'hinglish') {
        announce(readBackSummaryText);
      } else {
        translateTextsClient([readBackSummaryText], language).then(([tr]) => {
          announce(tr || readBackSummaryText);
        });
      }
    }
  }, [step, readBackSummaryText, language, announce]);

  const handleConfirmAndSend = useCallback(async () => {
    const targetHospitalId = selectedHospital?.id || fallbackDh?.facilityId || '';
    const isGps = facilityId === GPS_ORIGIN_ID && gpsOrigin !== null;
    if (!targetHospitalId || (!facilityId && !isGps)) {
      setErrorMsg('Originating location (facility or live GPS) and receiving hospital are required.');
      return;
    }
    if (!confirmedUrgency) {
      setErrorMsg('Select and confirm a clinician-assessed urgency level before dispatch.');
      return;
    }
    const finalFields: ReferralFields = { ...fields, urgency: confirmedUrgency };
    const assessmentValidation = validateDispatchAssessment({
      fields: finalFields,
      clinicalReviewConfirmed,
      urgencyConfirmed: true,
      incompleteOverrideReason,
    });
    if (!assessmentValidation.ok) {
      setErrorMsg(assessmentValidation.error || 'Review the clinical assessment before dispatch.');
      return;
    }
    setVitalsConfirmed(true);
    setBusy(true);
    setErrorMsg(null);
    stopSpeaking();

    const finalTranscript = transcript.trim() || 'Structured entry';
    const finalSeconds = noteSeconds || 20;

    try {
      const { referral: draft } = await saveReferralDraft({
        referrerFacilityId: isGps ? null : facilityId,
        originLat: isGps ? gpsOrigin.lat : null,
        originLon: isGps ? gpsOrigin.lon : null,
        originLabel: isGps ? gpsOrigin.label : null,
        language,
        transcript: finalTranscript,
        fields: finalFields,
        chosenFacilityId: targetHospitalId,
        noteSeconds: finalSeconds,
      });

      if (audioBlob && audioBlob.size > 0) {
        try {
          await uploadReferralAudio(draft.id, audioBlob);
        } catch {
          // Non-fatal
        }
      }

      await sendReferral(draft.id, {
        chosenFacilityId: targetHospitalId,
        fields: finalFields,
        noteSeconds: finalSeconds,
        transcript: finalTranscript,
        clinicalReviewConfirmed: true,
        urgencyConfirmed: true,
        incompleteOverrideReason,
      });

      router.push(`/status/${encodeURIComponent(draft.id)}`);
    } catch {
      const audioBase64 = audioBlob ? await blobToBase64(audioBlob) : null;
      enqueueOfflineReferral({
        localId: `offline-${Date.now()}`,
        createdAt: new Date().toISOString(),
        referrerFacilityId: isGps ? null : facilityId,
        originLat: isGps ? gpsOrigin.lat : null,
        originLon: isGps ? gpsOrigin.lon : null,
        originLabel: isGps ? gpsOrigin.label : null,
        language,
        transcript: finalTranscript,
        fields: finalFields,
        chosenFacilityId: targetHospitalId,
        noteSeconds: finalSeconds,
        audioBase64,
        audioMimeType: audioBlob?.type || null,
        clinicalReviewConfirmed: true,
        urgencyConfirmed: true,
        incompleteOverrideReason,
      });
      window.dispatchEvent(new Event('refervoice-queue-updated'));
      setSavedOfflineNotice(true);
    } finally {
      setBusy(false);
    }
  }, [
    selectedHospital,
    fallbackDh,
    fields,
    confirmedUrgency,
    clinicalReviewConfirmed,
    incompleteOverrideReason,
    transcript,
    noteSeconds,
    facilityId,
    GPS_ORIGIN_ID,
    gpsOrigin,
    language,
    audioBlob,
    router,
  ]);

  const handleListenVoiceConfirmation = () => {
    if (!isSpeechRecognitionSupported()) {
      setVoiceConfirmHint('Voice commands unavailable in this browser; use the buttons below.');
      return;
    }
    setConfirmListening(true);
    setVoiceConfirmHint('Listening for Yes / Haan / Bhejo or No / Nahi...');

    const handle = startSpeechSession({
      language,
      autoRestart: false,
      onResult: async ({ transcript: spoken, isFinal }) => {
        const cmd = matchVoiceCommand(spoken);
        if (cmd === 'yes') {
          await handle?.stop();
          setConfirmListening(false);
          setVoiceConfirmHint(`Heard "${spoken}" -> Transmitting referral...`);
          handleConfirmAndSend();
          return;
        }
        if (cmd === 'no') {
          await handle?.stop();
          setConfirmListening(false);
          setVoiceConfirmHint(`Heard "${spoken}" -> Returning to edit SBAR card.`);
          setStep('review');
          return;
        }
        if (isFinal && spoken.trim()) {
          setVoiceConfirmHint(
            `Heard "${spoken}" — say Haan / Yes / Bhejo to transmit, or Nahi / No to edit.`
          );
        }
      },
      onError: (_c, msg) => {
        setConfirmListening(false);
        setVoiceConfirmHint(msg);
      },
      onEnd: () => setConfirmListening(false),
    });
    if (handle) speechHandleRef.current = handle;
  };

  if (facilities.length === 0) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-10 sm:px-6">
        <Card>
          <CardHeader>
            <CardTitle>Sync Live Hospitals from OpenStreetMap</CardTitle>
            <CardDescription>
              Zero static dummy data is preloaded. Sync real hospitals around your live GPS or enter
              a city/locality before starting a clinical handoff.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {errorMsg && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Sync Error</AlertTitle>
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={syncingEmptyOsm}
                onClick={() => {
                  if (typeof navigator === 'undefined' || !navigator.geolocation) {
                    setErrorMsg('Browser GPS unavailable; enter a city or pincode below.');
                    return;
                  }
                  setSyncingEmptyOsm(true);
                  navigator.geolocation.getCurrentPosition(
                    async (pos) => {
                      try {
                        await syncOsmFacilities({
                          lat: pos.coords.latitude,
                          lon: pos.coords.longitude,
                          radiusKm: 10,
                        });
                        router.refresh();
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'OSM sync failed.');
                      } finally {
                        setSyncingEmptyOsm(false);
                      }
                    },
                    (err) => {
                      setSyncingEmptyOsm(false);
                      setErrorMsg(err.message);
                    }
                  );
                }}
              >
                <LocateFixed className="h-4 w-4" />
                <span>{syncingEmptyOsm ? 'Syncing Live OSM...' : 'Use Live GPS & Sync (10 km)'}</span>
              </Button>
              <Button asChild variant="outline">
                <Link href="/dashboard">Open Command Center</Link>
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                value={emptySyncQuery}
                onChange={(e) => setEmptySyncQuery(e.target.value)}
                placeholder="Or enter city / locality / PIN (e.g., Bengaluru, Mysuru)..."
              />
              <Button
                type="button"
                variant="secondary"
                disabled={syncingEmptyOsm || !emptySyncQuery.trim()}
                onClick={async () => {
                  setSyncingEmptyOsm(true);
                  setErrorMsg(null);
                  try {
                    await syncOsmFacilities({ query: emptySyncQuery.trim(), radiusKm: 10 });
                    router.refresh();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'OSM sync failed.');
                  } finally {
                    setSyncingEmptyOsm(false);
                  }
                }}
              >
                <RefreshCw className={cn('h-4 w-4', syncingEmptyOsm && 'animate-spin')} />
                <span>Sync OSM</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const stepNumber = STEP_META.findIndex((s) => s.key === step) + 1;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      {/* Enterprise Stepper Header & Session Toolbar */}
      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Badge variant="info">Step {stepNumber} of 6</Badge>
              <Badge variant="secondary" className="tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                <span>{noteSeconds}s elapsed</span>
              </Badge>
              <Badge variant="outline">
                <Languages className="h-3.5 w-3.5" />
                <span>{LANGUAGE_OPTIONS.find((l) => l.code === language)?.nativeLabel}</span>
              </Badge>
            </div>

            {/* Personal Voice Dictionary Dialog */}
            <Dialog>
              <DialogTrigger asChild>
                <Button type="button" variant="outline" size="sm">
                  <BookOpen className="h-4 w-4" />
                  <span>Voice Dictionary ({dictionary.length})</span>
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Personal Clinical Voice Dictionary</DialogTitle>
                  <DialogDescription>
                    Map commonly misheard accent or speech-to-text terms to standardized Latin drug
                    and facility names on this device.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="dict-heard">Heard Phrase</Label>
                    <Input
                      id="dict-heard"
                      placeholder="e.g., mag sulf"
                      value={dictHeard}
                      onChange={(e) => setDictHeard(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="dict-corrected">Standardized Replacement</Label>
                    <Input
                      id="dict-corrected"
                      placeholder="e.g., MgSO4"
                      value={dictCorrected}
                      onChange={(e) => setDictCorrected(e.target.value)}
                    />
                  </div>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={handleAddDictionaryEntry}>
                  <Plus className="h-4 w-4" />
                  <span>Add Mapping</span>
                </Button>
                <Separator />
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {dictionary.map((entry) => (
                    <div
                      key={entry.heard}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm"
                    >
                      <span>
                        <span className="text-slate-500">&ldquo;{entry.heard}&rdquo;</span>{' '}
                        <span className="mx-1.5 text-slate-400">&rarr;</span>
                        <span className="font-semibold text-slate-900">{entry.corrected}</span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => handleRemoveDictionaryEntry(entry.heard)}
                        aria-label={`Remove ${entry.heard}`}
                      >
                        <Trash2 className="h-4 w-4 text-slate-500" />
                      </Button>
                    </div>
                  ))}
                </div>
              </DialogContent>
            </Dialog>
          </div>

          <Progress value={Math.round((stepNumber / 6) * 100)} />

          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
            {STEP_META.map((item, idx) => {
              const isCurrent = item.key === step;
              const isDone = idx + 1 < stepNumber;
              return (
                <div
                  key={item.key}
                  className={cn(
                    'rounded-md px-2 py-1 text-center text-xs font-medium transition-colors',
                    isCurrent
                      ? 'bg-blue-50 font-semibold text-blue-700 ring-1 ring-blue-200'
                      : isDone
                      ? 'bg-emerald-50/70 text-emerald-700'
                      : 'text-slate-400'
                  )}
                >
                  {item.shortLabel}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Alerts & Voice Captions */}
      {spokenCaption && (
        <Alert variant="info">
          <Volume2 className="h-4 w-4" />
          <AlertTitle>System Voice Guidance</AlertTitle>
          <AlertDescription>{spokenCaption}</AlertDescription>
        </Alert>
      )}

      {speechNotice && (
        <Alert variant="warning">
          <MicOff className="h-4 w-4" />
          <AlertTitle>Dictation Input Notice</AlertTitle>
          <AlertDescription>{speechNotice}</AlertDescription>
        </Alert>
      )}

      {errorMsg && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Action Required</AlertTitle>
          <AlertDescription>{errorMsg}</AlertDescription>
        </Alert>
      )}

      {/* STEP 1: VOICE & TEXT CAPTURE */}
      {step === 'capture' && (
        <Card className="shadow-md">
          <CardHeader className="border-b border-slate-100 pb-5">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <CardTitle className="text-xl">Clinical Voice &amp; Note Capture</CardTitle>
                <CardDescription>
                  Speak the patient presentation naturally or enter/dictate into the structured note box.
                </CardDescription>
              </div>
              <div className="w-full sm:w-56">
                <Select
                  value={language}
                  onValueChange={(v) => setLanguage(v as LanguageCode)}
                >
                  <SelectTrigger aria-label="Language">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LANGUAGE_OPTIONS.map((l) => (
                      <SelectItem key={l.code} value={l.code}>
                        {l.nativeLabel} ({l.label})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-5 pt-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="cap-facility">Originating PHC / Clinic or Live GPS</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={locatingGps}
                  onClick={handleCaptureLiveGps}
                >
                  <LocateFixed className="h-3.5 w-3.5 text-blue-600" />
                  <span>{locatingGps ? 'Locating...' : 'Use Live GPS Coordinates'}</span>
                </Button>
              </div>
              <Select value={facilityId} onValueChange={setFacilityId}>
                <SelectTrigger id="cap-facility">
                  <SelectValue placeholder="Select referring facility or capture GPS" />
                </SelectTrigger>
                <SelectContent>
                  {gpsOrigin && (
                    <SelectItem value={GPS_ORIGIN_ID}>{gpsOrigin.label}</SelectItem>
                  )}
                  {(referringFacilities.length > 0 ? referringFacilities : facilities).map((fac) => (
                    <SelectItem key={fac.id} value={fac.id}>
                      {fac.name} ({fac.level})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Input
                  aria-label="Manual latitude"
                  inputMode="decimal"
                  placeholder="Manual latitude"
                  value={manualLat}
                  onChange={(event) => setManualLat(event.target.value)}
                />
                <Input
                  aria-label="Manual longitude"
                  inputMode="decimal"
                  placeholder="Manual longitude"
                  value={manualLon}
                  onChange={(event) => setManualLon(event.target.value)}
                />
                <Button type="button" variant="outline" onClick={handleManualLocation}>
                  Use manual location
                </Button>
              </div>
              <p className="text-xs text-slate-500">
                Registered facility coordinates are used directly. GPS is cached only for 15 minutes when accuracy is within 1 km; straight-line distances are not road travel times.
              </p>
            </div>

            {/* Microphone Capture Console */}
            <div
              className={cn(
                'flex flex-col items-center justify-center gap-3 rounded-xl border p-6 text-center transition-colors',
                isListening
                  ? 'border-rose-300 bg-rose-50/70'
                  : 'border-slate-200 bg-slate-50/60'
              )}
            >
              <Badge variant={sttEngine.configured ? 'success' : 'outline'}>
                <Mic className="h-3 w-3" />
                <span>
                  {sttEngine.configured
                    ? `Multilingual STT: ${sttEngine.model || 'whisper-large-v3-turbo'}`
                    : 'STT: Browser Web Speech (Add GROQ_API_KEY for Whisper Large v3)'}
                </span>
              </Badge>
              <Button
                type="button"
                variant={isListening ? 'destructive' : 'default'}
                size="xl"
                className="w-full max-w-md shadow-sm"
                onClick={handleToggleMic}
                disabled={transcribingExternal || (!sttEngine.configured && !speechSupported && !isListening)}
              >
                <Waveform active={isListening} />
                <span>
                  {transcribingExternal
                    ? 'Transcribing with Whisper Large v3...'
                    : isListening
                    ? 'Stop Recording Note'
                    : 'Start Microphone & Dictate'}
                </span>
              </Button>
              <p className="text-xs text-slate-500">
                {isListening
                  ? 'Recording live speech & original casualty audio clip (capped at 60s)...'
                  : 'Include patient name, age, gestation weeks, complaint, BP/pulse/SpO2, drugs given, and services needed.'}
              </p>
            </div>

            {interimText && (
              <Alert variant="info">
                <Mic className="h-4 w-4" />
                <AlertTitle>Live Speech Stream</AlertTitle>
                <AlertDescription>{interimText}</AlertDescription>
              </Alert>
            )}

            {unclearSpeechWarning && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Unclear or Insufficient Audio</AlertTitle>
                <AlertDescription className="mt-2 flex flex-wrap items-center justify-between gap-3">
                  <span>{unclearSpeechWarning}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setUnclearSpeechWarning(null);
                      setTranscript('');
                      startRecordingSession();
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{ui.retryBtn}</span>
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {languageMismatch && (
              <Alert variant="warning">
                <Languages className="h-4 w-4" />
                <AlertTitle>Detected {languageMismatch.label} Script / Vocabulary</AlertTitle>
                <AlertDescription className="mt-2 flex flex-wrap items-center justify-between gap-3">
                  <span>Switch session language for accurate voice prompts and read-back?</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setLanguage(languageMismatch.suggested)}
                  >
                    Switch to {languageMismatch.label}
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="referral-transcript">
                  Clinical Handoff Transcript (Editable)
                </Label>
                {audioBlob && (
                  <Badge variant="success">
                    <Mic className="h-3 w-3" />
                    <span>Audio Attached ({Math.round(audioBlob.size / 1024)} KB)</span>
                  </Badge>
                )}
              </div>
              <Textarea
                id="referral-transcript"
                value={transcript}
                onChange={(e) => {
                  if (!startTimeRef.current) startTimeRef.current = Date.now();
                  setUsedVoiceCapture(false);
                  liveTranscriptRef.current = e.target.value;
                  setTranscript(e.target.value);
                }}
                placeholder="Type, paste, or dictate clinical handoff note in Hindi, Hinglish, Kannada, Tamil, Telugu, or English..."
              />
            </div>
          </CardContent>

          <CardFooter className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 p-6">
            <Button asChild variant="outline">
              <Link href="/">
                <ArrowLeft className="h-4 w-4" />
                <span>Cancel</span>
              </Link>
            </Button>
            <Button
              type="button"
              variant="success"
              size="lg"
              onClick={handleExtractAndContinue}
              disabled={busy}
            >
              <span>{busy ? 'Extracting Clinical SBAR...' : 'Extract & Verify SBAR'}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* STEP 2: STRUCTURED SBAR REVIEW CARD */}
      {step === 'review' && (
        <Card className="shadow-md">
          <CardHeader className="border-b border-slate-100 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="mb-1 flex items-center gap-2">
                  <CardTitle className="text-xl">Structured SBAR Clinical Verification</CardTitle>
                  <Badge variant="info">Engine: {extractMode}</Badge>
                </div>
                <CardDescription>
                  Verify extracted clinical parameters or dictate a quick correction (e.g., &ldquo;BP 140 by 90&rdquo;).
                </CardDescription>
              </div>
              <Button
                type="button"
                variant={correctingVoice ? 'destructive' : 'secondary'}
                size="sm"
                onClick={handleVoiceCorrectionOnReview}
                disabled={busy}
              >
                <Waveform active={correctingVoice} />
                <span>{correctingVoice ? 'Listening...' : 'Voice Field Correction'}</span>
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-6 pt-6">
            {missingCritical.length > 0 && (
              <Alert variant="warning">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Clinical information needs review before GREEN can be considered</AlertTitle>
                <AlertDescription>
                  Review or complete: {missingCritical.map((field) => CRITICAL_FIELD_LABELS[field] || field).join(', ')}.
                </AlertDescription>
              </Alert>
            )}
            {unclearSpeechWarning && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Voice Correction Unclear</AlertTitle>
                <AlertDescription>{unclearSpeechWarning}</AlertDescription>
              </Alert>
            )}

            {/* Section A: Patient Demographics & Complaint */}
            <div className="space-y-4">
              <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                <Stethoscope className="h-4 w-4 text-blue-600" />
                <span>Patient Presentation &amp; Demographics</span>
              </h4>

              <div className="grid gap-4 sm:grid-cols-12">
                <div className="flex items-start gap-2.5 sm:col-span-6">
                  <FieldStatusIcon filled={Boolean(fields.patientName)} />
                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor="f-name">Patient Full Name *</Label>
                    <Input
                      id="f-name"
                      value={fields.patientName || ''}
                      placeholder="Required — enter patient name"
                      onChange={(e) =>
                        updateFieldsAndMissing((p) => ({
                          ...p,
                          patientName: e.target.value || null,
                        }))
                      }
                    />
                  </div>
                </div>

                <div
                  className={cn(
                    'flex items-start gap-2.5 rounded-lg p-2.5 sm:col-span-3',
                    !vitalsConfirmed && 'border border-amber-300 bg-amber-50/80'
                  )}
                >
                  <FieldStatusIcon filled={fields.age !== null} />
                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor="f-age">
                      Age (Yrs) * {!vitalsConfirmed && <span className="text-amber-700">(Verify)</span>}
                    </Label>
                    <Input
                      id="f-age"
                      type="number"
                      className="tabular-nums"
                      value={fields.age ?? ''}
                      onChange={(e) =>
                        updateFieldsAndMissing((p) => ({
                          ...p,
                          age: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="flex items-start gap-2.5 sm:col-span-3 sm:pt-2.5">
                  <FieldStatusIcon filled={fields.gestationWeeks !== null} />
                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor="f-weeks">Gestation (Wks)</Label>
                    <Input
                      id="f-weeks"
                      type="number"
                      className="tabular-nums"
                      value={fields.gestationWeeks ?? ''}
                      onChange={(e) =>
                        updateFieldsAndMissing((p) => ({
                          ...p,
                          gestationWeeks: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <FieldStatusIcon filled={Boolean(fields.chiefComplaint)} />
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="f-complaint">Chief Obstetric Complaint *</Label>
                  <Input
                    id="f-complaint"
                    value={fields.chiefComplaint || ''}
                    placeholder="e.g., Seizures / eclampsia, Heavy bleeding (PPH), Prolonged labour"
                    onChange={(e) =>
                      updateFieldsAndMissing((p) => ({
                        ...p,
                        chiefComplaint: e.target.value || null,
                      }))
                    }
                  />
                </div>
              </div>
            </div>

            <Separator />

            {/* Section B: Vital Signs (Highlighted Amber until Read-back confirmation) */}
            <div
              className={cn(
                'space-y-4 rounded-xl border p-4',
                !vitalsConfirmed
                  ? 'border-amber-300 bg-amber-50/75'
                  : 'border-emerald-200 bg-emerald-50/40'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FieldStatusIcon
                    filled={fields.vitals.bpSys !== null && fields.vitals.bpDia !== null}
                  />
                  <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <HeartPulse className="h-4 w-4 text-rose-600" />
                    <span>Maternal Vital Signs *</span>
                  </h4>
                </div>
                <Badge variant={vitalsConfirmed ? 'success' : 'warning'}>
                  {vitalsConfirmed ? 'Confirmed' : 'Requires Read-Back Confirmation'}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="f-bpsys">BP Systolic (mmHg)</Label>
                  <Input
                    id="f-bpsys"
                    type="number"
                    className="tabular-nums"
                    value={fields.vitals.bpSys ?? ''}
                    onChange={(e) =>
                      updateFieldsAndMissing((p) => ({
                        ...p,
                        vitals: {
                          ...p.vitals,
                          bpSys: e.target.value ? Number(e.target.value) : null,
                        },
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="f-bpdia">BP Diastolic (mmHg)</Label>
                  <Input
                    id="f-bpdia"
                    type="number"
                    className="tabular-nums"
                    value={fields.vitals.bpDia ?? ''}
                    onChange={(e) =>
                      updateFieldsAndMissing((p) => ({
                        ...p,
                        vitals: {
                          ...p.vitals,
                          bpDia: e.target.value ? Number(e.target.value) : null,
                        },
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="f-pulse">Pulse (bpm)</Label>
                  <Input
                    id="f-pulse"
                    type="number"
                    className="tabular-nums"
                    value={fields.vitals.pulse ?? ''}
                    onChange={(e) =>
                      updateFieldsAndMissing((p) => ({
                        ...p,
                        vitals: {
                          ...p.vitals,
                          pulse: e.target.value ? Number(e.target.value) : null,
                        },
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="f-spo2">SpO2 (%)</Label>
                  <Input
                    id="f-spo2"
                    type="number"
                    className="tabular-nums"
                    value={fields.vitals.spo2 ?? ''}
                    onChange={(e) =>
                      updateFieldsAndMissing((p) => ({
                        ...p,
                        vitals: {
                          ...p.vitals,
                          spo2: e.target.value ? Number(e.target.value) : null,
                        },
                      }))
                    }
                  />
                </div>
              </div>
            </div>

            <Separator />

            {/* Section C: Stabilization & Treatments Given */}
            <div className="flex items-start gap-2.5">
              <FieldStatusIcon filled={fields.treatmentGiven.length > 0} />
              <div className="flex-1 space-y-3">
                <Label className="text-sm font-semibold text-slate-900">
                  Pre-Referral Stabilization &amp; Drugs Administered *
                </Label>
                <div className="flex flex-wrap gap-2">
                  {COMMON_DRUGS.map((drug) => {
                    const selected = fields.treatmentGiven.includes(drug);
                    return (
                      <Button
                        key={drug}
                        type="button"
                        size="sm"
                        variant={selected ? 'default' : 'outline'}
                        onClick={() =>
                          updateFieldsAndMissing((p) => ({
                            ...p,
                            treatmentGiven: selected
                              ? p.treatmentGiven.filter((d) => d !== drug)
                              : [...p.treatmentGiven, drug],
                          }))
                        }
                      >
                        {drug}
                      </Button>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Add custom medication or intervention..."
                    value={customDrugInput}
                    onChange={(e) => setCustomDrugInput(e.target.value)}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      if (!customDrugInput.trim()) return;
                      updateFieldsAndMissing((p) => ({
                        ...p,
                        treatmentGiven: [
                          ...new Set([...p.treatmentGiven, customDrugInput.trim()]),
                        ],
                      }));
                      setCustomDrugInput('');
                    }}
                  >
                    <Plus className="h-4 w-4" />
                    <span>Add</span>
                  </Button>
                </div>
              </div>
            </div>

            <Separator />

            {/* Section D: Required Hospital Services & Logistics */}
            <div className="flex items-start gap-2.5">
              <FieldStatusIcon filled={fields.serviceNeeded.length > 0} />
              <div className="flex-1 space-y-3">
                <Label className="text-sm font-semibold text-slate-900">
                  Required Receiving Hospital Capabilities *
                </Label>
                <div className="flex flex-wrap gap-2">
                  {ALL_SERVICES.map((svc) => {
                    const selected = fields.serviceNeeded.includes(svc);
                    return (
                      <Button
                        key={svc}
                        type="button"
                        size="sm"
                        variant={selected ? 'default' : 'outline'}
                        onClick={() =>
                          updateFieldsAndMissing((p) => ({
                            ...p,
                            serviceNeeded: selected
                              ? p.serviceNeeded.filter((s) => s !== svc)
                              : [...p.serviceNeeded, svc],
                          }))
                        }
                      >
                        {formatServiceName(svc)}
                      </Button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid gap-4 pt-2 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="f-scheme">Financial Scheme</Label>
                <Select
                  value={fields.scheme || '__any__'}
                  onValueChange={(val) =>
                    updateFieldsAndMissing((p) => ({
                      ...p,
                      scheme: val === '__any__' ? null : val,
                    }))
                  }
                >
                  <SelectTrigger id="f-scheme">
                    <SelectValue placeholder="Any / Unspecified" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__any__">Any / Unspecified</SelectItem>
                    <SelectItem value="PMJAY">Ayushman Bharat (PMJAY)</SelectItem>
                    <SelectItem value="state scheme">State Health Scheme</SelectItem>
                    <SelectItem value="cash">Self-Pay / Cash</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="f-transport">Ambulance / Transport</Label>
                <Input
                  id="f-transport"
                  value={fields.transport || ''}
                  placeholder="e.g., 108 Ambulance"
                  onChange={(e) =>
                    updateFieldsAndMissing((p) => ({ ...p, transport: e.target.value || null }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="f-callback">Referrer Callback Phone</Label>
                <Input
                  id="f-callback"
                  className="tabular-nums"
                  value={fields.callback || ''}
                  placeholder="10-digit mobile"
                  onChange={(e) =>
                    updateFieldsAndMissing((p) => ({ ...p, callback: e.target.value || null }))
                  }
                />
              </div>
            </div>
          </CardContent>

          <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 p-6">
            <Button type="button" variant="outline" onClick={() => setStep('capture')}>
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Transcript</span>
            </Button>
            <Button type="button" size="lg" onClick={handleReviewContinue}>
              <span>
                {missingCritical.length > 0
                  ? `Complete ${missingCritical.length} Missing Triage Field(s)`
                  : ui.continueBtn}
              </span>
              <ArrowRight className="h-4 w-4" />
            </Button>
            {missingCritical.length > 0 &&
              (urgencySuggestion.level === 'RED' || urgencySuggestion.level === 'AMBER') && (
                <Button type="button" variant="destructive" onClick={handleEmergencyReview}>
                  Review known {urgencySuggestion.level} risk now
                </Button>
              )}
          </CardFooter>
        </Card>
      )}

      {/* STEP 3: GUIDED FOLLOW-UP LOOP */}
      {step === 'followup' && currentFollowUpField && (
        <Card className="shadow-md">
          <CardHeader className="border-b border-slate-100 pb-5">
            <div className="flex items-center justify-between gap-2">
              <Badge variant="warning">
                Missing Critical Parameter ({missingCritical.length} remaining)
              </Badge>
              <Button type="button" variant="ghost" size="sm" onClick={() => setStep('review')}>
                Edit Full SBAR Card
              </Button>
            </div>
            <CardTitle className="pt-2 text-xl">{followUpPromptText}</CardTitle>
            <CardDescription>
              Respond by voice or enter the value below to complete mandatory clinical handoff data.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5 pt-6">
            {unclearSpeechWarning && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Unclear Voice Response</AlertTitle>
                <AlertDescription>{unclearSpeechWarning}</AlertDescription>
              </Alert>
            )}

            <Button
              type="button"
              variant={followUpListening ? 'destructive' : 'default'}
              size="xl"
              className="w-full"
              onClick={handleFollowUpSpeak}
              disabled={busy}
            >
              <Waveform active={followUpListening} />
              <span>{followUpListening ? 'Listening for Answer...' : 'Speak Response'}</span>
            </Button>

            <div className="space-y-2">
              <Label htmlFor="followup-input">Or enter response manually</Label>
              <Input
                id="followup-input"
                value={followUpAnswer}
                onChange={(e) => setFollowUpAnswer(e.target.value)}
                placeholder="Type clinical parameter..."
              />
            </div>
          </CardContent>

          <CardFooter className="flex justify-end border-t border-slate-100 bg-slate-50/50 p-6">
            <Button
              type="button"
              variant="success"
              size="lg"
              disabled={busy || !followUpAnswer.trim()}
              onClick={() => handleFollowUpSubmit(followUpAnswer)}
            >
              <span>{busy ? 'Recording...' : 'Save & Continue'}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* STEP 4: CLINICAL ACUITY CONFIRMATION */}
      {step === 'urgency' && (
        <Card className="shadow-md">
          <CardHeader className="border-b border-slate-100 pb-5">
            <CardTitle className="text-xl">Clinician Triage Acuity Sign-Off</CardTitle>
            <CardDescription>
              Decision support suggests acuity from vitals and obstetric red flags; the referring
              clinician always confirms final triage priority.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5 pt-6">
            <Alert variant="info">
              <ShieldAlert className="h-4 w-4" />
              <AlertTitle>
                Assessment: {urgencySuggestion.level === 'INCOMPLETE'
                  ? 'Insufficient information to suggest GREEN'
                  : `Suggested ${urgencySuggestion.level} priority`}
              </AlertTitle>
              <AlertDescription>{urgencySuggestion.reason}</AlertDescription>
            </Alert>

            <Button
              type="button"
              role="checkbox"
              aria-checked={clinicalReviewConfirmed}
              variant={clinicalReviewConfirmed ? 'success' : 'outline'}
              className="h-auto w-full justify-start whitespace-normal py-3 text-left"
              onClick={() => {
                const next = !clinicalReviewConfirmed;
                setClinicalReviewConfirmed(next);
                if (!next) {
                  setConfirmedUrgency(null);
                  setIncompleteOverrideReason('');
                }
              }}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                I reviewed the available patient information and the values shown above.
                This confirms my review; the software is not a diagnosis.
              </span>
            </Button>

            {urgencySuggestion.missingCritical.length > 0 && (
              <Alert variant="warning">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Review these critical handoff fields</AlertTitle>
                <AlertDescription>
                  {urgencySuggestion.missingCritical
                    .map((field) => CRITICAL_FIELD_LABELS[field] || field)
                    .join(', ')}
                  . Complete the guided follow-up where possible. A clinician may proceed with a
                  known RED or AMBER emergency after recording the reason below.
                </AlertDescription>
              </Alert>
            )}

            {urgencySuggestion.missingCritical.length > 0 && (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50/70 p-4">
                <Label htmlFor="incomplete-override-reason">
                  Clinician review reason for incomplete emergency dispatch
                </Label>
                <Textarea
                  id="incomplete-override-reason"
                  value={incompleteOverrideReason}
                  onChange={(e) => setIncompleteOverrideReason(e.target.value)}
                  placeholder="Document why dispatch must proceed before all critical fields are available."
                  className="min-h-20 bg-white"
                />
              </div>
            )}

            <div className="grid gap-3">
              {(
                [
                  {
                    level: 'RED' as UrgencyLevel,
                    title: 'RED — Immediate Emergency Resuscitation',
                    desc: 'Severe hypertension (BP >= 160/110), eclampsia/seizures, PPH/heavy haemorrhage, or SpO2 < 90%.',
                    badgeVariant: 'critical' as const,
                    accentBorder: 'border-l-4 border-l-rose-600',
                  },
                  {
                    level: 'AMBER' as UrgencyLevel,
                    title: 'AMBER — Urgent Specialist Transfer',
                    desc: 'BP 140–159 / 90–109 mmHg, obstructed/prolonged labour, PROM, or maternal fever with tachycardia.',
                    badgeVariant: 'warning' as const,
                    accentBorder: 'border-l-4 border-l-amber-500',
                  },
                  {
                    level: 'GREEN' as UrgencyLevel,
                    title: 'GREEN — Stable Clinical Transfer',
                    desc: 'Stable maternal vitals without immediate life-threatening red flags.',
                    badgeVariant: 'success' as const,
                    accentBorder: 'border-l-4 border-l-emerald-600',
                  },
                ] as const
              ).map((opt) => {
                const isSelected = confirmedUrgency === opt.level;
                const greenUnavailable =
                  opt.level === 'GREEN' &&
                  (urgencySuggestion.missingCritical.length > 0 || !clinicalReviewConfirmed);
                return (
                  <Card
                    key={opt.level}
                    role="radio"
                    tabIndex={0}
                    aria-checked={isSelected}
                    aria-disabled={greenUnavailable}
                    onClick={() => {
                      if (!greenUnavailable) setConfirmedUrgency(opt.level);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (!greenUnavailable) setConfirmedUrgency(opt.level);
                      }
                    }}
                    className={cn(
                      'transition-all',
                      greenUnavailable ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                      opt.accentBorder,
                      isSelected
                        ? 'border-blue-600 bg-blue-50/40 ring-2 ring-blue-600/20'
                        : 'hover:bg-slate-50'
                    )}
                  >
                    <CardContent className="flex flex-col gap-2 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant={opt.badgeVariant}>{opt.title}</Badge>
                        {isSelected && (
                          <span className="flex items-center gap-1 text-xs font-semibold text-blue-700">
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Confirmed</span>
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-slate-600">{opt.desc}</p>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </CardContent>

          <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 p-6">
            <Button type="button" variant="outline" onClick={() => setStep('review')}>
              <ArrowLeft className="h-4 w-4" />
              <span>Back to SBAR Card</span>
            </Button>
            <Button
              type="button"
              size="lg"
              onClick={() => handleFindHospitals()}
              disabled={
                busy ||
                !clinicalReviewConfirmed ||
                !confirmedUrgency ||
                (urgencySuggestion.missingCritical.length > 0 &&
                  (confirmedUrgency === 'GREEN' || !incompleteOverrideReason.trim()))
              }
            >
              <Building2 className="h-4 w-4" />
              <span>{busy ? 'Querying Network...' : 'Match Capable Receiving Hospitals'}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* STEP 5: CAPABLE HOSPITALS ROUTING */}
      {step === 'hospitals' && (
        <Card className="shadow-md">
          <CardHeader className="border-b border-slate-100 pb-5">
            <CardTitle className="text-xl">Capable Receiving Hospital Selection</CardTitle>
            <CardDescription>
              Matched against the PostgreSQL facility directory by clinical capability, then ranked by straight-line distance. Capacity is shown as unknown unless staff have verified it; this is not road distance or travel time.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4 pt-6">
            {matches.length > 0 ? (
              <div className="space-y-3">
                {matches.every((m) => m.matchTier && m.matchTier !== 'exact') && (
                  <Alert variant="warning">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertTitle>Partial / Unverified OpenStreetMap Capabilities</AlertTitle>
                    <AlertDescription>
                      No nearby hospital had all requested specialties and scheme pre-verified on
                      OpenStreetMap. Showing the closest open receiving hospitals ranked by verified
                      matches and distance — confirm unverified capabilities by phone or update them
                      in the Command Center.
                    </AlertDescription>
                  </Alert>
                )}
                {matches.map((hosp, index) => {
                  const isSelected = selectedHospitalId === hosp.id;
                  const capVariant = hosp.capacityVerified !== true
                    ? 'secondary'
                    : hosp.capacity === 'available'
                      ? 'success'
                      : hosp.capacity === 'limited'
                      ? 'warning'
                      : 'critical';

                  return (
                    <Card
                      key={hosp.id}
                      role="radio"
                      tabIndex={0}
                      aria-checked={isSelected}
                      onClick={() => setSelectedHospitalId(hosp.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedHospitalId(hosp.id);
                        }
                      }}
                      className={cn(
                        'cursor-pointer transition-all',
                        isSelected
                          ? 'border-blue-600 bg-blue-50/40 ring-2 ring-blue-600/20'
                          : 'hover:border-slate-300 hover:bg-slate-50/70'
                      )}
                    >
                      <CardContent className="space-y-3 p-5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="secondary">#{index + 1} Match</Badge>
                              <Badge variant="outline">{hosp.level}</Badge>
                              {hosp.matchTier === 'partial' && (
                                <Badge variant="warning">Partial Match</Badge>
                              )}
                              {hosp.matchTier === 'nearby' && (
                                <Badge variant="warning">Nearby — Confirm Capabilities</Badge>
                              )}
                              {hosp.capabilitiesVerified ? (
                                <Badge variant="success">
                                  <ShieldCheck className="h-3 w-3" />
                                  <span>Capabilities Verified</span>
                                </Badge>
                              ) : (
                                <Badge variant="warning">OSM Unverified</Badge>
                              )}
                              <span className="text-xs text-slate-500">{hosp.updatedAgo}</span>
                            </div>
                            <h3 className="text-lg font-bold text-slate-900">{hosp.name}</h3>
                            <p className="flex items-center gap-1.5 text-xs text-slate-500">
                              <MapPin className="h-3.5 w-3.5 shrink-0" />
                              <span>{hosp.address}</span>
                            </p>
                            <p className="text-xs text-slate-600">{hosp.reason}</p>
                          </div>

                          <div className="flex flex-col items-end gap-1.5">
                            <Badge variant="info" className="tabular-nums text-sm">
                              {hosp.distanceKm} km
                            </Badge>
                            <Badge variant={capVariant} className="tabular-nums">
                              {hosp.capacityVerified === true ? hosp.capacity.toUpperCase() : 'CAPACITY UNKNOWN'} •{' '}
                              {hosp.beds > 0 ? `${hosp.beds} listed beds` : 'Bed count unverified'}
                            </Badge>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {hosp.services.map((svc) => (
                            <Badge key={svc} variant="secondary" className="font-normal">
                              {formatServiceName(svc)}
                            </Badge>
                          ))}
                          {(hosp.unverifiedServices || []).map((svc) => (
                            <Badge
                              key={`unverified-${svc}`}
                              variant="outline"
                              className="border-amber-300 text-amber-700 font-normal"
                            >
                              {formatServiceName(svc)} (unverified)
                            </Badge>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                          <span>
                            <strong>Schemes:</strong> {hosp.schemes.join(', ')}
                          </span>
                          <div className="flex items-center gap-2">
                            <Button
                              asChild
                              variant="outline"
                              size="sm"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <a
                                href={`https://www.openstreetmap.org/directions?to=${hosp.lat},${hosp.lon}`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Navigation className="h-3.5 w-3.5" />
                                <span>OSM Map</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </Button>
                            {isSelected && (
                              <span className="flex items-center gap-1 font-semibold text-blue-700">
                                <CheckCircle2 className="h-4 w-4" />
                                <span>Selected Destination</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-4">
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Zero Hospitals Matched Strict Capability &amp; Bed Filters</AlertTitle>
                  <AlertDescription>
                    {fallbackDh?.reason ||
                      'Contact the nearest District Hospital triage desk directly by phone.'}
                  </AlertDescription>
                </Alert>

                {fallbackDh && (
                  <Card className="border-rose-200 bg-rose-50/30">
                    <CardHeader className="pb-3">
                      <div className="flex items-center justify-between">
                        <Badge variant="outline">{fallbackDh.level} Fallback</Badge>
                        <Badge variant="info" className="tabular-nums">
                          {fallbackDh.distanceKm} km
                        </Badge>
                      </div>
                      <CardTitle>{fallbackDh.name}</CardTitle>
                      <CardDescription>{fallbackDh.address}</CardDescription>
                    </CardHeader>
                    <CardFooter className="flex flex-wrap gap-3">
                      {fallbackDh.telHref ? (
                        <Button asChild variant="destructive" className="flex-1">
                          <a href={fallbackDh.telHref}>
                            <PhoneCall className="h-4 w-4" />
                            <span>Call Emergency Desk ({fallbackDh.phone})</span>
                          </a>
                        </Button>
                      ) : (
                        <Badge variant="warning">
                          Phone unverified on OpenStreetMap — verify in Command Center
                        </Badge>
                      )}
                      <Button asChild variant="outline">
                        <a
                          href={fallbackDh.mapsHref}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Navigation className="h-4 w-4" />
                          <span>OpenStreetMap Directions</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </Button>
                      <Button asChild variant="secondary">
                        <Link href="/dashboard">Verify Hospital Capabilities</Link>
                      </Button>
                      {fields.scheme && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            updateFieldsAndMissing((p) => ({ ...p, scheme: null }));
                            handleFindHospitals(null);
                          }}
                        >
                          Retry Without Scheme Filter
                        </Button>
                      )}
                    </CardFooter>
                  </Card>
                )}
              </div>
            )}
          </CardContent>

          <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 p-6">
            <Button type="button" variant="outline" onClick={() => setStep('urgency')}>
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Acuity</span>
            </Button>
            {(matches.length > 0 || fallbackDh) && (
              <Button
                type="button"
                size="lg"
                disabled={!selectedHospitalId && !fallbackDh}
                onClick={() => setStep('readback')}
              >
                <span>Proceed to Read-Back Sign-Off</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            )}
          </CardFooter>
        </Card>
      )}

      {/* STEP 6: CLOSED-LOOP READ-BACK & TRANSMISSION */}
      {step === 'readback' && (
        <Card className="border-blue-200 shadow-lg">
          <CardHeader className="border-b border-slate-100 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="warning">Closed-Loop Pre-Transmission Check</Badge>
              <Badge
                variant={
                  !confirmedUrgency
                    ? 'warning'
                    : confirmedUrgency === 'RED'
                    ? 'critical'
                    : confirmedUrgency === 'AMBER'
                    ? 'warning'
                    : 'success'
                }
              >
                Acuity: {confirmedUrgency || 'Not confirmed'}
              </Badge>
            </div>
            <CardTitle className="pt-2 text-xl">Verify Vitals &amp; Confirm Referral Dispatch</CardTitle>
            <CardDescription>
              ReferVoice never auto-sends. Confirm highlighted patient numbers by button or voice command.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5 pt-6">
            <div
              className={cn(
                'rounded-xl border p-5 transition-colors',
                vitalsConfirmed
                  ? 'border-emerald-300 bg-emerald-50/70'
                  : 'border-amber-400 bg-amber-50/90'
              )}
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-900">
                  {vitalsConfirmed
                    ? 'Vitals Verified ✓'
                    : 'Verify Highlighted Age & Maternal Vitals'}
                </span>
                <HeartPulse className="h-4 w-4 text-amber-700" />
              </div>

              <div className="grid gap-4 sm:grid-cols-4">
                <div>
                  <span className="text-xs text-slate-500">Patient</span>
                  <p className="font-bold text-slate-900">{fields.patientName || 'Unknown'}</p>
                </div>
                <div>
                  <span className="text-xs text-slate-500">Age / Gestation</span>
                  <p className="font-bold tabular-nums text-slate-900">
                    {fields.age ?? '?'} yrs
                    {fields.gestationWeeks ? ` • ${fields.gestationWeeks} wks` : ''}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-slate-500">Blood Pressure</span>
                  <p className="font-bold tabular-nums text-slate-900">
                    {fields.vitals.bpSys ?? '?'}/{fields.vitals.bpDia ?? '?'} mmHg
                  </p>
                </div>
                <div>
                  <span className="text-xs text-slate-500">Pulse / SpO2{fields.vitals.temp ? ' / Temp' : ''}</span>
                  <p className="font-bold tabular-nums text-slate-900">
                    {fields.vitals.pulse ?? '—'} bpm • {fields.vitals.spo2 ?? '—'}%
                    {fields.vitals.temp ? ` • ${fields.vitals.temp}°` : ''}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <span className="text-xs font-medium text-slate-500">Chief Complaint</span>
                <p className="font-semibold text-slate-900">
                  {fields.chiefComplaint || 'Not recorded'}
                </p>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500">Receiving Destination</span>
                <p className="font-semibold text-slate-900">
                  {selectedHospital?.name || fallbackDh?.name || 'District Hospital'}
                </p>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500">Stabilization Given</span>
                <p className="font-semibold text-slate-900">
                  {fields.treatmentGiven.length > 0
                    ? fields.treatmentGiven.join(', ')
                    : 'None recorded'}
                </p>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500">Services Needed</span>
                <p className="font-semibold text-slate-900">
                  {fields.serviceNeeded.length > 0
                    ? fields.serviceNeeded.map(formatServiceName).join(', ')
                    : 'General obstetric evaluation'}
                </p>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500">Transport &amp; Coverage Scheme</span>
                <p className="font-semibold text-slate-900">
                  {[fields.transport, fields.scheme].filter(Boolean).join(' • ') || 'Not specified'}
                </p>
              </div>
            </div>

            {missingCritical.length > 0 && (
              <Alert variant="warning">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Incomplete clinical assessment</AlertTitle>
                <AlertDescription>
                  {missingCritical.map((field) => CRITICAL_FIELD_LABELS[field] || field).join(', ')}
                  {' '}remain unrecorded or invalid. Dispatch requires a clinician-selected RED or AMBER
                  urgency and the documented emergency review reason shown in the previous step.
                  {incompleteOverrideReason.trim() && (
                    <p className="mt-2"><strong>Review reason:</strong> {incompleteOverrideReason.trim()}</p>
                  )}
                </AlertDescription>
              </Alert>
            )}

            <Alert variant="info">
              <Volume2 className="h-4 w-4" />
              <AlertTitle>{ui.readBackAskSend}</AlertTitle>
              <AlertDescription className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => announce(readBackSummaryText)}
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Replay Read-Back</span>
                </Button>
                <Button
                  type="button"
                  variant={confirmListening ? 'destructive' : 'secondary'}
                  size="sm"
                  onClick={handleListenVoiceConfirmation}
                  disabled={busy}
                >
                  <Waveform active={confirmListening} />
                  <span>{confirmListening ? 'Listening...' : 'Voice Confirm (Yes / No)'}</span>
                </Button>
                {voiceConfirmHint && (
                  <span className="w-full pt-1 text-xs font-medium text-blue-900">
                    {voiceConfirmHint}
                  </span>
                )}
              </AlertDescription>
            </Alert>

            {savedOfflineNotice && (
              <Alert variant="warning">
                <CloudOff className="h-4 w-4" />
                <AlertTitle>Saved to Local Offline Queue</AlertTitle>
                <AlertDescription className="mt-2 space-y-3">
                  <p>
                    Saved, will send when online. Your handoff packet is stored securely on this
                    device and will transmit automatically on reconnect.
                  </p>
                  <Button asChild size="sm">
                    <Link href="/">Return to Referral Intake</Link>
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </CardContent>

          {!savedOfflineNotice && (
            <CardFooter className="flex flex-col-reverse gap-3 border-t border-slate-100 bg-slate-50/50 p-6 sm:flex-row sm:justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  stopSpeaking();
                  setStep('review');
                }}
                disabled={busy}
              >
                <ArrowLeft className="h-4 w-4" />
                <span>No — Edit SBAR Details</span>
              </Button>
              <Button
                type="button"
                variant="success"
                size="xl"
                onClick={handleConfirmAndSend}
                disabled={busy}
              >
                <Send className="h-5 w-5" />
                <span>{busy ? 'Transmitting Pre-Alert...' : ui.sendBtn}</span>
              </Button>
            </CardFooter>
          )}
        </Card>
      )}
    </div>
  );
}
