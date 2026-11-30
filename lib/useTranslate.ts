'use client';

import { useEffect, useMemo, useState } from 'react';
import { LanguageCode } from './types';

function readStorageCache(lang: LanguageCode): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(`refervoice_dyn_tr_${lang}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeStorageCache(lang: LanguageCode, map: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(`refervoice_dyn_tr_${lang}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export async function translateTextsClient(
  texts: string[],
  targetLang: LanguageCode
): Promise<string[]> {
  if (texts.length === 0 || targetLang === 'en' || targetLang === 'hinglish') {
    return texts;
  }

  const cached = readStorageCache(targetLang);
  const missingTexts: string[] = [];
  const missingSet = new Set<string>();

  for (const txt of texts) {
    if (txt && !cached[txt] && !missingSet.has(txt)) {
      missingSet.add(txt);
      missingTexts.push(txt);
    }
  }

  if (missingTexts.length > 0) {
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: missingTexts, targetLang, sourceLang: 'en' }),
      });
      if (res.ok) {
        const json = (await res.json()) as { translations?: string[] };
        if (Array.isArray(json.translations)) {
          missingTexts.forEach((src, i) => {
            const tr = json.translations?.[i];
            if (tr && tr.trim()) {
              cached[src] = tr.trim();
            }
          });
          writeStorageCache(targetLang, cached);
        }
      }
    } catch {
      // Offline / unreachable: gracefully fall back to English source strings
    }
  }

  return texts.map((txt) => cached[txt] || txt);
}

/**
 * Dynamically translates a keyed dictionary of English source strings into the active language
 * at runtime via `/api/translate` with sessionStorage caching — zero static translation files.
 */
export function useDynamicTranslations<T extends Record<string, string>>(
  targetLang: LanguageCode,
  sourceStrings: T
): { t: T; translating: boolean } {
  const [translated, setTranslated] = useState<T>(sourceStrings);
  const [translating, setTranslating] = useState(false);

  const signature = useMemo(() => JSON.stringify(sourceStrings), [sourceStrings]);

  useEffect(() => {
    const entries = Object.entries(sourceStrings);
    if (targetLang === 'en' || targetLang === 'hinglish') {
      setTranslated(sourceStrings);
      setTranslating(false);
      return;
    }

    let cancelled = false;
    const cached = readStorageCache(targetLang);
    const initialDraft = { ...sourceStrings } as Record<string, string>;
    let allCached = true;
    for (const [k, v] of entries) {
      if (cached[v]) {
        initialDraft[k] = cached[v];
      } else {
        allCached = false;
      }
    }
    setTranslated(initialDraft as T);
    if (allCached) {
      setTranslating(false);
      return;
    }

    setTranslating(true);
    translateTextsClient(
      entries.map(([, v]) => v),
      targetLang
    )
      .then((results) => {
        if (cancelled) return;
        const nextObj = { ...sourceStrings } as Record<string, string>;
        entries.forEach(([k], idx) => {
          nextObj[k] = results[idx] || sourceStrings[k];
        });
        setTranslated(nextObj as T);
      })
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetLang, signature]);

  return { t: translated, translating };
}
