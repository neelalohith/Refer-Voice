import { NextRequest, NextResponse } from 'next/server';
import { canUserAccessReferral, getServerSession } from '@/lib/auth';
import {
  extractTokenFromRequest,
  PHI_SECURITY_HEADERS,
  verifyReferralAccessToken,
} from '@/lib/privacy';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const MAX_AUDIO_BYTES = 1_500_000;

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getServerSession();
    if (!user) {
      return NextResponse.json(
        { error: 'Authentication required to upload referral audio.' },
        { status: 401, headers: PHI_SECURITY_HEADERS }
      );
    }
    const { id } = await context.params;
    const existing = await prisma.referral.findUnique({
      where: { id },
      select: { id: true, createdByUserId: true, referrerFacilityId: true, chosenFacilityId: true },
    });
    if (!existing) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
    }
    if (!canUserAccessReferral(user, existing) || user.role === 'RECEIVER') {
      return NextResponse.json(
        { error: 'Forbidden: cannot upload audio to this referral.' },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }

    const contentType = req.headers.get('content-type') || '';
    let bytes: Uint8Array | null = null;
    let mimeType = 'audio/webm';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('audio');
      if (file && file instanceof File) {
        const ab = await file.arrayBuffer();
        bytes = new Uint8Array(ab);
        mimeType = file.type || 'audio/webm';
      }
    } else if (contentType.includes('application/json')) {
      const body = (await req.json()) as { audioBase64?: unknown; mimeType?: unknown };
      if (typeof body.audioBase64 === 'string') {
        const clean = body.audioBase64.replace(/^data:[^;]+;base64,/, '');
        bytes = new Uint8Array(Buffer.from(clean, 'base64'));
        mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm';
      }
    } else {
      const ab = await req.arrayBuffer();
      bytes = new Uint8Array(ab);
      mimeType = contentType.split(';')[0].trim() || 'audio/webm';
    }

    if (!bytes || bytes.byteLength === 0) {
      return NextResponse.json({ error: 'No audio bytes received.' }, { status: 400 });
    }
    if (bytes.byteLength > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: 'Audio clip exceeds 1.5 MB limit.' }, { status: 413 });
    }

    await prisma.referral.update({
      where: { id },
      data: {
        hasAudio: true,
        audioMimeType: mimeType,
        audioData: Buffer.from(bytes),
      },
    });

    return NextResponse.json({
      ok: true,
      hasAudio: true,
      sizeBytes: bytes.byteLength,
      mimeType,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to upload audio.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const row = await prisma.referral.findUnique({
      where: { id },
      select: {
        id: true,
        createdByUserId: true,
        referrerFacilityId: true,
        chosenFacilityId: true,
        hasAudio: true,
        audioMimeType: true,
        audioData: true,
        accessTokenNonce: true,
        accessTokenExpiresAt: true,
        accessRevokedAt: true,
      },
    });

    if (!row) {
      return NextResponse.json(
        { error: `Referral not found: ${id}` },
        { status: 404, headers: PHI_SECURITY_HEADERS }
      );
    }

    const user = await getServerSession();
    const check = verifyReferralAccessToken({
      referralId: row.id,
      nonce: row.accessTokenNonce,
      token: extractTokenFromRequest(req),
      expiresAt: row.accessTokenExpiresAt,
      revokedAt: row.accessRevokedAt,
    });
    const authorized = check.valid || (user?.role !== 'ADMIN' && canUserAccessReferral(user, row));
    if (!authorized) {
      return NextResponse.json(
        { error: `Unauthorized audio access (${check.reason || 'invalid'}).` },
        { status: 403, headers: PHI_SECURITY_HEADERS }
      );
    }

    if (!row.hasAudio || !row.audioData) {
      return NextResponse.json(
        { error: 'No audio recorded for this referral.' },
        { status: 404, headers: PHI_SECURITY_HEADERS }
      );
    }

    const buf = Buffer.from(row.audioData);
    return new NextResponse(buf, {
      status: 200,
      headers: {
        ...PHI_SECURITY_HEADERS,
        'Content-Type': row.audioMimeType || 'audio/webm',
        'Content-Length': String(buf.byteLength),
        'Accept-Ranges': 'bytes',
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to load audio.';
    return NextResponse.json({ error: msg }, { status: 500, headers: PHI_SECURITY_HEADERS });
  }
}
