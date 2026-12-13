import { NextRequest, NextResponse } from 'next/server';
import { getSttConfig, transcribeAudioWithExternalStt } from '@/lib/stt';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_AUDIO_BYTES = 12 * 1024 * 1024; // 12 MB safety cap

export async function GET() {
  const cfg = getSttConfig();
  return NextResponse.json({
    configured: cfg.configured,
    provider: cfg.provider,
    model: cfg.configured ? cfg.model : null,
  });
}

export async function POST(req: NextRequest) {
  const cfg = getSttConfig();
  if (!cfg.configured) {
    return NextResponse.json(
      {
        configured: false,
        error:
          'GROQ_API_KEY (or STT_API_URL) is not set. Using browser Web Speech API fallback.',
      },
      { status: 503 }
    );
  }

  try {
    const formData = await req.formData();
    const audioField = formData.get('audio');
    const languageField = formData.get('language');
    const modeField = formData.get('mode');

    if (!(audioField instanceof Blob) || audioField.size === 0) {
      return NextResponse.json(
        { error: 'Missing or empty audio recording.' },
        { status: 400 }
      );
    }

    if (audioField.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: 'Audio recording exceeds 12 MB limit.' },
        { status: 413 }
      );
    }

    const arrayBuf = await audioField.arrayBuffer();
    const result = await transcribeAudioWithExternalStt({
      audioBuffer: Buffer.from(arrayBuf),
      mimeType: audioField.type || 'audio/webm',
      language: typeof languageField === 'string' ? languageField : null,
      mode: modeField === 'outcome' ? 'outcome' : 'referral',
    });

    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'External speech transcription failed.';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
