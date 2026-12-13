import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie } from '@/lib/auth';
import { PHI_SECURITY_HEADERS } from '@/lib/privacy';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const isHttps =
    req.headers.get('x-forwarded-proto') === 'https' || req.nextUrl.protocol === 'https:';
  const res = NextResponse.json({ ok: true }, { headers: PHI_SECURITY_HEADERS });
  clearSessionCookie(res, isHttps);
  return res;
}
