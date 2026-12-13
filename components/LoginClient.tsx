'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import React, { useMemo, useState } from 'react';
import { AlertTriangle, Building2, Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FacilityDTO } from '@/lib/types';

type RoleOption = 'REFERRER' | 'RECEIVER' | 'ADMIN';

const NONE_FACILITY = '__none__';

export function LoginClient({ facilities }: { facilities: FacilityDTO[] }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams?.get('next') || '';
  const paramRole = searchParams?.get('role')?.toUpperCase();
  const initialRole: RoleOption =
    paramRole === 'RECEIVER' || paramRole === 'ADMIN' || paramRole === 'REFERRER'
      ? paramRole
      : 'REFERRER';
  const initialTab: 'login' | 'register' =
    searchParams?.get('mode') === 'register' ? 'register' : 'login';

  const [tab, setTab] = useState<'login' | 'register'>(initialTab);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<RoleOption>(initialRole);
  const [facilityId, setFacilityId] = useState<string>(NONE_FACILITY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const referrerFacilities = useMemo(
    () => facilities.filter((f) => f.role === 'referrer' || f.level === 'PHC'),
    [facilities]
  );
  const receiverFacilities = useMemo(
    () => facilities.filter((f) => f.role === 'receiver' && f.level !== 'PHC'),
    [facilities]
  );

  const redirectForRole = (userRole: RoleOption) => {
    if (nextPath && nextPath.startsWith('/')) {
      router.push(nextPath);
      router.refresh();
      return;
    }
    if (userRole === 'ADMIN') router.push('/dashboard');
    else if (userRole === 'RECEIVER') router.push('/receiver');
    else router.push('/');
    router.refresh();
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as {
        user?: { role: RoleOption };
        error?: string;
      };
      if (!res.ok || !data.user) {
        throw new Error(data.error || 'Sign-in failed.');
      }
      redirectForRole(data.user.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const selectedFacility =
        role === 'ADMIN' || facilityId === NONE_FACILITY ? null : facilityId;
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          password,
          role,
          facilityId: selectedFacility,
        }),
      });
      const data = (await res.json()) as {
        user?: { role: RoleOption };
        error?: string;
      };
      if (!res.ok || !data.user) {
        throw new Error(data.error || 'Registration failed.');
      }
      redirectForRole(data.user.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:px-6">
      <Card className="shadow-md">
        <CardHeader className="space-y-2 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-2">
            <Badge variant="success">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Role-Based Access Control</span>
            </Badge>
            <Badge variant="outline">HttpOnly Signed Session</Badge>
          </div>
          <CardTitle className="text-2xl">Clinical Profile Sign In</CardTitle>
          <CardDescription>
            ReferVoice enforces strict role and facility separation: referrers see only their own
            referrals, receiving doctors see only cases routed to their hospital, and district
            admins see PII-masked oversight telemetry.
          </CardDescription>
        </CardHeader>

        <CardContent className="pt-6">
          {error && (
            <Alert variant="destructive" className="mb-4">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Authentication Error</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <Tabs value={tab} onValueChange={(v) => { setTab(v as 'login' | 'register'); setError(null); }}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="login">Sign In</TabsTrigger>
              <TabsTrigger value="register">Create Clinical Account</TabsTrigger>
            </TabsList>

            <TabsContent value="login" className="pt-4">
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="login-email">Clinical Email</Label>
                  <Input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="doctor@phc.gov.in"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="login-password">Password</Label>
                  <Input
                    id="login-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                  />
                </div>
                <Button type="submit" size="lg" className="w-full" disabled={busy}>
                  <Lock className="h-4 w-4" />
                  <span>{busy ? 'Signing in...' : 'Sign In'}</span>
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="register" className="pt-4">
              <form onSubmit={handleRegister} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="reg-name">Full Name</Label>
                  <Input
                    id="reg-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Dr. Kavitha Rao"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="reg-email">Clinical Email</Label>
                  <Input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="kavitha@hospital.org"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="reg-password">Password (min 6 characters)</Label>
                  <Input
                    id="reg-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create a strong password"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="reg-role">Clinical Role</Label>
                  <Select
                    value={role}
                    onValueChange={(v) => {
                      setRole(v as RoleOption);
                      setFacilityId(NONE_FACILITY);
                    }}
                  >
                    <SelectTrigger id="reg-role">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="REFERRER">
                        Referring Clinician (PHC / Field)
                      </SelectItem>
                      <SelectItem value="RECEIVER">
                        Receiving Hospital Casualty Officer
                      </SelectItem>
                      <SelectItem value="ADMIN">
                        District Command Center Admin
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {role !== 'ADMIN' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-facility">
                      <span className="inline-flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 text-slate-500" />
                        <span>
                          {role === 'RECEIVER'
                            ? 'Assigned Receiving Hospital (Required)'
                            : 'Assigned PHC / Clinic (Optional)'}
                        </span>
                      </span>
                    </Label>
                    <Select value={facilityId} onValueChange={setFacilityId}>
                      <SelectTrigger id="reg-facility">
                        <SelectValue placeholder="Select facility" />
                      </SelectTrigger>
                      <SelectContent>
                        {role === 'REFERRER' && (
                          <SelectItem value={NONE_FACILITY}>
                            Field / Mobile GPS Clinician (No fixed PHC)
                          </SelectItem>
                        )}
                        {(role === 'RECEIVER' ? receiverFacilities : referrerFacilities).map((f) => (
                          <SelectItem key={f.id} value={f.id}>
                            {f.name} ({f.level})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <Button type="submit" size="lg" className="w-full" disabled={busy}>
                  <UserPlus className="h-4 w-4" />
                  <span>{busy ? 'Creating Account...' : 'Create Account & Sign In'}</span>
                </Button>
              </form>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
