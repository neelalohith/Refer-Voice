import { NextRequest, NextResponse } from 'next/server';
import { translateTexts } from '@/lib/translate';
import { LanguageCode } from '@/lib/types';

export const dynamic = 'force-dynamic';

const VALID_LANGUAGES = new Set<LanguageCode>(['hi', 'hinglish', 'en', 'kn', 'ta', 'te']);

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      texts?: unknown;
      targetLang?: unknown;
      sourceLang?: unknown;
    };

    if (!Array.isArray(body.texts)) {
      return NextResponse.json({ error: 'texts must be an array of strings.' }, { status: 400 });
    }

    const cleanTexts = body.texts.slice(0, 60).map((item) => String(item ?? ''));
    const rawLang = String(body.targetLang || 'en') as LanguageCode;
    const targetLang: LanguageCode = VALID_LANGUAGES.has(rawLang) ? rawLang : 'en';
    const sourceLang = typeof body.sourceLang === 'string' && body.sourceLang.trim()
      ? body.sourceLang.trim()
      : 'en';

    const translations = await translateTexts({
      texts: cleanTexts,
      targetLang,
      sourceLang,
    });

    return NextResponse.json({ translations, targetLang });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Dynamic translation failed.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
