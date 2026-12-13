'use client';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileAudio,
  HeartPulse,
  HelpCircle,
  Phone,
  Send,
  ShieldCheck,
  Stethoscope,
  XCircle,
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { Waveform } from '@/components/Waveform';
import {
  fetchSttStatus,
  respondToReferral,
  submitReferralOutcome,
  transcribeAudioClip,
} from '@/lib/api';
import { formatServiceName } from '@/lib/i18n';
import {
  AudioRecorderHandle,
  isSpeechRecognitionSupported,
  SpeechSessionHandle,
  startAudioClipRecorder,
  startSpeechSession,
} from '@/lib/speech';
import { FacilityDTO, ReferralDTO } from '@/lib/types';

export function ReceiverViewClient({
  initialReferral,
  referrerFacility,
  chosenFacility,
  accessToken,
}: {
  initialReferral: ReferralDTO;
  referrerFacility: FacilityDTO | null;
  chosenFacility: FacilityDTO | null;
  accessToken?: string | null;
}) {
  const [referral, setReferral] = useState<ReferralDTO>(initialReferral);
  const [responseNote, setResponseNote] = useState('');
  const [outcomeText, setOutcomeText] = useState(initialReferral.outcomeText || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [listeningOutcome, setListeningOutcome] = useState(false);
  const [transcribingOutcome, setTranscribingOutcome] = useState(false);
  const [sttConfigured, setSttConfigured] = useState(false);
  const speechRef = useRef<SpeechSessionHandle | null>(null);
  const outcomeRecorderRef = useRef<AudioRecorderHandle | null>(null);
  const outcomePrefixRef = useRef('');

  useEffect(() => {
    fetchSttStatus()
      .then((s) => setSttConfigured(s.configured))
      .catch(() => {});
    return () => {
      speechRef.current?.stop();
      outcomeRecorderRef.current?.stop();
    };
  }, []);

  const handleRespond = async (action: 'accept' | 'need_info' | 'declined') => {
    setBusy(true);
    setActionMsg(null);
    setError(null);
    try {
      const { referral: updated } = await respondToReferral(
        referral.id,
        action,
        responseNote.trim() || undefined,
        accessToken
      );
      setReferral(updated);
      setActionMsg(`Casualty disposition recorded: ${updated.status.toUpperCase()}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record disposition.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleOutcomeVoice = async () => {
    if (listeningOutcome) {
      setListeningOutcome(false);
      if (speechRef.current) {
        try {
          await speechRef.current.stop();
        } catch {
          // ignore
        }
        speechRef.current = null;
      }
      let recordedBlob: Blob | null = null;
      if (outcomeRecorderRef.current) {
        recordedBlob = await outcomeRecorderRef.current.stop();
        outcomeRecorderRef.current = null;
      }
      if (sttConfigured && recordedBlob && recordedBlob.size > 0) {
        setTranscribingOutcome(true);
        setError(null);
        try {
          const res = await transcribeAudioClip(recordedBlob, 'en', 'outcome');
          if (res.transcript.trim()) {
            const combined = [outcomePrefixRef.current, res.transcript.trim()]
              .filter(Boolean)
              .join(' ')
              .trim();
            setOutcomeText(combined);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Whisper transcription failed.');
        } finally {
          setTranscribingOutcome(false);
        }
      }
      return;
    }

    const browserSupported = isSpeechRecognitionSupported();
    if (!sttConfigured && !browserSupported) {
      setError('Web Speech API is unavailable in this browser. Enter outcome summary below.');
      return;
    }

    const prefix = outcomeText.trim();
    outcomePrefixRef.current = prefix;
    setError(null);

    if (sttConfigured) {
      const rec = await startAudioClipRecorder(() => {});
      outcomeRecorderRef.current = rec;
    }

    if (browserSupported) {
      const handle = startSpeechSession({
        language: 'en',
        autoRestart: true,
        onResult: ({ fullText }) => {
          const combined = [prefix, fullText].filter(Boolean).join(' ').trim();
          setOutcomeText(combined);
        },
        onError: (_c, msg) => {
          if (!sttConfigured) {
            setListeningOutcome(false);
            setError(msg);
          }
        },
        onEnd: () => {
          if (!sttConfigured) setListeningOutcome(false);
        },
      });
      if (handle) speechRef.current = handle;
    }

    if (outcomeRecorderRef.current || speechRef.current) {
      setListeningOutcome(true);
    } else {
      setError('Microphone permission was denied or no microphone was detected.');
    }
  };

  const handleSaveOutcome = async () => {
    if (!outcomeText.trim()) return;
    setBusy(true);
    setError(null);
    setActionMsg(null);
    try {
      const { referral: updated } = await submitReferralOutcome(
        referral.id,
        outcomeText.trim(),
        accessToken
      );
      setReferral(updated);
      setActionMsg('Clinical outcome transmitted back to referring facility.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save outcome.');
    } finally {
      setBusy(false);
    }
  };

  const f = referral.fields;
  const urgency = f?.urgency || 'GREEN';
  const urgencyVariant =
    urgency === 'RED' ? 'critical' : urgency === 'AMBER' ? 'warning' : 'success';

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Top Casualty Triage Patient Banner */}
      <Card className="shadow-sm">
        <CardContent className="flex flex-col justify-between gap-4 p-6 lg:flex-row lg:items-center">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={urgencyVariant}>URGENCY: {urgency}</Badge>
              <Badge variant="info">Status: {referral.status.toUpperCase()}</Badge>
              <Badge variant="outline">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>Direct Casualty Link</span>
              </Badge>
              {referral.noteSeconds ? (
                <span className="inline-flex items-center gap-1 text-xs text-slate-500 tabular-nums">
                  <Clock className="h-3.5 w-3.5" />
                  <span>Captured in {referral.noteSeconds}s</span>
                </span>
              ) : null}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Incoming Patient SBAR — {f.patientName || 'Unnamed Patient'}
            </h1>
            <p className="text-sm text-slate-600">
              Originating Location:{' '}
              <strong className="text-slate-900">
                {referrerFacility?.name ||
                  referral.referrerFacilityName ||
                  referral.originLabel ||
                  'Live Field GPS Origin'}
              </strong>{' '}
              &rarr; Destination:{' '}
              <strong className="text-slate-900">
                {chosenFacility?.name || referral.chosenFacilityId || 'Unassigned'}
              </strong>
            </p>
          </div>

          <Button asChild variant="outline" size="sm">
            <Link href={`/status/${referral.id}`}>
              <span>Referrer Status Tracker</span>
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      {actionMsg && (
        <Alert variant="success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Update Recorded</AlertTitle>
          <AlertDescription>{actionMsg}</AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* 2x2 SBAR Clinical Matrix */}
      <div className="grid gap-6 md:grid-cols-2" aria-label="SBAR clinical handoff">
        {/* S — SITUATION */}
        <Card className="border-t-4 border-t-blue-600">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <Badge variant="info">S — SITUATION</Badge>
              <Stethoscope className="h-4 w-4 text-blue-600" />
            </div>
            <CardTitle className="pt-1 text-lg">Presentation &amp; Demographics</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3">
              <div>
                <span className="text-xs text-slate-500">Age</span>
                <p className="font-bold tabular-nums text-slate-900">{f.age ?? '—'} yrs</p>
              </div>
              <div>
                <span className="text-xs text-slate-500">Sex</span>
                <p className="font-bold text-slate-900">{f.sex || '—'}</p>
              </div>
              <div>
                <span className="text-xs text-slate-500">Gestation</span>
                <p className="font-bold tabular-nums text-slate-900">
                  {f.gestationWeeks ? `${f.gestationWeeks} wks` : '—'}
                </p>
              </div>
            </div>
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Chief Complaint
              </span>
              <p className="mt-0.5 text-base font-semibold text-slate-900">
                {f.chiefComplaint || 'Not stated'}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* B — BACKGROUND */}
        <Card className="border-t-4 border-t-slate-600">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <Badge variant="secondary">B — BACKGROUND</Badge>
              <Building2 className="h-4 w-4 text-slate-600" />
            </div>
            <CardTitle className="pt-1 text-lg">Onset, Transport &amp; Callback</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3">
              <div>
                <span className="text-xs text-slate-500">Symptom Onset</span>
                <p className="font-semibold text-slate-900">{f.onsetTime || 'Not stated'}</p>
              </div>
              <div>
                <span className="text-xs text-slate-500">Transport Mode</span>
                <p className="font-semibold text-slate-900">{f.transport || 'Not stated'}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div>
                <span className="text-xs text-slate-500">Coverage Scheme</span>
                <p className="font-semibold text-slate-900">{f.scheme || 'Unspecified'}</p>
              </div>
              {f.callback && (
                <Button asChild variant="outline" size="sm">
                  <a href={`tel:${f.callback.replace(/[^+\d]/g, '')}`}>
                    <Phone className="h-3.5 w-3.5" />
                    <span className="tabular-nums">Call Referrer ({f.callback})</span>
                  </a>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* A — ASSESSMENT */}
        <Card className="border-t-4 border-t-rose-600">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <Badge variant="critical">A — ASSESSMENT</Badge>
              <HeartPulse className="h-4 w-4 text-rose-600" />
            </div>
            <CardTitle className="pt-1 text-lg">Vital Signs &amp; Pre-Hospital Stabilization</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                <span className="text-xs text-slate-500">Blood Pressure</span>
                <p className="text-base font-bold tabular-nums text-slate-900">
                  {f.vitals?.bpSys && f.vitals?.bpDia
                    ? `${f.vitals.bpSys}/${f.vitals.bpDia}`
                    : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                <span className="text-xs text-slate-500">Pulse</span>
                <p className="text-base font-bold tabular-nums text-slate-900">
                  {f.vitals?.pulse ? `${f.vitals.pulse} bpm` : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                <span className="text-xs text-slate-500">SpO2</span>
                <p className="text-base font-bold tabular-nums text-slate-900">
                  {f.vitals?.spo2 ? `${f.vitals.spo2}%` : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                <span className="text-xs text-slate-500">Temperature</span>
                <p className="text-base font-bold tabular-nums text-slate-900">
                  {f.vitals?.temp ?? '—'}
                </p>
              </div>
            </div>

            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Treatments &amp; Medications Given
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {f.treatmentGiven?.length ? (
                  f.treatmentGiven.map((drug) => (
                    <Badge key={drug} variant="secondary">
                      {drug}
                    </Badge>
                  ))
                ) : (
                  <span className="text-slate-500">None recorded</span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* R — RECOMMENDATION */}
        <Card className="border-t-4 border-t-emerald-600">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <Badge variant="success">R — RECOMMENDATION</Badge>
              <Activity className="h-4 w-4 text-emerald-600" />
            </div>
            <CardTitle className="pt-1 text-lg">Requested Capabilities &amp; Transfer Reason</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Required Hospital Services
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {f.serviceNeeded?.length ? (
                  f.serviceNeeded.map((svc) => (
                    <Badge key={svc} variant="info">
                      {formatServiceName(svc)}
                    </Badge>
                  ))
                ) : (
                  <span className="text-slate-500">General obstetric evaluation</span>
                )}
              </div>
            </div>
            <Separator />
            <div>
              <span className="text-xs text-slate-500">Clinical Transfer Rationale</span>
              <p className="mt-0.5 font-medium text-slate-900">
                {f.reason || 'Acute specialist obstetric management'}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Original Voice Recording & Raw Transcript */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <FileAudio className="h-4 w-4 text-blue-600" />
            <CardTitle className="text-base">Original Referrer Voice Note &amp; Transcript</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {referral.hasAudio ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <audio
                controls
                preload="metadata"
                className="w-full"
                src={`/api/referrals/${encodeURIComponent(referral.id)}/audio${
                  accessToken ? `?t=${encodeURIComponent(accessToken)}` : ''
                }`}
              >
                Your browser does not support audio playback.
              </audio>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Audio clip was not attached; full source transcript is shown below.
            </p>
          )}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm text-slate-800">
            <span className="mr-2 font-semibold uppercase text-xs text-slate-500">
              [{referral.language}]
            </span>
            {referral.transcript}
          </div>
        </CardContent>
      </Card>

      {/* Bottom 2-Column Action Console: Casualty Decision + Closed-Loop Outcome */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-4">
            <CardTitle>Casualty Triage Disposition</CardTitle>
            <CardDescription>
              Notify the referring clinician immediately so ambulance dispatch can proceed or divert.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-5">
            <div className="space-y-2">
              <Label htmlFor="receiver-note">Preparation Note for Referring PHC (Optional)</Label>
              <Input
                id="receiver-note"
                value={responseNote}
                onChange={(e) => setResponseNote(e.target.value)}
                placeholder="e.g., Labour OT alerted, send crossmatch blood sample..."
              />
            </div>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <Button
                type="button"
                variant="success"
                disabled={busy}
                onClick={() => handleRespond('accept')}
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>Accept Patient</span>
              </Button>
              <Button
                type="button"
                variant="warning"
                disabled={busy}
                onClick={() => handleRespond('need_info')}
              >
                <HelpCircle className="h-4 w-4" />
                <span>Need Info</span>
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => handleRespond('declined')}
              >
                <XCircle className="h-4 w-4" />
                <span>Cannot Accept</span>
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-4">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Closed-Loop Clinical Outcome</CardTitle>
                <CardDescription>
                  Dictate or enter post-arrival outcome; transmitted back to the referrer by voice.
                </CardDescription>
              </div>
              <ClipboardList className="h-5 w-5 text-blue-600" />
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-5">
            <Button
              type="button"
              variant={listeningOutcome ? 'destructive' : 'secondary'}
              className="w-full"
              disabled={transcribingOutcome}
              onClick={handleToggleOutcomeVoice}
            >
              <Waveform active={listeningOutcome} />
              <span>
                {transcribingOutcome
                  ? 'Transcribing with Whisper Large v3...'
                  : listeningOutcome
                  ? 'Stop Voice Dictation'
                  : 'Dictate Outcome by Voice'}
              </span>
            </Button>

            <div className="space-y-2">
              <Label htmlFor="outcome-textarea">Clinical Outcome Summary</Label>
              <Textarea
                id="outcome-textarea"
                className="min-h-[96px]"
                value={outcomeText}
                onChange={(e) => setOutcomeText(e.target.value)}
                placeholder="e.g., Emergency LSCS completed safely, mother stable in HDU, neonate under observation in NICU."
              />
            </div>
          </CardContent>
          <CardFooter className="border-t border-slate-100 bg-slate-50/50 p-4">
            <Button
              type="button"
              variant="success"
              className="w-full"
              disabled={busy || !outcomeText.trim()}
              onClick={handleSaveOutcome}
            >
              <Send className="h-4 w-4" />
              <span>{busy ? 'Transmitting...' : 'Save & Transmit Outcome'}</span>
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
