/**
 * Detect script based on Unicode block ranges
 */
export function detectLanguage(text: string): 'gu' | 'hi' | 'en' {
  if (/[\u0A80-\u0AFF]/.test(text)) {
    return 'gu'; // Gujarati script
  }
  if (/[\u0900-\u097F]/.test(text)) {
    return 'hi'; // Devanagari script (Hindi)
  }
  return 'en'; // Default to English / Latin
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

// In-memory cache for fast translation returns (<1ms)
const translationCache = new Map<string, string>();
const MAX_CACHE_SIZE = 500;

function cacheTranslation(key: string, value: string) {
  if (translationCache.size >= MAX_CACHE_SIZE) {
    const firstKey = translationCache.keys().next().value;
    if (firstKey) translationCache.delete(firstKey);
  }
  translationCache.set(key, value);
}

async function translateViaGooglePublic(
  text: string,
  sourceLang: 'en' | 'hi' | 'gu',
  targetLang: 'en' | 'hi' | 'gu'
): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sourceLang}&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) CivicConnect/1.0',
      },
    });
    clearTimeout(timeout);

    if (!res.ok) return null;
    const data: any = await res.json();
    if (Array.isArray(data?.[0])) {
      const joined = data[0]
        .map((seg: any) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('')
        .trim();
      if (joined) return decodeHtmlEntities(joined);
    }
  } catch {
    // Fall through to secondary provider
  }
  return null;
}

async function translateViaMyMemory(
  text: string,
  sourceLang: 'en' | 'hi' | 'gu',
  targetLang: 'en' | 'hi' | 'gu'
): Promise<string | null> {
  try {
    // MyMemory caps queries around 500 bytes; keep chunk safe for UTF-8
    const safeText = text.length > 420 ? text.slice(0, 420) : text;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(safeText)}&langpair=${sourceLang}|${targetLang}`;

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) CivicConnect/1.0',
      },
    });
    clearTimeout(timeout);

    if (!res.ok) return null;
    const data: any = await res.json();
    const translated = data?.responseData?.translatedText;
    if (
      translated &&
      typeof translated === 'string' &&
      !translated.includes('INVALID SOURCE LANGUAGE') &&
      !translated.includes('MYMEMORY WARNING') &&
      !translated.includes('QUERY LENGTH LIMIT')
    ) {
      return decodeHtmlEntities(translated).trim();
    }
  } catch {
    // Network / abort error
  }
  return null;
}

/**
 * Multi-provider fallback translation (Google public translate + MyMemory) with script detection & caching.
 */
export async function fallbackTranslate(
  text: string,
  targetLang: 'en' | 'hi' | 'gu'
): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return text;

  const sourceLang = detectLanguage(trimmed);
  if (sourceLang === targetLang) {
    return trimmed;
  }

  const cacheKey = `${sourceLang}:${targetLang}:${trimmed.toLowerCase()}`;
  const cached = translationCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const googleResult = await translateViaGooglePublic(trimmed, sourceLang, targetLang);
  if (googleResult && googleResult !== trimmed) {
    cacheTranslation(cacheKey, googleResult);
    return googleResult;
  }

  const myMemoryResult = await translateViaMyMemory(trimmed, sourceLang, targetLang);
  if (myMemoryResult && myMemoryResult !== trimmed) {
    cacheTranslation(cacheKey, myMemoryResult);
    return myMemoryResult;
  }

  return trimmed;
}
