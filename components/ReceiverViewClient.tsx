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
  Volume2,
  XCircle,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { ClinicalAssessmentNotice } from '@/components/ClinicalAssessmentNotice';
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
  fetchReferralById,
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
import { elapsedSince, formatElapsed, getAcknowledgementTimeoutMs, isAwaitingReceiverAction } from '@/lib/referral-response';

export function ReceiverViewClient({
  initialReferral,
  referrerFacility,
  chosenFacility,
  receiverAttempt,
  acknowledgementTimeoutMs = getAcknowledgementTimeoutMs(),
}: {
  initialReferral: ReferralDTO;
  referrerFacility: FacilityDTO | null;
  chosenFacility: FacilityDTO | null;
  receiverAttempt: { id: string; token: string } | null;
  acknowledgementTimeoutMs?: number;
}) {
  const [referral, setReferral] = useState<ReferralDTO>(initialReferral);
  const [responseNote, setResponseNote] = useState('');
  const [staffName, setStaffName] = useState('');
  const [outcomeText, setOutcomeText] = useState(initialReferral.outcomeText || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [listeningOutcome, setListeningOutcome] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [linkExpired, setLinkExpired] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [transcribingOutcome, setTranscribingOutcome] = useState(false);
  const [sttConfigured, setSttConfigured] = useState(false);
  const speechRef = useRef<SpeechSessionHandle | null>(null);
  const outcomeRecorderRef = useRef<AudioRecorderHandle | null>(null);
  const outcomePrefixRef = useRef('');

  useEffect(() => {
    if (!receiverAttempt) return;
    let cancelled = false;
    let pending = false;
    const refresh = async () => {
      if (pending || document.visibilityState === 'hidden') return;
      pending = true;
      try {
        const response = await fetchReferralById(referral.id, 'receiver', receiverAttempt);
        if (!cancelled) {
          setReferral(response.referral);
          setOutcomeText((current) => current || response.referral.outcomeText || '');
          setLinkExpired(false);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to refresh incoming referral.';
        if (!cancelled && /earlier transfer attempt|receiving link/i.test(message)) setLinkExpired(true);
        else if (!cancelled) setError(message);
      } finally {
        pending = false;
      }
    };
    const timer = window.setInterval(refresh, 4_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
    };
  }, [referral.id, receiverAttempt]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    fetchSttStatus()
      .then((s) => setSttConfigured(s.configured))
      .catch(() => {});
    return () => {
      speechRef.current?.stop();
      outcomeRecorderRef.current?.stop();
    };
  }, []);

  const handleRespond = async (action: 'acknowledge' | 'accept' | 'need_info' | 'declined') => {
    setBusy(true);
    setActionMsg(null);
    setError(null);
    try {
      const { referral: updated } = await respondToReferral(
        referral.id,
        action,
        responseNote.trim() || undefined,
        receiverAttempt,
        staffName.trim()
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
      const { referral: updated } = await submitReferralOutcome(referral.id, outcomeText.trim(), receiverAttempt);
      setReferral(updated);
      setActionMsg('Clinical outcome transmitted back to referring facility.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save outcome.');
    } finally {
      setBusy(false);
    }
  };

  const f = referral.fields;
  const urgency = referral.missingCritical.length > 0 ? 'INCOMPLETE' : f?.urgency || 'INCOMPLETE';
  const urgencyVariant =
    urgency === 'RED' ? 'critical' : urgency === 'AMBER' || urgency === 'INCOMPLETE' ? 'warning' : 'success';
  const canDisposition = !linkExpired && isAwaitingReceiverAction(referral.status);
  const canRecordOutcome = !linkExpired && referral.status === 'accepted';
  const dispatchAt = referral.timeline.filter((item) => item.status === 'sent').at(-1)?.at || referral.createdAt;
  const elapsedMs = elapsedSince(dispatchAt, clockNow);
  const acknowledgementOverdue = ['sent', 'seen'].includes(referral.status) && elapsedMs >= acknowledgementTimeoutMs;
  const receiverStatusMessage = referral.status === 'acknowledged'
    ? 'Staff acknowledged receipt; hospital disposition is pending.'
    : referral.status === 'accepted'
    ? 'The hospital accepted the referral.'
    : referral.status === 'declined'
    ? 'The hospital declined this referral. This link cannot reroute it.'
    : referral.status === 'need_info'
    ? 'The hospital requested more information from the referring clinician.'
    : referral.status === 'outcome'
    ? 'The referral outcome has been recorded.'
    : referral.status === 'seen'
    ? 'Viewed; awaiting explicit staff acknowledgement.'
    : 'Dispatched; awaiting staff response.';

  const playAlertTone = () => {
    const AudioContextConstructor = window.AudioContext;
    if (!AudioContextConstructor) return;
    const context = new AudioContextConstructor();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.value = 0.06;
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.18);
    oscillator.onended = () => { void context.close(); };
  };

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

          <Button asChild variant="outline" size="sm" className="shrink-0 self-start lg:self-auto">
            <Link href={`/status/${referral.id}`}>
              <span>Referrer Status Tracker</span>
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      <Alert variant={linkExpired ? 'destructive' : acknowledgementOverdue ? 'warning' : 'info'} aria-live="polite">
        <Activity className="h-4 w-4" />
        <AlertTitle>{linkExpired ? 'This receiving link has expired' : 'Incoming hospital pre-alert'}</AlertTitle>
        <AlertDescription>
          {linkExpired ? (
            'This referral was routed to another hospital. This link cannot view or change the current transfer attempt.'
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p>{referral.id} • {urgency} • {receiverStatusMessage}</p>
                <p className="mt-1 text-xs">Dispatched {new Date(dispatchAt).toLocaleString()} • Elapsed {formatElapsed(elapsedMs)} • Operational acknowledgement target {formatElapsed(acknowledgementTimeoutMs)}{acknowledgementOverdue ? ' — overdue; notify the referrer and coordinate manually.' : ''}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 self-start sm:self-center"
                onClick={() => { setSoundEnabled((enabled) => !enabled); if (!soundEnabled) playAlertTone(); }}
              >
                <Volume2 className="h-4 w-4" />
                <span>{soundEnabled ? 'Alert sound enabled' : 'Enable alert sound'}</span>
              </Button>
            </div>
          )}
        </AlertDescription>
      </Alert>

      <ClinicalAssessmentNotice referral={referral} />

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
                src={`/api/referrals/${encodeURIComponent(referral.id)}/audio${receiverAttempt ? `?attempt=${encodeURIComponent(receiverAttempt.id)}&token=${encodeURIComponent(receiverAttempt.token)}` : ''}`}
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
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="receiver-staff">Receiving staff name (required to acknowledge)</Label>
                <Input
                  id="receiver-staff"
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  maxLength={100}
                  placeholder="Name of staff receiving this pre-alert"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="receiver-note">Preparation Note for Referring PHC (Optional)</Label>
                <Input
                  id="receiver-note"
                  value={responseNote}
                  onChange={(e) => setResponseNote(e.target.value)}
                  placeholder="e.g., Labour OT alerted, send crossmatch blood sample..."
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:auto-rows-fr">
              <Button
                type="button"
                variant="outline"
                className="h-full min-h-11 w-full justify-center whitespace-normal px-3.5 py-2.5 text-center text-sm leading-snug"
                disabled={busy || !canDisposition || referral.status === 'acknowledged' || staffName.trim().length < 2}
                onClick={() => handleRespond('acknowledge')}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{referral.status === 'acknowledged' ? 'Acknowledged' : 'Acknowledge Receipt'}</span>
              </Button>
              <Button
                type="button"
                variant="success"
                className="h-full min-h-11 w-full justify-center whitespace-normal px-3.5 py-2.5 text-center text-sm leading-snug"
                disabled={busy || !canDisposition}
                onClick={() => handleRespond('accept')}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Accept Patient</span>
              </Button>
              <Button
                type="button"
                variant="warning"
                className="h-full min-h-11 w-full justify-center whitespace-normal px-3.5 py-2.5 text-center text-sm leading-snug"
                disabled={busy || !canDisposition}
                onClick={() => handleRespond('need_info')}
              >
                <HelpCircle className="h-4 w-4 shrink-0" />
                <span>Need Info</span>
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="h-full min-h-11 w-full justify-center whitespace-normal px-3.5 py-2.5 text-center text-sm leading-snug"
                disabled={busy || !canDisposition}
                onClick={() => handleRespond('declined')}
              >
                <XCircle className="h-4 w-4 shrink-0" />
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
              disabled={!canRecordOutcome || transcribingOutcome}
              onClick={handleToggleOutcomeVoice}
            >
              <Waveform active={listeningOutcome} />
              <span>
                {transcribingOutcome
                  ? 'Transcribing with Whisper Large v3...'
                  : listeningOutcome
                    ? 'Stop Voice Dictation'
                    : sttConfigured
                      ? 'Dictate Outcome (Whisper AI)'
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
                disabled={!canRecordOutcome}
                placeholder="e.g., Emergency LSCS completed safely, mother stable in HDU, neonate under observation in NICU."
              />
            </div>
          </CardContent>
          <CardFooter className="border-t border-slate-100 bg-slate-50/50 p-4">
            <Button
              type="button"
              variant="success"
              className="w-full"
              disabled={busy || !canRecordOutcome || !outcomeText.trim()}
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
