'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  Database,
  ExternalLink,
  LocateFixed,
  Mic,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { PaginationControls } from '@/components/PaginationControls';
import { CRITICAL_FIELD_LABELS } from '@/lib/clinical-assessment';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  createFacility,
  fetchDashboardReferrals,
  fetchFacilities,
  syncOsmFacilities,
  updateFacilityCapacity,
  updateFacilityDetails,
} from '@/lib/api';
import { VALID_SCHEMES, VALID_SERVICES } from '@/lib/constants';
import { formatServiceName } from '@/lib/i18n';
import { clampPage, DEFAULT_PAGE_SIZE, paginateItems } from '@/lib/pagination';
import {
  CapacityStatus,
  DashboardStats,
  FacilityDTO,
  FacilityLevel,
  FacilityRole,
  OsmSyncResponse,
  ReferralDTO,
  ReferralStatus,
} from '@/lib/types';
import { cn } from '@/lib/utils';

const STATUS_VARIANT: Record<
  ReferralStatus,
  'secondary' | 'info' | 'warning' | 'success' | 'critical'
> = {
  draft: 'secondary',
  sent: 'info',
  seen: 'warning',
  acknowledged: 'warning',
  accepted: 'success',
  need_info: 'warning',
  declined: 'critical',
  outcome: 'success',
};

