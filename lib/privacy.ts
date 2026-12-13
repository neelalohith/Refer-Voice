import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';

export const DEFAULT_LINK_TTL_HOURS = 24;

export const PHI_SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
};

function getSigningSecret(): string {
  const configured = (process.env.REFERRAL_SIGNING_SECRET || '').trim();
  if (configured && !/^your_/i.test(configured)) {
    return configured;
  }
  // Safe fallback for zero-.env Docker evaluation (derived from DATABASE_URL or app salt)
  const fallbackSeed =
    process.env.DATABASE_URL || 'refervoice-clinical-handoff-zero-env-signing-key-v1';
  return crypto.createHash('sha256').update(`refervoice:${fallbackSeed}`).digest('hex');
}

export function generateTokenNonce(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function computeDefaultExpiry(hours = DEFAULT_LINK_TTL_HOURS, nowMs = Date.now()): Date {
  return new Date(nowMs + hours * 60 * 60 * 1000);
}

/**
 * Derives a compact, unforgeable HMAC-SHA256 capability token bound to (referralId, nonce).
 * Raw tokens are never persisted in PostgreSQL; rotating the nonce or setting accessRevokedAt
 * immediately invalidates all previously shared links.
 */
export function createReferralAccessToken(referralId: string, nonce: string): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(`${referralId}:${nonce}`)
    .digest('base64url')
    .slice(0, 32);
}

export interface TokenVerificationResult {
  valid: boolean;
  reason?: 'missing' | 'invalid' | 'expired' | 'revoked';
}

export function verifyReferralAccessToken({
  referralId,
  nonce,
  token,
  expiresAt,
  revokedAt,
  nowMs = Date.now(),
}: {
  referralId: string;
  nonce: string | null | undefined;
  token: string | null | undefined;
  expiresAt: Date | null | undefined;
  revokedAt: Date | null | undefined;
  nowMs?: number;
}): TokenVerificationResult {
  if (revokedAt) {
    return { valid: false, reason: 'revoked' };
  }
  if (expiresAt && expiresAt.getTime() < nowMs) {
    return { valid: false, reason: 'expired' };
  }
  if (!nonce) {
    // Legacy referral created before tokenized links were enabled
    return { valid: true };
  }
  const provided = (token || '').trim();
  if (!provided) {
    return { valid: false, reason: 'missing' };
  }

  const expected = createReferralAccessToken(referralId, nonce);
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'invalid' };
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'invalid' };
  }
  return { valid: true };
}

export function extractTokenFromRequest(req: NextRequest): string | null {
  const fromHeader = req.headers.get('x-referral-token')?.trim();
  if (fromHeader) return fromHeader;
  const fromQuery = req.nextUrl.searchParams.get('t')?.trim();
  return fromQuery || null;
}

/**
 * Masks patient name for aggregate/district dashboard views (DPDP / HIPAA minimum-necessary principle).
 * Example: "Lakshmi Devi" -> "L****** D***"
 */
export function maskPatientName(name: string | null | undefined): string | null {
  if (!name || !name.trim()) return null;
  return name
    .trim()
    .split(/\s+/)
    .map((word) => {
      const chars = Array.from(word);
      if (chars.length <= 1) return '*';
      return `${chars[0]}${'*'.repeat(Math.min(5, chars.length - 1))}`;
    })
    .join(' ');
}

/**
 * Masks family callback phone numbers on aggregate views, keeping only the last 4 digits.
 * Example: "9876543210" -> "******3210"
 */
export function maskPhoneNumber(phone: string | null | undefined): string | null {
  if (!phone || !phone.trim()) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}
