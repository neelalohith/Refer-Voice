import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isCurrentAttemptAuthorized } from '@/lib/transfer-attempt';

export const dynamic = 'force-dynamic';

const MAX_AUDIO_BYTES = 1_500_000;

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const existing = await prisma.referral.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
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
    const attemptId = req.nextUrl.searchParams.get('attempt');
    const receiverToken = req.nextUrl.searchParams.get('token');
    const row = await prisma.referral.findUnique({
      where: { id },
      include: {
        transferAttempts: true,
      },
    });

    if (!row) {
      return NextResponse.json({ error: `Referral not found: ${id}` }, { status: 404 });
    }
    if (!isCurrentAttemptAuthorized(row.transferAttempts, attemptId, receiverToken)) {
      return NextResponse.json({ error: 'This recording link belongs to an earlier transfer attempt.' }, { status: 409 });
    }
    if (!row.hasAudio || !row.audioData) {
      return NextResponse.json(
        { error: 'No audio recorded for this referral.' },
        { status: 404 }
      );
    }

    const buf = Buffer.from(row.audioData);
    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': row.audioMimeType || 'audio/webm',
        'Content-Length': String(buf.byteLength),
        'Accept-Ranges': 'bytes',
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to load audio.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
