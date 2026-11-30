import https from 'node:https';
import { LanguageCode } from './types';

const TRANSLATION_CACHE = new Map<string, string>();
const MAX_CACHE_ENTRIES = 2000;

const LANG_TO_GOOGLE_CODE: Record<LanguageCode, string> = {
  hi: 'hi',
  hinglish: 'en',
  en: 'en',
  kn: 'kn',
  ta: 'ta',
  te: 'te',
};

function cacheSet(key: string, value: string): void {
  if (TRANSLATION_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldest = TRANSLATION_CACHE.keys().next().value;
    if (oldest) TRANSLATION_CACHE.delete(oldest);
  }
  TRANSLATION_CACHE.set(key, value);
}

function httpsGetJson(url: string, timeoutMs = 8000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = https.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          'User-Agent': 'ReferVoice-Clinical-Translator/1.0',
          Accept: 'application/json',
        },
        family: 4,
      },
      (res) => {
        const status = res.statusCode || 0;
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (status < 200 || status >= 300) {
            reject(new Error(`HTTP ${status}`));
            return;
          }
          try {
            resolve(JSON.parse(text));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Translation timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function translateSingleFree(
  text: string,
  targetGoogleCode: string,
  sourceGoogleCode = 'en'
): Promise<string> {
  if (!text.trim()) return text;

  // 1. Primary: Free zero-key Google Translate GTX endpoint
  try {
    const url =
      `https://translate.googleapis.com/translate_a/single?client=gtx` +
      `&sl=${encodeURIComponent(sourceGoogleCode)}` +
      `&tl=${encodeURIComponent(targetGoogleCode)}` +
      `&dt=t&q=${encodeURIComponent(text)}`;
    const data = (await httpsGetJson(url, 8000)) as unknown[];
    if (Array.isArray(data) && Array.isArray(data[0])) {
      const joined = (data[0] as unknown[][])
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('')
        .trim();
      if (joined) return joined;
    }
  } catch {
    // Fall through to MyMemory
  }

  // 2. Fallback: Free MyMemory open translation API
  if (sourceGoogleCode !== 'auto') {
    try {
      const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
        text
      )}&langpair=${encodeURIComponent(`${sourceGoogleCode}|${targetGoogleCode}`)}`;
      const mmData = (await httpsGetJson(mmUrl, 8000)) as {
        responseData?: { translatedText?: string };
      };
      const translated = mmData?.responseData?.translatedText?.trim();
      if (translated) return translated;
    } catch {
      // Fall back to original source text
    }
  }

  return text;
}

/**
 * Dynamically translates an array of strings at runtime with server-side caching.
 * Zero static translation dictionaries are stored in the repository.
 */
export async function translateTexts({
  texts,
  targetLang,
  sourceLang = 'en',
}: {
  texts: string[];
  targetLang: LanguageCode;
  sourceLang?: string;
}): Promise<string[]> {
  if (texts.length === 0) return [];

  const tl = LANG_TO_GOOGLE_CODE[targetLang] || 'en';
  if (tl === sourceLang || (sourceLang === 'en' && (targetLang === 'en' || targetLang === 'hinglish'))) {
    return texts;
  }

  const results = new Array<string>(texts.length);
  const uncachedIndices: number[] = [];
  const uncachedTexts: string[] = [];

  for (let i = 0; i < texts.length; i += 1) {
    const raw = texts[i];
    if (!raw || !raw.trim()) {
      results[i] = raw;
      continue;
    }
    const cacheKey = `${sourceLang}:${tl}:${raw}`;
    const hit = TRANSLATION_CACHE.get(cacheKey);
    if (hit !== undefined) {
      results[i] = hit;
    } else {
      uncachedIndices.push(i);
      uncachedTexts.push(raw);
    }
  }

  if (uncachedTexts.length === 0) {
    return results;
  }

  const translatedList = await Promise.all(
    uncachedTexts.map((txt) => translateSingleFree(txt, tl, sourceLang))
  );

  for (let j = 0; j < uncachedIndices.length; j += 1) {
    const idx = uncachedIndices[j];
    const translated = translatedList[j] || texts[idx];
    results[idx] = translated;
    if (translated !== texts[idx]) {
      cacheSet(`${sourceLang}:${tl}:${texts[idx]}`, translated);
    }
  }

  return results;
}
