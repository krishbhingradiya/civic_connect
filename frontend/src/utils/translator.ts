import { apiClient } from '../api/client';

export type SupportedLang = 'en' | 'hi' | 'gu';

const translationCache = new Map<string, string>();

export function detectTextScript(text: string): SupportedLang {
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  return 'en';
}

function isTranslationAcceptable(source: string, translated: string, targetLang: SupportedLang): boolean {
  const cleanTranslated = translated?.trim();
  if (!cleanTranslated) return false;
  const sourceLang = detectTextScript(source);
  if (sourceLang === targetLang) return true;
  if (cleanTranslated === source.trim()) return false;
  if (targetLang === 'gu' && !/[\u0A80-\u0AFF]/.test(cleanTranslated)) return false;
  if (targetLang === 'hi' && !/[\u0900-\u097F]/.test(cleanTranslated)) return false;
  return true;
}

async function translateDirectInBrowser(text: string, targetLang: SupportedLang): Promise<string | null> {
  const sourceLang = detectTextScript(text);
  if (sourceLang === targetLang) return text;

  // 1. Primary browser fallback: Google Translate public endpoint (CORS-friendly)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sourceLang}&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.[0])) {
        const joined = data[0]
          .map((seg: any) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
          .join('')
          .trim();
        if (isTranslationAcceptable(text, joined, targetLang)) {
          return joined;
        }
      }
    }
  } catch {
    // Continue to secondary fallback
  }

  // 2. Secondary browser fallback: MyMemory API
  try {
    const safeText = text.length > 420 ? text.slice(0, 420) : text;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(safeText)}&langpair=${sourceLang}|${targetLang}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const translated = data?.responseData?.translatedText;
      if (
        typeof translated === 'string' &&
        !translated.includes('INVALID SOURCE LANGUAGE') &&
        !translated.includes('MYMEMORY WARNING') &&
        isTranslationAcceptable(safeText, translated, targetLang)
      ) {
        return translated.trim();
      }
    }
  } catch {
    // Exhausted browser fallbacks
  }

  return null;
}

/**
 * Translates civic complaint text across English, Hindi, and Gujarati.
 * Uses the CivicConnect backend first and falls back to browser translation endpoints
 * if the backend is waking up, unreachable, or returns untranslated text.
 */
export async function translateCivicText(text: string, targetLang: SupportedLang): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return text;

  const sourceLang = detectTextScript(trimmed);
  if (sourceLang === targetLang) {
    return trimmed;
  }

  const cacheKey = `${sourceLang}:${targetLang}:${trimmed}`;
  const cached = translationCache.get(cacheKey);
  if (cached) return cached;

  // 1. Try backend /api/ai/translate-text
  try {
    const res = await apiClient.post(
      '/ai/translate-text',
      { text: trimmed, targetLanguage: targetLang },
      { timeout: 8000 }
    );
    const translated = res.data?.success ? res.data?.data?.translatedText : null;
    if (typeof translated === 'string' && isTranslationAcceptable(trimmed, translated, targetLang)) {
      const clean = translated.trim();
      translationCache.set(cacheKey, clean);
      return clean;
    }
  } catch {
    // Fall through to direct browser fallback
  }

  // 2. Browser fallback if backend is unreachable/cold-starting or failed to convert script
  const browserTranslated = await translateDirectInBrowser(trimmed, targetLang);
  if (browserTranslated) {
    translationCache.set(cacheKey, browserTranslated);
    return browserTranslated;
  }

  throw new Error('Unable to translate text right now. Please check your internet connection and try again.');
}
