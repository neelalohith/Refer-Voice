import { NextRequest, NextResponse } from 'next/server';
import { setSessionCookie, verifyPassword } from '@/lib/auth';
import { PHI_SECURITY_HEADERS } from '@/lib/privacy';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { email?: unknown; password?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email and password are required.' },
        { status: 400, headers: PHI_SECURITY_HEADERS }
      );
    }

    const user = await prisma.user.findUnique({
      where: { email },
      include: { facility: { select: { name: true } } },
    });

    if (!user || !verifyPassword(password, user.passwordHash)) {
      return NextResponse.json(
        { error: 'Invalid email or password.' },
        { status: 401, headers: PHI_SECURITY_HEADERS }
      );
    }

    const isHttps =
      req.headers.get('x-forwarded-proto') === 'https' || req.nextUrl.protocol === 'https:';

    const res = NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          facilityId: user.facilityId,
          facilityName: user.facility?.name ?? null,
        },
      },
      { headers: PHI_SECURITY_HEADERS }
    );
    setSessionCookie(res, user, isHttps);
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sign-in failed.';
    return NextResponse.json({ error: msg }, { status: 500, headers: PHI_SECURITY_HEADERS });
  }
}
