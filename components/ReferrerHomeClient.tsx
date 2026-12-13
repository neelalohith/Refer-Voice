'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Compass,
  FileCheck2,
  Globe2,
  LocateFixed,
  MapPin,
  Mic,
  Phone,
  RefreshCw,
  Search,
  Volume2,
} from 'lucide-react';
import { HealthBadge } from '@/components/HealthBadge';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Waveform } from '@/components/Waveform';
import { fetchFacilities, syncOsmFacilities } from '@/lib/api';
import { LANGUAGE_OPTIONS } from '@/lib/i18n';
import { haversineKm } from '@/lib/match';
import { cacheFacilitiesLocally } from '@/lib/offline';
import { FacilityDTO, LanguageCode, OsmSyncResponse, ReferralDTO } from '@/lib/types';
import { useDynamicTranslations } from '@/lib/useTranslate';
import { cn } from '@/lib/utils';

const HOME_SOURCE_STRINGS = {
  speakReferral: 'Speak Referral',
  referringFrom: 'Referring PHC / Facility',
};

export function ReferrerHomeClient({
  initialFacilities,
  initialTotalFacilities,
  initialMyReferrals = [],
  dbConnected,
  dbError,
  aiTriageLabel,
}: {
  initialFacilities: FacilityDTO[];
  initialTotalFacilities: number;
  initialMyReferrals?: ReferralDTO[];
  dbConnected: boolean;
  dbError?: string | null;
  aiTriageLabel?: string | null;
}) {
  const router = useRouter();
  const [facilities, setFacilities] = useState<FacilityDTO[]>(initialFacilities);
  const [totalFacilities, setTotalFacilities] = useState<number>(initialTotalFacilities);
  const [language, setLanguage] = useState<LanguageCode>('hi');
  const [selectedOrigin, setSelectedOrigin] = useState<string>(initialFacilities[0]?.id || '');

  // Live Browser GPS & OpenStreetMap Sync state
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [osmQuery, setOsmQuery] = useState('');
  const [radiusKm, setRadiusKm] = useState('10');
  const [syncingOsm, setSyncingOsm] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [syncResult, setSyncResult] = useState<OsmSyncResponse | null>(null);
  const [syncErr, setSyncErr] = useState<string | null>(null);

  useEffect(() => {
    if (initialFacilities.length > 0) {
      cacheFacilitiesLocally(initialFacilities);
    }
    try {
      const savedLang = window.localStorage.getItem('refervoice_lang') as LanguageCode | null;
      if (savedLang && LANGUAGE_OPTIONS.some((l) => l.code === savedLang)) {
        setLanguage(savedLang);
      }
      const savedGpsRaw = window.sessionStorage.getItem('refervoice_live_gps');
      if (savedGpsRaw) {
        const parsed = JSON.parse(savedGpsRaw) as { lat?: number; lon?: number };
        if (typeof parsed.lat === 'number' && typeof parsed.lon === 'number') {
          setGpsCoords({ lat: parsed.lat, lon: parsed.lon });
        }
      }
      const savedFac = window.localStorage.getItem('refervoice_facility');
      if (savedFac && initialFacilities.some((p) => p.id === savedFac)) {
        setSelectedOrigin(savedFac);
      }
    } catch {
      // ignore storage errors
    }
  }, [initialFacilities]);

  const activeFacility = useMemo(
    () => facilities.find((f) => f.id === selectedOrigin) || null,
    [facilities, selectedOrigin]
  );

  const activeFacilityDistanceKm = useMemo(() => {
    if (!gpsCoords || !activeFacility) return null;
    return Math.round(haversineKm(gpsCoords.lat, gpsCoords.lon, activeFacility.lat, activeFacility.lon) * 10) / 10;
  }, [gpsCoords, activeFacility]);

  const handleSelectLanguage = (code: LanguageCode) => {
    setLanguage(code);
    try {
      window.localStorage.setItem('refervoice_lang', code);
    } catch {
      // ignore
    }
  };

  const handleSelectOrigin = (id: string) => {
    setSelectedOrigin(id);
    try {
      window.localStorage.setItem('refervoice_facility', id);
    } catch {
      // ignore
    }
  };

  const selectNearestFromCoords = (list: FacilityDTO[], coords: { lat: number; lon: number }) => {
    if (list.length === 0) return list;
    const sorted = [...list].sort(
      (a, b) =>
        haversineKm(coords.lat, coords.lon, a.lat, a.lon) -
        haversineKm(coords.lat, coords.lon, b.lat, b.lon)
    );
    const nearest = sorted[0];
    if (nearest) {
      setSelectedOrigin(nearest.id);
      try {
        window.localStorage.setItem('refervoice_facility', nearest.id);
      } catch {
        // ignore
      }
    }
    return sorted;
  };

  const refreshDirectoryFromDb = async (coords?: { lat: number; lon: number }) => {
    const { facilities: all } = await fetchFacilities();
    cacheFacilitiesLocally(all);
    setTotalFacilities(all.length);
    const phcs = all.filter((f) => f.level === 'PHC' || f.role === 'referrer');
    const nextReferrers = phcs.length > 0 ? phcs : all;
    if (coords) {
      const sorted = selectNearestFromCoords(nextReferrers, coords);
      setFacilities(sorted);
    } else {
      setFacilities(nextReferrers);
      if (!selectedOrigin && nextReferrers[0]) {
        setSelectedOrigin(nextReferrers[0].id);
      }
    }
    router.refresh();
  };

  const handleGpsAndOsmSync = () => {
    setSyncErr(null);
    setSyncResult(null);

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setSyncErr(
        'Browser Geolocation API is unavailable in this environment. Use the City / District / Pincode OpenStreetMap search instead.'
      );
      return;
    }

    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lon = Number(pos.coords.longitude.toFixed(6));
        const coords = { lat, lon };
        setGpsCoords(coords);
        setLocatingGps(false);
        setSyncingOsm(true);

        try {
          window.sessionStorage.setItem('refervoice_live_gps', JSON.stringify(coords));
        } catch {
          // ignore
        }

        // Immediately select nearest currently known referring facility
        setFacilities((prev) => selectNearestFromCoords(prev, coords));

        try {
          const res = await syncOsmFacilities({
            lat,
            lon,
            radiusKm: Number(radiusKm) || 10,
          });
          setSyncResult(res);
          await refreshDirectoryFromDb(coords);
        } catch (err) {
          setSyncErr(
            err instanceof Error
              ? err.message
              : 'Live OpenStreetMap Overpass sync failed. Nearest existing facility selected.'
          );
        } finally {
          setSyncingOsm(false);
        }
      },
      (geoErr) => {
        setLocatingGps(false);
        setSyncErr(
          `GPS location permission denied or timed out (${geoErr.message}). Search by city, locality, or pincode below instead.`
        );
      },
      { enableHighAccuracy: true, timeout: 12_000 }
    );
  };

  const handleQueryOsmSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!osmQuery.trim()) return;
    setSyncingOsm(true);
    setSyncErr(null);
    setSyncResult(null);

    try {
      const res = await syncOsmFacilities({
        query: osmQuery.trim(),
        radiusKm: Number(radiusKm) || 10,
      });
      setSyncResult(res);
      await refreshDirectoryFromDb();
    } catch (err) {
      setSyncErr(err instanceof Error ? err.message : 'OpenStreetMap hospital sync failed.');
    } finally {
      setSyncingOsm(false);
    }
  };

  const canStartReferral = Boolean(selectedOrigin);

  const startSpeakReferral = () => {
    router.push(
      `/new?lang=${encodeURIComponent(language)}&facility=${encodeURIComponent(selectedOrigin)}`
    );
  };

  const { t: ui } = useDynamicTranslations(language, HOME_SOURCE_STRINGS);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Page Hero Header */}
      <div className="mb-8 flex flex-col justify-between gap-4 border-b border-slate-200/80 pb-6 lg:flex-row lg:items-center">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="info">Emergency Obstetric Care (EmOC)</Badge>
            <Badge variant="outline">
              <Compass className="h-3.5 w-3.5 text-blue-600" />
              <span>Live OpenStreetMap + GPS Routing</span>
            </Badge>
            <Badge variant="secondary" className="tabular-nums">
              {totalFacilities} Live Facilities Synced
            </Badge>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Clinical Referral Handoff Intake
          </h1>
          <p className="max-w-2xl text-sm text-slate-600 sm:text-base">
            Capture voice-first patient handoffs across 6 Indian clinical languages, verify structured
            SBAR parameters, and route to real hospitals synced live from OpenStreetMap and GPS.
          </p>
        </div>
        <HealthBadge dbConnected={dbConnected} aiTriageLabel={aiTriageLabel} />
      </div>

      {!dbConnected && (
        <Alert variant="destructive" className="mb-6">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>PostgreSQL Database Connection Unavailable</AlertTitle>
          <AlertDescription className="mt-1 space-y-1">
            <p>
              Verify{' '}
              <code className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-xs">
                DATABASE_URL
              </code>{' '}
              in <code className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-xs">.env</code>{' '}
              and run{' '}
              <code className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-xs">
                npx prisma db push
              </code>
              .
            </p>
            {dbError && <p className="text-xs opacity-85">Diagnostic: {dbError}</p>}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Main Intake Configuration Card */}
        <div className="space-y-6 lg:col-span-7">
          <Card className="border-slate-200/90 shadow-md">
            <CardHeader className="border-b border-slate-100 pb-5">
              <CardTitle className="text-xl">Configure Handoff Session</CardTitle>
              <CardDescription>
                Select your spoken clinical language and either capture live GPS coordinates or select
                a synced referring facility.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-6 pt-6">
              {/* Step 1: Spoken Language Matrix */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                    <Globe2 className="h-4 w-4 text-blue-600" />
                    <span>1. Dictation &amp; Read-Back Language</span>
                  </Label>
                  <Badge variant="secondary" className="font-mono text-[11px]">
                    {LANGUAGE_OPTIONS.find((l) => l.code === language)?.bcp47}
                  </Badge>
                </div>

                <div
                  className="grid grid-cols-2 gap-3 sm:grid-cols-3"
                  role="radiogroup"
                  aria-label="Spoken language"
                >
                  {LANGUAGE_OPTIONS.map((opt) => {
                    const isSelected = language === opt.code;
                    return (
                      <Button
                        key={opt.code}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        variant="outline"
                        onClick={() => handleSelectLanguage(opt.code)}
                        className={cn(
                          'relative h-auto flex-col items-start justify-between gap-1 rounded-xl p-3.5 text-left transition-all',
                          isSelected
                            ? 'border-blue-600 bg-blue-50/70 text-blue-950 ring-2 ring-blue-600/20 hover:bg-blue-50'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80'
                        )}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="text-base font-bold">{opt.nativeLabel}</span>
                          {isSelected && <CheckCircle2 className="h-4 w-4 text-blue-600" />}
                        </div>
                        <span className="text-xs font-medium text-slate-500">{opt.label}</span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              <Separator />

              {/* Step 2: Originating Location / Facility */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label
                    htmlFor="referring-facility-trigger"
                    className="flex items-center gap-2 text-sm font-semibold text-slate-800"
                  >
                    <Building2 className="h-4 w-4 text-blue-600" />
                    <span>2. {ui.referringFrom}</span>
                  </Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!dbConnected || locatingGps || syncingOsm}
                    onClick={handleGpsAndOsmSync}
                  >
                    <LocateFixed className="h-3.5 w-3.5 text-blue-600" />
                    <span>
                      {locatingGps
                        ? 'Acquiring GPS...'
                        : syncingOsm
                        ? 'Syncing OSM...'
                        : 'Use My Live GPS & Sync Nearby'}
                    </span>
                  </Button>
                </div>

                <Select
                  value={selectedOrigin}
                  onValueChange={handleSelectOrigin}
                  disabled={facilities.length === 0}
                >
                  <SelectTrigger id="referring-facility-trigger">
                    <SelectValue placeholder="Sync nearby hospitals or select referring facility" />
                  </SelectTrigger>
                  <SelectContent>
                    {facilities.map((fac) => (
                      <SelectItem key={fac.id} value={fac.id}>
                        {fac.name} ({fac.level})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {activeFacility && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5 text-xs text-slate-600">
                    <span className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span>{activeFacility.address}</span>
                    </span>
                    <div className="flex items-center gap-2">
                      {activeFacilityDistanceKm !== null && (
                        <Badge variant="info" className="tabular-nums">
                          {activeFacilityDistanceKm} km away
                        </Badge>
                      )}
                      {activeFacility.phone ? (
                        <span className="flex items-center gap-1 font-medium text-slate-700 tabular-nums">
                          <Phone className="h-3.5 w-3.5 text-slate-400" />
                          <span>{activeFacility.phone}</span>
                        </span>
                      ) : (
                        <Badge variant="outline">OSM Directory Record</Badge>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </CardContent>

            <CardFooter className="flex flex-col gap-3 border-t border-slate-100 bg-slate-50/50 p-6">
              <Button
                type="button"
                size="xl"
                className="w-full shadow-md shadow-blue-600/15"
                disabled={!canStartReferral}
                onClick={startSpeakReferral}
              >
                <Waveform active />
                <span>{ui.speakReferral}</span>
                <ArrowRight className="h-5 w-5" />
              </Button>
              <p className="text-center text-xs text-slate-500">
                Supports Chrome Web Speech microphone capture, audio clip recording, manual keyboard
                entry, and external dictation tools (e.g., Wispr Flow).
              </p>
            </CardFooter>
          </Card>
        </div>

        {/* Right Column: Live OpenStreetMap Directory Sync + Standardized Workflow */}
        <div className="space-y-6 lg:col-span-5">
          <Card className="border-blue-200/80 shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-4">
              <div className="flex items-center justify-between gap-2">
                <Badge variant="info">Zero Static Seed Data</Badge>
                <Compass className="h-4 w-4 text-blue-600" />
              </div>
              <CardTitle className="pt-1 text-base">
                Live OpenStreetMap Hospital Sync
              </CardTitle>
              <CardDescription>
                Fetch real hospitals, clinics, and maternity centers in real time via Overpass QL and
                Nominatim geocoding.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4 pt-5">
              <form onSubmit={handleQueryOsmSync} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="osm-place-query">City, District, Locality, or PIN Code</Label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                    <Input
                      id="osm-place-query"
                      value={osmQuery}
                      onChange={(e) => setOsmQuery(e.target.value)}
                      placeholder="e.g., Bengaluru, Mysuru, Malleswaram, 560002"
                      className="pl-9"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="osm-radius-home">Search Radius</Label>
                    <Select value={radiusKm} onValueChange={setRadiusKm}>
                      <SelectTrigger id="osm-radius-home">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="5">5 km radius</SelectItem>
                        <SelectItem value="10">10 km radius</SelectItem>
                        <SelectItem value="15">15 km radius</SelectItem>
                        <SelectItem value="25">25 km radius</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-end">
                    <Button
                      type="submit"
                      variant="secondary"
                      className="w-full"
                      disabled={!dbConnected || syncingOsm || locatingGps || !osmQuery.trim()}
                    >
                      <RefreshCw className={cn('h-4 w-4', syncingOsm && 'animate-spin')} />
                      <span>{syncingOsm ? 'Syncing...' : 'Sync OSM Live'}</span>
                    </Button>
                  </div>
                </div>
              </form>

              {syncResult && (
                <Alert variant="success">
                  <CheckCircle2 className="h-4 w-4" />
                  <AlertTitle>
                    Synced {syncResult.syncedCount} Real Facilities ({syncResult.radiusKm} km)
                  </AlertTitle>
                  <AlertDescription className="text-xs">
                    {syncResult.createdCount} added, {syncResult.updatedCount} refreshed near{' '}
                    <strong>{syncResult.center.label}</strong>. Hospital duty officers can verify OT,
                    Blood Bank, and bed counts in the{' '}
                    <Link href="/dashboard" className="font-semibold underline">
                      Command Center
                    </Link>
                    .
                    {syncResult.govEnrichment && (
                      <span className="mt-1 block">
                        {syncResult.govEnrichment.error
                          ? `data.gov.in enrichment unavailable: ${syncResult.govEnrichment.error}`
                          : syncResult.govEnrichment.configured
                          ? `data.gov.in directory filled missing phone/bed/capability data for ${syncResult.govEnrichment.enrichedCount} facilities.`
                          : 'data.gov.in enrichment is off (set DATA_GOV_API_KEY and DATA_GOV_HOSPITAL_RESOURCE_ID).'}
                      </span>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {syncErr && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Live Sync Notice</AlertTitle>
                  <AlertDescription className="text-xs">{syncErr}</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="text-base">Standardized Handoff Workflow</CardTitle>
              <CardDescription>
                Designed for high-acuity obstetric transfers with clinician-in-the-loop sign-off.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {[
                {
                  icon: Mic,
                  title: 'Multilingual Voice & Dictation Capture',
                  desc: 'Captures code-switched clinical notes in regional languages while preserving Latin drug names and units.',
                },
                {
                  icon: FileCheck2,
                  title: 'Structured SBAR & Vital Verification',
                  desc: 'Extracts vitals, gestation, complaints, and treatments; prompts one-by-one for any missing critical parameters.',
                },
                {
                  icon: Building2,
                  title: 'Live OpenStreetMap & Capability Routing',
                  desc: 'Routes from your live GPS or PHC to verified PostgreSQL facilities sorted by Haversine distance and bed status.',
                },
                {
                  icon: Volume2,
                  title: 'Pre-Alert & Closed-Loop Voice Outcome',
                  desc: 'Shares a zero-login casualty SBAR console link and reads the post-arrival clinical outcome aloud on return.',
                },
              ].map((item, idx) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="flex items-start gap-3.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-600">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-slate-900">
                        {idx + 1}. {item.title}
                      </p>
                      <p className="text-xs leading-relaxed text-slate-500">{item.desc}</p>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* My Active & Recent Referrals (Strictly Scoped to Signed-In Referrer) */}
      <Card className="mt-8 shadow-sm">
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-lg">My Active &amp; Recent Referrals</CardTitle>
              <CardDescription>
                Private clinician view — shows only referrals you created or dispatched from your
                PHC.
              </CardDescription>
            </div>
            <Badge variant="outline">{initialMyReferrals.length} shown</Badge>
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          {initialMyReferrals.length === 0 ? (
            <p className="text-sm text-slate-500">
              No referrals dispatched under your account yet. Click{' '}
              <strong>Speak Referral</strong> above to start a voice-first SBAR handoff.
            </p>
          ) : (
            <div className="space-y-3">
              {initialMyReferrals.map((ref) => {
                const urg = ref.fields.urgency || 'GREEN';
                const urgVariant =
                  urg === 'RED' ? 'critical' : urg === 'AMBER' ? 'warning' : 'success';
                return (
                  <div
                    key={ref.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={urgVariant}>{urg}</Badge>
                        <Badge variant="secondary">{ref.status.toUpperCase()}</Badge>
                        {ref.chosenFacilityName && (
                          <span className="text-xs text-slate-600">
                            &rarr; {ref.chosenFacilityName}
                          </span>
                        )}
                      </div>
                      <p className="font-semibold text-slate-900">
                        {ref.fields.patientName || 'Unnamed Patient'}
                        {ref.fields.age ? ` • ${ref.fields.age} yrs` : ''}
                        {ref.fields.chiefComplaint ? ` — ${ref.fields.chiefComplaint}` : ''}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/status/${ref.id}`}>
                        <span>Track &amp; Manage Link</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
