import type { UserRole } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { hashPassword, setSessionCookie } from '@/lib/auth';
import { PHI_SECURITY_HEADERS } from '@/lib/privacy';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const VALID_ROLES = new Set<UserRole>(['REFERRER', 'RECEIVER', 'ADMIN']);

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      email?: unknown;
      password?: unknown;
      name?: unknown;
      role?: unknown;
      facilityId?: unknown;
    };

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const role = String(body.role || 'REFERRER').trim().toUpperCase() as UserRole;
    const facilityId =
      typeof body.facilityId === 'string' && body.facilityId.trim()
        ? body.facilityId.trim()
        : null;

    if (!email || !email.includes('@')) {
      return NextResponse.json(
        { error: 'A valid clinical email address is required.' },
        { status: 400, headers: PHI_SECURITY_HEADERS }
      );
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: 'Password must be at least 6 characters.' },
        { status: 400, headers: PHI_SECURITY_HEADERS }
      );
    }
    if (!name || name.length < 2) {
      return NextResponse.json(
        { error: 'Clinician or officer full name is required.' },
        { status: 400, headers: PHI_SECURITY_HEADERS }
      );
    }
    if (!VALID_ROLES.has(role)) {
      return NextResponse.json(
        { error: 'Role must be REFERRER, RECEIVER, or ADMIN.' },
        { status: 400, headers: PHI_SECURITY_HEADERS }
      );
    }
    if (role === 'RECEIVER' && !facilityId) {
      return NextResponse.json(
        { error: 'Receiving Hospital Doctor accounts must select their assigned hospital.' },
        { status: 400, headers: PHI_SECURITY_HEADERS }
      );
    }

    if (facilityId) {
      const fac = await prisma.facility.findUnique({ where: { id: facilityId } });
      if (!fac) {
        return NextResponse.json(
          { error: 'Selected facility does not exist.' },
          { status: 400, headers: PHI_SECURITY_HEADERS }
        );
      }
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { error: 'An account with this email already exists. Please sign in instead.' },
        { status: 409, headers: PHI_SECURITY_HEADERS }
      );
    }

    const user = await prisma.user.create({
      data: {
        email,
        name,
        passwordHash: hashPassword(password),
        role,
        facilityId: role === 'ADMIN' ? null : facilityId,
      },
      include: { facility: { select: { name: true } } },
    });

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
      { status: 201, headers: PHI_SECURITY_HEADERS }
    );
    setSessionCookie(res, user, isHttps);
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Registration failed.';
    return NextResponse.json({ error: msg }, { status: 500, headers: PHI_SECURITY_HEADERS });
  }
}
