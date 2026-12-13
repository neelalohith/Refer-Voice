import { NextRequest, NextResponse } from 'next/server';
import { extractAndTriageWithAi, getAiTriageConfig } from '@/lib/ai-triage';
import { extractReferralFields, getMissingCritical, mergeFields } from '@/lib/extract';
import { translateTexts } from '@/lib/translate';
import { LanguageCode, ReferralFields } from '@/lib/types';
import { suggestUrgency } from '@/lib/urgency';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const VALID_LANGUAGES = new Set<LanguageCode>(['hi', 'hinglish', 'en', 'kn', 'ta', 'te']);

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      transcript?: unknown;
      language?: LanguageCode;
      existingFields?: Partial<ReferralFields> | null;
      contextField?: unknown;
    };

    if (typeof body.transcript !== 'string') {
      return NextResponse.json({ error: 'transcript must be a string.' }, { status: 400 });
    }

    const lang: LanguageCode =
      body.language && VALID_LANGUAGES.has(body.language) ? body.language : 'hi';
    const contextField = typeof body.contextField === 'string' ? body.contextField : null;

    // 1. Primary: Intelligent LLM structured extraction + holistic RED/AMBER/GREEN severity triage
    const aiCfg = getAiTriageConfig();
    if (aiCfg.configured && body.transcript.trim()) {
      try {
        const aiResult = await extractAndTriageWithAi({
          transcript: body.transcript,
          language: lang,
          existingFields: body.existingFields || null,
          contextField,
        });

        const mergedFields = mergeFields(body.existingFields || null, aiResult.fields);
        const missingCritical = getMissingCritical(mergedFields, body.transcript);
        const fallbackUrgency = suggestUrgency(mergedFields, body.transcript);
        const urgencySuggestion = aiResult.urgencySuggestion
          ? { ...aiResult.urgencySuggestion, missingCritical }
          : fallbackUrgency;

        return NextResponse.json({
          fields: mergedFields,
          missingCritical,
          urgencySuggestion,
          mode: `${aiResult.provider}:${aiResult.model}`,
          language: lang,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn('AI extraction/triage failed, falling back to local extractor:', msg);
      }
    }

    const nativeResult = await extractReferralFields({
      transcript: body.transcript,
      language: lang,
      existingFields: body.existingFields || null,
      contextField,
    });

    // When input contains regional script/text, dynamically translate to English at runtime
    // to fill any remaining SBAR fields without static phrase files.
    const hasNonAscii = /[^\x00-\x7F]/.test(body.transcript);
    if ((lang !== 'en' || hasNonAscii) && body.transcript.trim()) {
      try {
        const [englishText] = await translateTexts({
          texts: [body.transcript],
          targetLang: 'en',
          sourceLang: lang === 'hinglish' ? 'hi' : lang,
        });
        if (englishText && englishText.trim() && englishText.trim() !== body.transcript.trim()) {
          const translatedResult = await extractReferralFields({
            transcript: englishText,
            language: 'en',
            existingFields: null,
            contextField,
          });
          // Native-script fields take precedence; dynamically translated English fills any missing slots
          const combinedFields = mergeFields(
            mergeFields(body.existingFields || null, translatedResult.fields),
            nativeResult.fields
          );
          return NextResponse.json({
            ...nativeResult,
            fields: combinedFields,
          });
        }
      } catch {
        // Non-fatal: return native extraction cleanly
      }
    }

    return NextResponse.json(nativeResult);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Extraction failed.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
