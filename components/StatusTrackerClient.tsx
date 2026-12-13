'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Eye,
  MessageSquareShare,
  RefreshCw,
  Send,
  Share2,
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
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { fetchReferralById, manageReferralAccess } from '@/lib/api';
import { buildEnglishFamilyMessage } from '@/lib/i18n';
import { speakText } from '@/lib/speech';
import { FacilityDTO, ReferralDTO, ReferralStatus } from '@/lib/types';
import { translateTextsClient } from '@/lib/useTranslate';
import { cn } from '@/lib/utils';

const STATUS_BADGE: Record<
  ReferralStatus,
  { variant: 'secondary' | 'info' | 'warning' | 'success' | 'critical'; label: string }
> = {
  draft: { variant: 'secondary', label: 'DRAFT' },
  sent: { variant: 'info', label: 'DISPATCHED' },
  seen: { variant: 'warning', label: 'VIEWED BY CASUALTY' },
  accepted: { variant: 'success', label: 'ACCEPTED' },
  need_info: { variant: 'warning', label: 'INFO REQUESTED' },
  declined: { variant: 'critical', label: 'DIVERTED / DECLINED' },
  outcome: { variant: 'success', label: 'OUTCOME CLOSED' },
};

function formatTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function StatusTrackerClient({
  initialReferral,
  initialReferrerFacility,
  initialChosenFacility,
}: {
  initialReferral: ReferralDTO;
  initialReferrerFacility: FacilityDTO | null;
  initialChosenFacility: FacilityDTO | null;
}) {
  const [referral, setReferral] = useState<ReferralDTO>(initialReferral);
  const [chosenFacility, setChosenFacility] = useState<FacilityDTO | null>(initialChosenFacility);
  const [referrerFacility, setReferrerFacility] = useState<FacilityDTO | null>(
    initialReferrerFacility
  );
  const [error, setError] = useState<string | null>(null);
  const [familyLang, setFamilyLang] = useState<'hi' | 'en' | 'kn' | 'ta' | 'te'>(
    initialReferral.language === 'hinglish'
      ? 'hi'
      : (initialReferral.language as 'hi' | 'en' | 'kn' | 'ta' | 'te') || 'hi'
  );
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [accessBusy, setAccessBusy] = useState(false);
  const [spokenBanner, setSpokenBanner] = useState<string | null>(null);

  const spokenOutcomeRef = useRef<string | null>(null);

  const handleOutcomeVoice = useCallback((ref: ReferralDTO) => {
    if (ref.outcomeText && spokenOutcomeRef.current !== ref.outcomeText) {
      spokenOutcomeRef.current = ref.outcomeText;
      const lang = ref.language || 'hi';
      const { hasVoice } = speakText(ref.outcomeText, lang);
      setSpokenBanner(
        hasVoice
          ? `Outcome played aloud: "${ref.outcomeText}"`
          : `Outcome received (shown on screen; local TTS voice not installed): "${ref.outcomeText}"`
      );
    }
  }, []);

  useEffect(() => {
    handleOutcomeVoice(initialReferral);
  }, [initialReferral, handleOutcomeVoice]);

  const loadData = useCallback(async () => {
    try {
      const data = await fetchReferralById(referral.id);
      setReferral(data.referral);
      setChosenFacility(data.chosenFacility);
      setReferrerFacility(data.referrerFacility);
      setError(null);
      handleOutcomeVoice(data.referral);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh referral status.');
    }
  }, [referral.id, handleOutcomeVoice]);

  useEffect(() => {
    const timer = window.setInterval(loadData, 5000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  const handleManageAccess = async (action: 'revoke' | 'rotate') => {
    setAccessBusy(true);
    setError(null);
    try {
      const { referral: updated } = await manageReferralAccess(referral.id, action);
      setReferral(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update referral access.');
    } finally {
      setAccessBusy(false);
    }
  };

  const handleCopyMessage = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 2500);
    } catch {
      // ignore
    }
  };

  const badge = STATUS_BADGE[referral.status] || STATUS_BADGE.sent;
  const urgency = referral.fields?.urgency || 'GREEN';
  const urgencyVariant =
    urgency === 'RED' ? 'critical' : urgency === 'AMBER' ? 'warning' : 'success';

  const hasSeen = referral.timeline.some((t) => t.status === 'seen');
  const responseEvent = referral.timeline.find((t) =>
    ['accepted', 'need_info', 'declined'].includes(t.status)
  );
  const hasOutcome = Boolean(referral.outcomeText);

  const englishFamilyMessage = useMemo(
    () =>
      buildEnglishFamilyMessage({
        facility: chosenFacility,
        referral,
      }),
    [chosenFacility, referral]
  );

  const [translatedFamilyMessages, setTranslatedFamilyMessages] = useState<Record<string, string>>(
    {}
  );

  useEffect(() => {
    if (familyLang === 'en') return;
    const cacheKey = `${familyLang}:${englishFamilyMessage}`;
    if (translatedFamilyMessages[cacheKey]) return;

    let cancelled = false;
    translateTextsClient([englishFamilyMessage], familyLang).then(([translated]) => {
      if (cancelled || !translated) return;
      setTranslatedFamilyMessages((prev) => ({ ...prev, [cacheKey]: translated }));
    });
    return () => {
      cancelled = true;
    };
  }, [familyLang, englishFamilyMessage, translatedFamilyMessages]);

  const getFamilyMessageForLang = (code: 'hi' | 'en' | 'kn' | 'ta' | 'te') => {
    if (code === 'en') return englishFamilyMessage;
    return translatedFamilyMessages[`${code}:${englishFamilyMessage}`] || englishFamilyMessage;
  };

  const activeFamilyMessage = getFamilyMessageForLang(familyLang);

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {error && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Polling Notice</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {spokenBanner && (
        <Alert variant="success">
          <Volume2 className="h-4 w-4" />
          <AlertTitle>Closed-Loop Voice Outcome Notification</AlertTitle>
          <AlertDescription>{spokenBanner}</AlertDescription>
        </Alert>
      )}

      {/* Patient Transfer Header Card */}
      <Card className="shadow-sm">
        <CardContent className="flex flex-col justify-between gap-4 p-6 lg:flex-row lg:items-center">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="font-mono">
                {referral.id}
              </Badge>
              <Badge variant={urgencyVariant}>ACUITY: {urgency}</Badge>
              <Badge variant={badge.variant}>{badge.label}</Badge>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <RefreshCw className="h-3 w-3 animate-spin text-blue-600" />
                <span>Live 5s sync</span>
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {referral.fields?.patientName || 'Unnamed Patient'}{' '}
              <span className="font-normal text-slate-500 tabular-nums">
                ({referral.fields?.age ?? '?'} yrs)
              </span>
            </h1>
            <p className="text-sm text-slate-600">
              <strong>Presentation:</strong> {referral.fields?.chiefComplaint || 'Not recorded'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <Building2 className="h-4 w-4 text-slate-400" />
              <span>
                {referrerFacility?.name ||
                  referral.referrerFacilityName ||
                  referral.originLabel ||
                  'Live GPS Origin'}
              </span>
            </div>
            <ArrowRight className="h-4 w-4 text-blue-600" />
            <div className="font-semibold text-slate-900">
              {chosenFacility?.name || referral.chosenFacilityId || 'Unassigned'}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: Outcome & Clinical Audit Timeline */}
        <div className="space-y-6 lg:col-span-7">
          {referral.outcomeText && (
            <Card className="border-emerald-300 bg-emerald-50/40 shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <Badge variant="success">Closed-Loop Outcome Received</Badge>
                  <ClipboardCheck className="h-5 w-5 text-emerald-600" />
                </div>
                <CardTitle className="pt-1 text-lg text-emerald-950">
                  Receiving Hospital Clinical Outcome
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="rounded-lg border border-emerald-200 bg-white p-4 text-base font-medium leading-relaxed text-slate-900">
                  {referral.outcomeText}
                </p>
              </CardContent>
              <CardFooter>
                <Button
                  type="button"
                  variant="success"
                  onClick={() => speakText(referral.outcomeText || '', referral.language || 'hi')}
                >
                  <Volume2 className="h-4 w-4" />
                  <span>Play Outcome Aloud</span>
                </Button>
              </CardFooter>
            </Card>
          )}

          <Card>
            <CardHeader className="border-b border-slate-100 pb-4">
              <CardTitle>Handoff Progression &amp; Audit Trail</CardTitle>
              <CardDescription>
                Real-time PostgreSQL event log from referral dispatch through post-arrival outcome.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-6">
              <ol className="relative ml-3 space-y-6 border-l-2 border-slate-200">
                {/* Stage 1: Sent */}
                <li className="ml-6">
                  <span className="absolute -left-3.5 flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white ring-4 ring-white">
                    <Send className="h-3.5 w-3.5" />
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-semibold text-slate-900">1. Pre-Alert Dispatched</h4>
                    <Badge variant="secondary" className="tabular-nums">
                      {formatTime(
                        referral.timeline.find((t) => t.status === 'sent')?.at || referral.createdAt
                      )}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    Transmitted to {chosenFacility?.name || referral.chosenFacilityId}
                  </p>
                </li>

                {/* Stage 2: Seen */}
                <li className="ml-6">
                  <span
                    className={cn(
                      'absolute -left-3.5 flex h-7 w-7 items-center justify-center rounded-full ring-4 ring-white',
                      hasSeen ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-500'
                    )}
                  >
                    <Eye className="h-3.5 w-3.5" />
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className={cn('font-semibold', hasSeen ? 'text-slate-900' : 'text-slate-400')}>
                      2. Viewed by Casualty Officer
                    </h4>
                    {hasSeen && (
                      <Badge variant="secondary" className="tabular-nums">
                        {formatTime(referral.timeline.find((t) => t.status === 'seen')?.at)}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    {hasSeen
                      ? 'SBAR handoff opened at receiving hospital casualty console.'
                      : 'Awaiting receiving casualty officer to open pre-alert link.'}
                  </p>
                </li>

                {/* Stage 3: Decision */}
                <li className="ml-6">
                  <span
                    className={cn(
                      'absolute -left-3.5 flex h-7 w-7 items-center justify-center rounded-full ring-4 ring-white',
                      responseEvent
                        ? responseEvent.status === 'accepted'
                          ? 'bg-emerald-600 text-white'
                          : responseEvent.status === 'need_info'
                          ? 'bg-amber-500 text-white'
                          : 'bg-rose-600 text-white'
                        : 'bg-slate-200 text-slate-500'
                    )}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4
                      className={cn(
                        'font-semibold',
                        responseEvent ? 'text-slate-900' : 'text-slate-400'
                      )}
                    >
                      3.{' '}
                      {responseEvent?.status === 'accepted'
                        ? 'Transfer Accepted'
                        : responseEvent?.status === 'need_info'
                        ? 'Additional Information Requested'
                        : responseEvent?.status === 'declined'
                        ? 'Diverted / Cannot Accept'
                        : 'Casualty Disposition'}
                    </h4>
                    {responseEvent && (
                      <Badge variant="secondary" className="tabular-nums">
                        {formatTime(responseEvent.at)}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    {responseEvent
                      ? responseEvent.note || responseEvent.event
                      : 'Pending casualty triage decision.'}
                  </p>
                </li>

                {/* Stage 4: Outcome */}
                <li className="ml-6">
                  <span
                    className={cn(
                      'absolute -left-3.5 flex h-7 w-7 items-center justify-center rounded-full ring-4 ring-white',
                      hasOutcome ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-500'
                    )}
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" />
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4
                      className={cn(
                        'font-semibold',
                        hasOutcome ? 'text-slate-900' : 'text-slate-400'
                      )}
                    >
                      4. Post-Arrival Clinical Outcome
                    </h4>
                    {hasOutcome && (
                      <Badge variant="secondary" className="tabular-nums">
                        {formatTime(referral.timeline.find((t) => t.status === 'outcome')?.at)}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    {hasOutcome ? referral.outcomeText : 'Awaiting clinical outcome feedback.'}
                  </p>
                </li>
              </ol>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Casualty Pre-Alert Link & Patient Family Guidance */}
        <div className="space-y-6 lg:col-span-5">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Receiving Hospital Delivery &amp; Privacy</CardTitle>
              <CardDescription>
                Delivered directly to the receiving hospital’s authorized inbox. For role
                separation, the casualty console is only accessible to the receiving hospital’s
                clinical team.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {referral.accessRevokedAt ? (
                  <Badge variant="critical">Receiving Access Revoked</Badge>
                ) : (
                  <Badge variant="success">Active in Receiving Hospital Inbox</Badge>
                )}
                <Badge variant="outline">
                  Audit: Viewed {referral.accessCount ?? 0} time{(referral.accessCount ?? 0) === 1 ? '' : 's'}
                </Badge>
              </div>
              <p className="text-xs text-slate-600">
                Destination:{' '}
                <strong className="text-slate-900">
                  {chosenFacility?.name || referral.chosenFacilityName || 'Assigned Hospital'}
                </strong>
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                {referral.accessRevokedAt ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={accessBusy}
                    onClick={() => handleManageAccess('rotate')}
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', accessBusy && 'animate-spin')} />
                    <span>Restore Hospital Access</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={accessBusy}
                    onClick={() => handleManageAccess('revoke')}
                  >
                    <span>Revoke Hospital Access</span>
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <MessageSquareShare className="h-4 w-4 text-blue-600" />
                <CardTitle className="text-base">Patient Family Travel &amp; Document Slip</CardTitle>
              </div>
              <CardDescription>
                Hospital address, phone, and required maternal/insurance documents in 5 Indian languages.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Tabs
                value={familyLang}
                onValueChange={(v) => setFamilyLang(v as 'hi' | 'en' | 'kn' | 'ta' | 'te')}
              >
                <TabsList className="grid w-full grid-cols-5">
                  {(['hi', 'en', 'kn', 'ta', 'te'] as const).map((code) => (
                    <TabsTrigger key={code} value={code}>
                      {code.toUpperCase()}
                    </TabsTrigger>
                  ))}
                </TabsList>

                {(['hi', 'en', 'kn', 'ta', 'te'] as const).map((code) => (
                  <TabsContent key={code} value={code}>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 text-sm leading-relaxed whitespace-pre-line text-slate-800">
                      {getFamilyMessageForLang(code)}
                    </div>
                  </TabsContent>
                ))}
              </Tabs>

              <Separator />

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => speakText(activeFamilyMessage, familyLang)}
                >
                  <Volume2 className="h-4 w-4" />
                  <span>Speak Aloud</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopyMessage(activeFamilyMessage)}
                >
                  {copiedMsg ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                  <span>{copiedMsg ? 'Copied' : 'Copy Text'}</span>
                </Button>
                <Button asChild variant="success" size="sm" className="ml-auto">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(activeFamilyMessage)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>WhatsApp</span>
                  </a>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