export function DashboardClient({
  initialReferrals,
  initialStats,
  initialFacilities,
  dbConnected,
  dbError,
}: {
  initialReferrals: ReferralDTO[];
  initialStats: DashboardStats;
  initialFacilities: FacilityDTO[];
  dbConnected: boolean;
  dbError?: string | null;
}) {
  const [referrals, setReferrals] = useState<ReferralDTO[]>(initialReferrals);
  const [stats, setStats] = useState<DashboardStats>(initialStats);
  const [facilities, setFacilities] = useState<FacilityDTO[]>(initialFacilities);
  const [error, setError] = useState<string | null>(dbError || null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // Live OpenStreetMap Sync state
  const [osmDialogOpen, setOsmDialogOpen] = useState(false);
  const [osmQuery, setOsmQuery] = useState('');
  const [osmRadius, setOsmRadius] = useState('10');
  const [syncingOsm, setSyncingOsm] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [syncBanner, setSyncBanner] = useState<OsmSyncResponse | null>(null);

  // Filters & Pagination
  const [referralQuery, setReferralQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [referralPage, setReferralPage] = useState(1);
  const [referralPageSize, setReferralPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [facilityQuery, setFacilityQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [facilityPage, setFacilityPage] = useState(1);
  const [facilityPageSize, setFacilityPageSize] = useState<number>(DEFAULT_PAGE_SIZE);

  // Register Facility Dialog state (zero prefilled dummy coordinates or bed counts)
  const [dialogOpen, setDialogOpen] = useState(false);
  const [facName, setFacName] = useState('');
  const [facLevel, setFacLevel] = useState<FacilityLevel>('CHC');
  const [facRole, setFacRole] = useState<FacilityRole>('receiver');
  const [facPhone, setFacPhone] = useState('');
  const [facAddress, setFacAddress] = useState('');
  const [facLat, setFacLat] = useState('');
  const [facLon, setFacLon] = useState('');
  const [facBeds, setFacBeds] = useState('0');
  const [facServices, setFacServices] = useState<string[]>([]);
  const [facSchemes, setFacSchemes] = useState<string[]>(['PMJAY', 'state scheme', 'cash']);
  const [creatingFac, setCreatingFac] = useState(false);

  // Edit / Verify Facility Capabilities Dialog state
  const [editingFac, setEditingFac] = useState<FacilityDTO | null>(null);
  const [editLevel, setEditLevel] = useState<FacilityLevel>('CHC');
  const [editRole, setEditRole] = useState<FacilityRole>('receiver');
  const [editPhone, setEditPhone] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editBeds, setEditBeds] = useState('0');
  const [editCapacity, setEditCapacity] = useState<CapacityStatus>('available');
  const [editServices, setEditServices] = useState<string[]>([]);
  const [editSchemes, setEditSchemes] = useState<string[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  const loadAll = useCallback(async () => {
    if (!dbConnected) return;
    try {
      const [dashData, facData] = await Promise.all([
        fetchDashboardReferrals(),
        fetchFacilities(),
      ]);
      setReferrals(dashData.referrals);
      setStats(dashData.stats);
      setFacilities(facData.facilities);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh dashboard.');
    }
  }, [dbConnected]);

  useEffect(() => {
    const timer = window.setInterval(loadAll, 8000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  const handleToggleCapacity = async (facility: FacilityDTO, capacity: CapacityStatus) => {
    setUpdatingId(facility.id);
    try {
      const { facility: updated } = await updateFacilityCapacity(facility.id, capacity);
      setFacilities((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update facility capacity.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSyncOsmByQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!osmQuery.trim()) return;
    setSyncingOsm(true);
    setError(null);
    try {
      const res = await syncOsmFacilities({
        query: osmQuery.trim(),
        radiusKm: Number(osmRadius) || 10,
      });
      setSyncBanner(res);
      setOsmDialogOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live OpenStreetMap sync failed.');
    } finally {
      setSyncingOsm(false);
    }
  };

  const handleSyncOsmByGps = () => {
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Browser Geolocation API is unavailable; enter a city or pincode query instead.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setLocatingGps(false);
        setSyncingOsm(true);
        try {
          const res = await syncOsmFacilities({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            radiusKm: Number(osmRadius) || 10,
          });
          setSyncBanner(res);
          setOsmDialogOpen(false);
          await loadAll();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Live OpenStreetMap GPS sync failed.');
        } finally {
          setSyncingOsm(false);
        }
      },
      (geoErr) => {
        setLocatingGps(false);
        setError(`GPS permission denied or timed out: ${geoErr.message}`);
      },
      { enableHighAccuracy: true, timeout: 12_000 }
    );
  };

  const handleFillRegisterCoordsFromGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Browser Geolocation API is unavailable.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFacLat(pos.coords.latitude.toFixed(6));
        setFacLon(pos.coords.longitude.toFixed(6));
        setLocatingGps(false);
      },
      (geoErr) => {
        setLocatingGps(false);
        setError(`Unable to capture GPS coordinates: ${geoErr.message}`);
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  const handleRegisterFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingFac(true);
    setError(null);
    try {
      const { facility } = await createFacility({
        name: facName,
        level: facLevel,
        role: facRole,
        lat: Number(facLat),
        lon: Number(facLon),
        services: facServices,
        schemes: facSchemes,
        capacity: 'available',
        beds: Number(facBeds),
        phone: facPhone,
        address: facAddress,
      });
      setFacilities((prev) => [...prev, facility]);
      setFacName('');
      setFacPhone('');
      setFacAddress('');
      setFacLat('');
      setFacLon('');
      setFacBeds('0');
      setFacServices([]);
      setDialogOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register facility.');
    } finally {
      setCreatingFac(false);
    }
  };

  const openVerifyModal = (fac: FacilityDTO) => {
    setEditingFac(fac);
    setEditLevel(fac.level);
    setEditRole(fac.role);
    setEditPhone(fac.phone || '');
    setEditAddress(fac.address || '');
    setEditBeds(String(fac.beds ?? 0));
    setEditCapacity(fac.capacity);
    setEditServices([...(fac.services || [])]);
    setEditSchemes([...(fac.schemes || [])]);
  };

  const handleSaveFacilityVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFac) return;
    setSavingEdit(true);
    setError(null);
    try {
      const { facility: updated } = await updateFacilityDetails(editingFac.id, {
        level: editLevel,
        role: editRole,
        phone: editPhone,
        address: editAddress,
        beds: Number(editBeds) || 0,
        capacity: editCapacity,
        services: editServices,
        schemes: editSchemes,
        capabilitiesVerified: true,
      });
      setFacilities((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      setEditingFac(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update facility capabilities.');
    } finally {
      setSavingEdit(false);
    }
  };

  const filteredReferrals = useMemo(() => {
    const q = referralQuery.trim().toLowerCase();
    return referrals.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        (r.fields?.patientName || '').toLowerCase().includes(q) ||
        (r.fields?.chiefComplaint || '').toLowerCase().includes(q) ||
        (r.referrerFacilityName || '').toLowerCase().includes(q) ||
        (r.chosenFacilityName || '').toLowerCase().includes(q)
      );
    });
  }, [referrals, referralQuery, statusFilter]);

  const filteredFacilities = useMemo(() => {
    const q = facilityQuery.trim().toLowerCase();
    return facilities.filter((f) => {
      if (levelFilter !== 'ALL' && f.level !== levelFilter) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.address.toLowerCase().includes(q) ||
        f.phone.toLowerCase().includes(q)
      );
    });
  }, [facilities, facilityQuery, levelFilter]);

  const paginatedReferrals = useMemo(
    () => paginateItems(filteredReferrals, referralPage, referralPageSize),
    [filteredReferrals, referralPage, referralPageSize]
  );

  const paginatedFacilities = useMemo(
    () => paginateItems(filteredFacilities, facilityPage, facilityPageSize),
    [filteredFacilities, facilityPage, facilityPageSize]
  );

  useEffect(() => {
    setReferralPage((current) => clampPage(current, filteredReferrals.length, referralPageSize));
  }, [filteredReferrals.length, referralPageSize]);

  useEffect(() => {
    setFacilityPage((current) => clampPage(current, filteredFacilities.length, facilityPageSize));
  }, [filteredFacilities.length, facilityPageSize]);

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      {/* Command Center Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200/80 pb-6 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="info">Network Operations</Badge>
            <Badge variant={dbConnected ? 'success' : 'critical'}>
              <Database className="h-3 w-3" />
              <span>{dbConnected ? 'PostgreSQL Live' : 'DB Disconnected'}</span>
            </Badge>
            <Badge variant="outline">
              <Compass className="h-3 w-3 text-blue-600" />
              <span>Live OpenStreetMap Directory</span>
            </Badge>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Clinical Referral Command Center
          </h1>
          <p className="text-sm text-slate-600">
            Real-time obstetric transfer telemetry, live OpenStreetMap hospital sync, and clinical capability verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Live OpenStreetMap Sync Modal */}
          <Dialog open={osmDialogOpen} onOpenChange={setOsmDialogOpen}>
            <DialogTrigger asChild>
              <Button type="button" variant="secondary" disabled={!dbConnected}>
                <Compass className="h-4 w-4 text-blue-600" />
                <span>Sync OpenStreetMap</span>
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Live OpenStreetMap &amp; GPS Hospital Sync</DialogTitle>
                <DialogDescription>
                  Query Overpass QL and Nominatim in real time to import authentic hospitals and
                  clinics into PostgreSQL with zero static seed data.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 pt-2">
                <div className="space-y-1.5">
                  <Label htmlFor="dash-osm-radius">Search Radius</Label>
                  <Select value={osmRadius} onValueChange={setOsmRadius}>
                    <SelectTrigger id="dash-osm-radius">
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

                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={syncingOsm || locatingGps}
                  onClick={handleSyncOsmByGps}
                >
                  <LocateFixed className="h-4 w-4 text-blue-600" />
                  <span>
                    {locatingGps
                      ? 'Acquiring Browser GPS...'
                      : syncingOsm
                      ? 'Syncing Overpass API...'
                      : 'Use My Live Browser GPS & Sync Nearby'}
                  </span>
                </Button>

                <form onSubmit={handleSyncOsmByQuery} className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="dash-osm-query">Or Search City / District / Locality / PIN</Label>
                    <Input
                      id="dash-osm-query"
                      value={osmQuery}
                      onChange={(e) => setOsmQuery(e.target.value)}
                      placeholder="e.g., Bengaluru, Mysuru, Hubballi, 560002"
                    />
                  </div>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setOsmDialogOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={syncingOsm || locatingGps || !osmQuery.trim()}
                    >
                      <RefreshCw className={cn('h-4 w-4', syncingOsm && 'animate-spin')} />
                      <span>{syncingOsm ? 'Querying OpenStreetMap...' : 'Sync Live Hospitals'}</span>
                    </Button>
                  </DialogFooter>
                </form>
              </div>
            </DialogContent>
          </Dialog>

          {/* Register Healthcare Facility Modal */}
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button type="button" variant="outline">
                <Building2 className="h-4 w-4" />
                <span>Register Facility</span>
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Register Healthcare Facility</DialogTitle>
                <DialogDescription>
                  Add a real referring PHC/UPHC or receiving hospital to the PostgreSQL routing directory.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleRegisterFacility} className="space-y-4 pt-2">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-name">Facility Name *</Label>
                    <Input
                      id="reg-name"
                      required
                      value={facName}
                      onChange={(e) => setFacName(e.target.value)}
                      placeholder="Official hospital or PHC name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-phone">Emergency / Reception Phone *</Label>
                    <Input
                      id="reg-phone"
                      required
                      value={facPhone}
                      onChange={(e) => setFacPhone(e.target.value)}
                      placeholder="+91-..."
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-level">Facility Level</Label>
                    <Select
                      value={facLevel}
                      onValueChange={(v) => setFacLevel(v as FacilityLevel)}
                    >
                      <SelectTrigger id="reg-level">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="PHC">PHC / UPHC</SelectItem>
                        <SelectItem value="CHC">CHC / General Hospital</SelectItem>
                        <SelectItem value="DH">District Hospital (DH)</SelectItem>
                        <SelectItem value="MC">Medical College (MC)</SelectItem>
                        <SelectItem value="Private">Private / Trust Hospital</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-role">Network Role</Label>
                    <Select
                      value={facRole}
                      onValueChange={(v) => setFacRole(v as FacilityRole)}
                    >
                      <SelectTrigger id="reg-role">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="receiver">Receiving Hospital</SelectItem>
                        <SelectItem value="referrer">Referring PHC / UPHC</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Geographic Coordinates (WGS84) *</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={locatingGps}
                      onClick={handleFillRegisterCoordsFromGps}
                    >
                      <LocateFixed className="h-3.5 w-3.5 text-blue-600" />
                      <span>{locatingGps ? 'Locating...' : 'Fill from Live GPS'}</span>
                    </Button>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="reg-lat" className="text-xs text-slate-500">
                        Latitude
                      </Label>
                      <Input
                        id="reg-lat"
                        type="number"
                        step="any"
                        required
                        placeholder="e.g., 12.9716"
                        className="tabular-nums"
                        value={facLat}
                        onChange={(e) => setFacLat(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="reg-lon" className="text-xs text-slate-500">
                        Longitude
                      </Label>
                      <Input
                        id="reg-lon"
                        type="number"
                        step="any"
                        required
                        placeholder="e.g., 77.5946"
                        className="tabular-nums"
                        value={facLon}
                        onChange={(e) => setFacLon(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="reg-addr">Full Street Address *</Label>
                  <Input
                    id="reg-addr"
                    required
                    value={facAddress}
                    onChange={(e) => setFacAddress(e.target.value)}
                    placeholder="Street, Locality, City, PIN"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-beds">Verified Maternity / EmOC Beds</Label>
                    <Input
                      id="reg-beds"
                      type="number"
                      min={0}
                      className="tabular-nums"
                      value={facBeds}
                      onChange={(e) => setFacBeds(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Accepted Schemes</Label>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {VALID_SCHEMES.map((sch) => {
                        const selected = facSchemes.includes(sch);
                        return (
                          <Button
                            key={sch}
                            type="button"
                            size="sm"
                            variant={selected ? 'default' : 'outline'}
                            onClick={() =>
                              setFacSchemes((prev) =>
                                selected ? prev.filter((x) => x !== sch) : [...prev, sch]
                              )
                            }
                          >
                            {sch}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Verified Clinical Capabilities</Label>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {VALID_SERVICES.map((svc) => {
                      const selected = facServices.includes(svc);
                      return (
                        <Button
                          key={svc}
                          type="button"
                          size="sm"
                          variant={selected ? 'default' : 'outline'}
                          onClick={() =>
                            setFacServices((prev) =>
                              selected ? prev.filter((x) => x !== svc) : [...prev, svc]
                            )
                          }
                        >
                          {formatServiceName(svc)}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                <DialogFooter className="pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDialogOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="success" disabled={creatingFac}>
                    {creatingFac ? 'Saving...' : 'Save Facility'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

          <Button asChild>
            <Link href="/">
              <Plus className="h-4 w-4" />
              <span>New Voice Handoff</span>
            </Link>
          </Button>
        </div>
      </div>

      {/* Verify / Edit Hospital Capabilities Modal */}
      <Dialog open={Boolean(editingFac)} onOpenChange={(open) => !open && setEditingFac(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verify &amp; Configure Facility Capabilities</DialogTitle>
            <DialogDescription>
              {editingFac?.name} — Duty officers can confirm specialist services, schemes, emergency phone, and capacity for hospital matching. Directory data alone does not confirm real-time availability.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveFacilityVerification} className="space-y-4 pt-2">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-level">Facility Level</Label>
                <Select
                  value={editLevel}
                  onValueChange={(v) => setEditLevel(v as FacilityLevel)}
                >
                  <SelectTrigger id="edit-level">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PHC">PHC / UPHC</SelectItem>
                    <SelectItem value="CHC">CHC / General Hospital</SelectItem>
                    <SelectItem value="DH">District Hospital (DH)</SelectItem>
                    <SelectItem value="MC">Medical College (MC)</SelectItem>
                    <SelectItem value="Private">Private / Trust Hospital</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-role">Network Role</Label>
                <Select value={editRole} onValueChange={(v) => setEditRole(v as FacilityRole)}>
                  <SelectTrigger id="edit-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="receiver">Receiving Hospital</SelectItem>
                    <SelectItem value="referrer">Referring PHC / Clinic</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-phone">Emergency / Casualty Phone</Label>
                <Input
                  id="edit-phone"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="+91-..."
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-beds">Verified Maternity / ICU Beds</Label>
                <Input
                  id="edit-beds"
                  type="number"
                  min={0}
                  className="tabular-nums"
                  value={editBeds}
                  onChange={(e) => setEditBeds(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-addr">Address</Label>
              <Input
                id="edit-addr"
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Accepted Financial Schemes</Label>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {VALID_SCHEMES.map((sch) => {
                  const selected = editSchemes.includes(sch);
                  return (
                    <Button
                      key={sch}
                      type="button"
                      size="sm"
                      variant={selected ? 'default' : 'outline'}
                      onClick={() =>
                        setEditSchemes((prev) =>
                          selected ? prev.filter((x) => x !== sch) : [...prev, sch]
                        )
                      }
                    >
                      {sch}
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Verified Clinical Capabilities</Label>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {VALID_SERVICES.map((svc) => {
                  const selected = editServices.includes(svc);
                  return (
                    <Button
                      key={svc}
                      type="button"
                      size="sm"
                      variant={selected ? 'default' : 'outline'}
                      onClick={() =>
                        setEditServices((prev) =>
                          selected ? prev.filter((x) => x !== svc) : [...prev, svc]
                        )
                      }
                    >
                      {formatServiceName(svc)}
                    </Button>
                  );
                })}
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setEditingFac(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="success" disabled={savingEdit}>
                {savingEdit ? 'Saving...' : 'Verify & Save Capabilities'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {!dbConnected && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>PostgreSQL Not Connected</AlertTitle>
          <AlertDescription>
            Update <code>DATABASE_URL</code> in <code>.env</code> and run{' '}
            <code>npx prisma db push</code>.
          </AlertDescription>
        </Alert>
      )}

      {syncBanner && (
        <Alert variant="success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>
            Live OpenStreetMap Sync Complete ({syncBanner.syncedCount} facilities within{' '}
            {syncBanner.radiusKm} km)
          </AlertTitle>
          <AlertDescription>
            Added {syncBanner.createdCount} new facilities and refreshed {syncBanner.updatedCount}{' '}
            records around <strong>{syncBanner.center.label}</strong>. Use{' '}
            <strong>Verify / Edit</strong> on any hospital row to confirm specialist EmOC capabilities.
            {syncBanner.govEnrichment && (
              <span className="mt-1 block">
                {syncBanner.govEnrichment.error
                  ? `data.gov.in enrichment unavailable: ${syncBanner.govEnrichment.error}`
                  : syncBanner.govEnrichment.configured
                  ? `data.gov.in directory filled missing phone/bed/capability data for ${syncBanner.govEnrichment.enrichedCount} facilities.`
                  : 'data.gov.in enrichment is off (set DATA_GOV_API_KEY and DATA_GOV_HOSPITAL_RESOURCE_ID).'}
              </span>
            )}
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Operational Alert</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* 4 Executive KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-start justify-between p-5">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Referrals
              </p>
              <p className="text-3xl font-bold tabular-nums text-slate-900">{stats.total}</p>
              <p className="text-xs text-slate-500">Recorded in PostgreSQL</p>
            </div>
            <div className="rounded-xl bg-blue-50 p-2.5 text-blue-600">
              <Activity className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-start justify-between p-5">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Avg Time to Accept
              </p>
              <p className="text-3xl font-bold tabular-nums text-slate-900">
                {stats.avgMinutesToAccept !== null ? `${stats.avgMinutesToAccept}m` : '—'}
              </p>
              <p className="text-xs text-slate-500">Dispatch to casualty sign-off</p>
            </div>
            <div className="rounded-xl bg-amber-50 p-2.5 text-amber-600">
              <Timer className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-start justify-between p-5">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Outcome Loop Closure
              </p>
              <p className="text-3xl font-bold tabular-nums text-slate-900">
                {stats.outcomeFeedbackPercent}%
              </p>
              <p className="text-xs text-slate-500">Dispatched cases with outcome</p>
            </div>
            <div className="rounded-xl bg-emerald-50 p-2.5 text-emerald-600">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-start justify-between p-5">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Avg Voice Capture
              </p>
              <p className="text-3xl font-bold tabular-nums text-slate-900">
                {stats.avgNoteSeconds !== null ? `${stats.avgNoteSeconds}s` : '—'}
              </p>
              <p className="text-xs text-slate-500">Clinician dictation duration</p>
            </div>
            <div className="rounded-xl bg-slate-100 p-2.5 text-slate-700">
              <Mic className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Status Distribution Strip */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Status Distribution
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {(Object.keys(stats.byStatus) as ReferralStatus[]).map((st) => (
              <Badge key={st} variant={STATUS_VARIANT[st]} className="tabular-nums">
                {st.toUpperCase()}: {stats.byStatus[st]}
              </Badge>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Main Operations Tabs: Referrals Log vs Hospital Capacity Directory */}
      <Tabs defaultValue="referrals" className="w-full">
        <TabsList>
          <TabsTrigger value="referrals">
            Referrals Log ({referrals.length})
          </TabsTrigger>
          <TabsTrigger value="facilities">
            Live Hospital Directory ({facilities.length})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: REFERRALS LOG */}
        <TabsContent value="referrals">
          <Card>
            <CardHeader className="border-b border-slate-100 pb-4">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                <div>
                  <CardTitle>Clinical Referrals Registry</CardTitle>
                  <CardDescription>
                    Live patient handoffs, triage acuity levels, and closed-loop status links.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                    <Input
                      value={referralQuery}
                      onChange={(e) => {
                        setReferralQuery(e.target.value);
                        setReferralPage(1);
                      }}
                      placeholder="Search patient, ID, hospital..."
                      className="pl-9"
                    />
                  </div>
                  <div className="w-full sm:w-44">
                    <Select
                      value={statusFilter}
                      onValueChange={(value) => {
                        setStatusFilter(value);
                        setReferralPage(1);
                      }}
                    >
                      <SelectTrigger aria-label="Filter by status">
                        <SelectValue placeholder="All Statuses" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All Statuses</SelectItem>
                        <SelectItem value="sent">Sent</SelectItem>
                        <SelectItem value="seen">Seen</SelectItem>
                        <SelectItem value="acknowledged">Acknowledged</SelectItem>
                        <SelectItem value="accepted">Accepted</SelectItem>
                        <SelectItem value="need_info">Need Info</SelectItem>
                        <SelectItem value="declined">Declined</SelectItem>
                        <SelectItem value="outcome">Outcome</SelectItem>
                        <SelectItem value="draft">Draft</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Referral ID</TableHead>
                    <TableHead>Acuity</TableHead>
                    <TableHead>Patient &amp; Complaint</TableHead>
                    <TableHead>Transfer Route</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Capture</TableHead>
                    <TableHead className="text-right">Workspaces</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedReferrals.items.map((r) => {
                    const urg = r.missingCritical.length > 0
                      ? 'INCOMPLETE'
                      : r.fields?.urgency || 'INCOMPLETE';
                    const urgVar =
                      urg === 'RED' ? 'critical' : urg === 'AMBER' || urg === 'INCOMPLETE' ? 'warning' : 'success';
                    return (
                      <TableRow key={r.id}>
                        <TableCell>
                          <div className="font-mono text-xs font-semibold text-slate-900">
                            {r.id}
                          </div>
                          <div className="flex items-center gap-1 text-xs text-slate-500 tabular-nums">
                            <Clock className="h-3 w-3" />
                            <span>
                              {new Date(r.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={urgVar}>{urg}</Badge>
                          {r.missingCritical.length > 0 && (
                            <div className="mt-1 max-w-40 text-xs text-amber-800">
                              Review: {r.missingCritical
                                .map((field) => CRITICAL_FIELD_LABELS[field] || field)
                                .join(', ')}
                              {r.timeline.find((item) => item.note?.startsWith('Incomplete clinical assessment reviewed for emergency dispatch:'))?.note && (
                                <div className="mt-1">
                                  Emergency reason: {r.timeline
                                    .find((item) => item.note?.startsWith('Incomplete clinical assessment reviewed for emergency dispatch:'))
                                    ?.note?.replace(/^Incomplete clinical assessment reviewed for emergency dispatch:\s*/, '')}
                                </div>
                              )}
                            </div>
                          )}
                          {r.urgencyConfirmed && r.clinicalReviewConfirmed && (
                            <div className="mt-1 text-xs text-emerald-700">Clinician reviewed &amp; confirmed</div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="font-semibold text-slate-900">
                            {r.fields?.patientName || 'Unnamed'}{' '}
                            <span className="font-normal text-slate-500 tabular-nums">
                              ({r.fields?.age ?? '?'}y)
                            </span>
                          </div>
                          <div className="max-w-xs truncate text-xs text-slate-500">
                            {r.fields?.chiefComplaint || '—'}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="text-xs font-medium text-slate-700">
                            {r.referrerFacilityName || r.referrerFacilityId || 'Live GPS Origin'}
                          </div>
                          <div className="flex items-center gap-1 text-xs font-semibold text-slate-900">
                            <ArrowRight className="h-3 w-3 text-blue-600" />
                            <span>{r.chosenFacilityName || 'Unassigned'}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={STATUS_VARIANT[r.status]}>
                            {r.status.toUpperCase()}
                          </Badge>
                        </TableCell>
                        <TableCell className="tabular-nums text-xs text-slate-600">
                          {r.noteSeconds ? `${r.noteSeconds}s` : '—'}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button asChild variant="outline" size="sm">
                              <Link href={`/status/${r.id}`}>Status</Link>
                            </Button>
                            <Button asChild variant="secondary" size="sm">
                              <Link href={`/r/${r.id}`}>
                                <span>Casualty</span>
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {filteredReferrals.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="py-10 text-center text-slate-500">
                        {referrals.length === 0
                          ? 'No referrals recorded yet. Initiate a real patient referral from Referral Intake to populate this registry.'
                          : 'No referrals match the current search or status filter.'}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              <PaginationControls
                currentPage={paginatedReferrals.currentPage}
                totalPages={paginatedReferrals.totalPages}
                totalItems={paginatedReferrals.totalItems}
                startItem={paginatedReferrals.startItem}
                endItem={paginatedReferrals.endItem}
                pageSize={paginatedReferrals.pageSize}
                itemLabelSingular="referral"
                itemLabelPlural="referrals"
                onPageChange={setReferralPage}
                onPageSizeChange={(size) => {
                  setReferralPageSize(size);
                  setReferralPage(1);
                }}
                ariaLabel="Clinical referrals registry pagination"
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: HOSPITAL CAPACITY DIRECTORY */}
        <TabsContent value="facilities">
          <Card>
            <CardHeader className="border-b border-slate-100 pb-4">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                <div>
                  <CardTitle>Live OpenStreetMap &amp; Registered Hospital Directory</CardTitle>
                  <CardDescription>
                    Toggle real-time maternity/ICU capacity or verify specialist capabilities on
                    OpenStreetMap-synced facilities.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!dbConnected}
                    onClick={() => setOsmDialogOpen(true)}
                  >
                    <Compass className="h-4 w-4 text-blue-600" />
                    <span>Sync OpenStreetMap</span>
                  </Button>
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                    <Input
                      value={facilityQuery}
                      onChange={(e) => {
                        setFacilityQuery(e.target.value);
                        setFacilityPage(1);
                      }}
                      placeholder="Search hospital or locality..."
                      className="pl-9"
                    />
                  </div>
                  <div className="w-full sm:w-40">
                    <Select
                      value={levelFilter}
                      onValueChange={(value) => {
                        setLevelFilter(value);
                        setFacilityPage(1);
                      }}
                    >
                      <SelectTrigger aria-label="Filter by level">
                        <SelectValue placeholder="All Levels" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All Levels</SelectItem>
                        <SelectItem value="PHC">PHC / UPHC</SelectItem>
                        <SelectItem value="CHC">CHC</SelectItem>
                        <SelectItem value="DH">District Hospital</SelectItem>
                        <SelectItem value="MC">Medical College</SelectItem>
                        <SelectItem value="Private">Private / Trust</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Facility, Source &amp; Contact</TableHead>
                    <TableHead>Capabilities &amp; Schemes</TableHead>
                    <TableHead>Live Capacity</TableHead>
                    <TableHead className="text-right">Governance &amp; Availability</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedFacilities.items.map((fac) => {
                    const isCapacityVerified = fac.capacityVerified === true;
                    const capVariant = !isCapacityVerified
                      ? 'secondary'
                      : fac.capacity === 'available'
                        ? 'success'
                        : fac.capacity === 'limited'
                        ? 'warning'
                        : 'critical';

                    return (
                      <TableRow key={fac.id}>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900">{fac.name}</span>
                            <Badge variant="outline">{fac.level}</Badge>
                            <Badge variant={fac.source === 'osm' ? 'info' : 'secondary'}>
                              {fac.source === 'osm' ? 'OpenStreetMap' : 'Manual'}
                            </Badge>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">{fac.address}</div>
                          <div className="mt-0.5 font-mono text-xs text-slate-600">
                            {fac.phone || 'Phone not listed in OSM'}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="mb-1.5 flex items-center gap-1.5">
                            {fac.capabilitiesVerified ? (
                              <Badge variant="success">
                                <ShieldCheck className="h-3 w-3" />
                                <span>Verified</span>
                              </Badge>
                            ) : (
                              <Badge variant="warning">Unverified OSM Tags</Badge>
                            )}
                          </div>
                          <div className="flex max-w-md flex-wrap gap-1">
                            {fac.services.length > 0 ? (
                              fac.services.map((svc) => (
                                <Badge key={svc} variant="secondary" className="font-normal">
                                  {formatServiceName(svc)}
                                </Badge>
                              ))
                            ) : (
                              <span className="text-xs text-slate-400">
                                Click Verify / Edit to record OT/ICU/Blood Bank services
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5 text-xs text-slate-500">
                            Schemes: {fac.schemes.join(', ') || 'None specified'}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={capVariant} className="tabular-nums">
                            {isCapacityVerified ? fac.capacity.toUpperCase() : 'CAPACITY UNKNOWN'} (
                            {fac.beds > 0 ? `${fac.beds} listed beds` : 'bed count unverified'})
                          </Badge>
                          <div className="mt-1 text-xs text-slate-500">{fac.updatedAgo}</div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openVerifyModal(fac)}
                            >
                              <Settings2 className="h-3.5 w-3.5" />
                              <span>Verify / Edit</span>
                            </Button>
                            <div
                              role="group"
                              aria-label={`Capacity availability for ${fac.name}`}
                              className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1"
                            >
                              {(['available', 'limited', 'unavailable'] as CapacityStatus[]).map(
                                (cap) => {
                                  const isConfirmedCapacity = isCapacityVerified && fac.capacity === cap;
                                  const activeVariant =
                                    cap === 'available'
                                      ? 'success'
                                      : cap === 'limited'
                                      ? 'warning'
                                      : 'destructive';
                                  return (
                                    <Button
                                      key={cap}
                                      type="button"
                                      size="sm"
                                      variant={isConfirmedCapacity ? activeVariant : 'ghost'}
                                      aria-pressed={isConfirmedCapacity}
                                      disabled={updatingId === fac.id || isConfirmedCapacity}
                                      onClick={() => handleToggleCapacity(fac, cap)}
                                      className={cn(
                                        'h-8 px-2.5 text-xs capitalize',
                                        isConfirmedCapacity && 'disabled:opacity-100'
                                      )}
                                    >
                                      {cap}
                                    </Button>
                                  );
                                }
                              )}
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {filteredFacilities.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="py-10 text-center text-slate-500">
                        {facilities.length === 0
                          ? 'No facilities synced yet. Click "Sync OpenStreetMap" above to import real hospitals around your live GPS or city.'
                          : 'No facilities match the current filter.'}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              <PaginationControls
                currentPage={paginatedFacilities.currentPage}
                totalPages={paginatedFacilities.totalPages}
                totalItems={paginatedFacilities.totalItems}
                startItem={paginatedFacilities.startItem}
                endItem={paginatedFacilities.endItem}
                pageSize={paginatedFacilities.pageSize}
                itemLabelSingular="facility"
                itemLabelPlural="facilities"
                onPageChange={setFacilityPage}
                onPageSizeChange={(size) => {
                  setFacilityPageSize(size);
                  setFacilityPage(1);
                }}
                ariaLabel="Live hospital directory pagination"
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
