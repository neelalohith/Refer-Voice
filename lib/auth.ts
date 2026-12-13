import crypto from 'node:crypto';
import type { UserRole } from '@prisma/client';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { prisma } from './prisma';

export const SESSION_COOKIE_NAME = 'rv_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  facilityId: string | null;
  facilityName?: string | null;
}

function getSessionSecret(): string {
  const configured = (process.env.SESSION_SECRET || process.env.REFERRAL_SIGNING_SECRET || '').trim();
  if (configured && !/^your_/i.test(configured)) {
    return configured;
  }
  const fallbackSeed =
    process.env.DATABASE_URL || 'refervoice-clinical-handoff-zero-env-session-key-v1';
  return crypto.createHash('sha256').update(`rv-session:${fallbackSeed}`).digest('hex');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

interface SessionPayload {
  uid: string;
  role: UserRole;
  exp: number;
}

export function createSessionToken(user: { id: string; role: UserRole }, nowMs = Date.now()): string {
  const payload: SessionPayload = {
    uid: user.id,
    role: user.role,
    exp: nowMs + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | null | undefined, nowMs = Date.now()): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed?.uid || !parsed?.role || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < nowMs) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getServerSession(): Promise<SessionUser | null> {
  try {
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const payload = verifySessionToken(rawToken);
    if (!payload) return null;

    const user = await prisma.user.findUnique({
      where: { id: payload.uid },
      include: { facility: { select: { name: true } } },
    });
    if (!user) return null;

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      facilityId: user.facilityId,
      facilityName: user.facility?.name ?? null,
    };
  } catch {
    return null;
  }
}

export function setSessionCookie(
  res: NextResponse,
  user: { id: string; role: UserRole },
  isHttps = false
): void {
  const token = createSessionToken(user);
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(res: NextResponse, isHttps = false): void {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: 0,
  });
}

/**
 * Centralized RBAC & resource-ownership check for referral access.
 * - ADMIN: aggregate oversight access (PII masked on dashboard)
 * - REFERRER: only referrals created by this clinician or originating from their assigned PHC
 * - RECEIVER: only referrals routed to their assigned receiving hospital
 */
export function canUserAccessReferral(
  user: SessionUser | null,
  referral: {
    createdByUserId?: string | null;
    referrerFacilityId?: string | null;
    chosenFacilityId?: string | null;
  }
): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  if (user.role === 'REFERRER') {
    if (referral.createdByUserId && referral.createdByUserId === user.id) return true;
    if (user.facilityId && referral.referrerFacilityId === user.facilityId) return true;
    return false;
  }
  if (user.role === 'RECEIVER') {
    return Boolean(user.facilityId && referral.chosenFacilityId === user.facilityId);
  }
  return false;
}

export function canUserModifyFacility(user: SessionUser | null, facilityId: string): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  if (user.role === 'RECEIVER') {
    return Boolean(user.facilityId && user.facilityId === facilityId);
  }
  return false;
}
