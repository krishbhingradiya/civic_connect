import { SupportedLang, detectTextScript } from './translator';

const DEVANAGARI_START = 0x0901;
const DEVANAGARI_END = 0x094d;
const GUJARATI_OFFSET = 0x0180; // 0x0A81 - 0x0901

const HI_CONSONANTS: Record<string, string> = {
  ksh: 'क्ष',
  gya: 'ज्ञ',
  chh: 'छ',
  shr: 'श्र',
  kh: 'ख',
  gh: 'घ',
  ch: 'च',
  jh: 'झ',
  th: 'थ',
  dh: 'ध',
  ph: 'फ',
  bh: 'भ',
  sh: 'श',
  ng: 'ंग',
  ny: 'न्य',
  k: 'क',
  c: 'क',
  g: 'ग',
  j: 'ज',
  z: 'ज़',
  t: 'त',
  d: 'द',
  n: 'न',
  p: 'प',
  f: 'फ',
  b: 'ब',
  m: 'म',
  y: 'य',
  r: 'र',
  l: 'ल',
  v: 'व',
  w: 'व',
  s: 'स',
  h: 'ह',
  q: 'क',
  x: 'क्स',
};

const HI_VOWELS_INDEPENDENT: Record<string, string> = {
  aa: 'आ',
  ee: 'ई',
  ii: 'ई',
  oo: 'ऊ',
  uu: 'ऊ',
  ai: 'ऐ',
  au: 'औ',
  ou: 'औ',
  ri: 'ऋ',
  a: 'अ',
  i: 'इ',
  u: 'उ',
  e: 'ए',
  o: 'ओ',
};

const HI_MATRAS: Record<string, string> = {
  aa: 'ा',
  ee: 'ी',
  ii: 'ी',
  oo: 'ू',
  uu: 'ू',
  ai: 'ै',
  au: 'ौ',
  ou: 'ौ',
  ri: 'ृ',
  a: '',
  i: 'ि',
  u: 'ु',
  e: 'े',
  o: 'ो',
};

// High-frequency Indian civic names & surname suffixes for extra crisp Devanagari script output
const COMMON_WORD_OVERRIDES_HI: Record<string, string> = {
  krish: 'कृष',
  bhingradiya: 'भिंगराडिया',
  bhingradia: 'भिंगराडिया',
  rahul: 'राहुल',
  mehta: 'मेहता',
  romit: 'रोमित',
  kakadiya: 'काकडिया',
  rajesh: 'राजेश',
  patel: 'पटेल',
  sharma: 'शर्मा',
  verma: 'वर्मा',
  shah: 'शाह',
  desai: 'देसाई',
  joshi: 'जोशी',
  modI: 'मोदी',
  modi: 'मोदी',
  gandhi: 'गांधी',
  singh: 'सिंह',
  kumar: 'कुमार',
  priya: 'प्रिया',
  aarav: 'आरव',
  ananya: 'अनन्या',
  vijay: 'विजय',
  amit: 'अमित',
  suresh: 'सुरेश',
  ramesh: 'रमेश',
  mahesh: 'महेश',
  nilesh: 'निलेश',
  jay: 'जय',
  dev: 'देव',
  harsh: 'हर्ष',
  yash: 'यश',
  aryan: 'आर्यन',
  kiran: 'किरण',
  neha: 'नेहा',
  pooja: 'पूजा',
  citizen: 'नागरिक',
};

const COMMON_WORD_OVERRIDES_GU: Record<string, string> = {
  krish: 'કૃષ',
  bhingradiya: 'ભિંગરાડિયા',
  bhingradia: 'ભિંગરાડિયા',
  singh: 'સિંહ',
  gandhi: 'ગાંધી',
};

const CONSONANT_KEYS = Object.keys(HI_CONSONANTS).sort((a, b) => b.length - a.length);
const VOWEL_KEYS = Object.keys(HI_VOWELS_INDEPENDENT).sort((a, b) => b.length - a.length);

function matchPrefix(str: string, pos: number, keys: string[]): string | null {
  for (const key of keys) {
    if (str.startsWith(key, pos)) {
      return key;
    }
  }
  return null;
}

/**
 * Converts a single Latin/English name token to Devanagari (Hindi).
 */
function transliterateWordToDevanagari(rawWord: string): string {
  const lower = rawWord.toLowerCase().replace(/[^a-z]/g, '');
  if (!lower) return rawWord;
  if (COMMON_WORD_OVERRIDES_HI[lower]) {
    return COMMON_WORD_OVERRIDES_HI[lower];
  }

  let out = '';
  let i = 0;

  while (i < lower.length) {
    // Handle special "ksh", "kri"
    if (lower.startsWith('kri', i)) {
      out += 'कृ';
      i += 3;
      continue;
    }

    const cons = matchPrefix(lower, i, CONSONANT_KEYS);
    if (cons) {
      const devCons = HI_CONSONANTS[cons];
      const nextPos = i + cons.length;

      // Nasal 'n' or 'm' before another consonant -> anusvara
      if ((cons === 'n' || cons === 'm') && nextPos < lower.length) {
        const nextCons = matchPrefix(lower, nextPos, CONSONANT_KEYS);
        if (nextCons && nextCons !== 'y') {
          out += 'ं';
          i = nextPos;
          continue;
        }
      }

      const vowel = matchPrefix(lower, nextPos, VOWEL_KEYS);
      if (vowel) {
        // Double vowel or explicit end 'a' at word end gets 'ा' for Indian names like Sharma/Mehta/Bhingradiya
        const atWordEnd = nextPos + vowel.length === lower.length;
        if (vowel === 'a' && atWordEnd && lower.length > 2) {
          out += devCons + 'ा';
        } else {
          out += devCons + HI_MATRAS[vowel];
        }
        i = nextPos + vowel.length;
      } else {
        // Consonant followed by another consonant (cluster) or end of word
        const atWordEnd = nextPos >= lower.length;
        if (atWordEnd) {
          out += devCons;
        } else {
          out += devCons + '्';
        }
        i = nextPos;
      }
      continue;
    }

    const indepVowel = matchPrefix(lower, i, VOWEL_KEYS);
    if (indepVowel) {
      out += HI_VOWELS_INDEPENDENT[indepVowel];
      i += indepVowel.length;
      continue;
    }

    i += 1;
  }

  return out || rawWord;
}

/**
 * Maps standard Devanagari Unicode characters directly to their Gujarati script counterparts.
 */
export function devanagariToGujarati(text: string): string {
  let result = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= DEVANAGARI_START && code <= DEVANAGARI_END) {
      // Map 'ऑ'/'ऑ' edge letters safely, otherwise parallel +0x0180 Unicode offset
      result += String.fromCharCode(code + GUJARATI_OFFSET);
    } else if (code === 0x0964) {
      result += '.';
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * Maps standard Gujarati Unicode characters to Devanagari script counterparts.
 */
export function gujaratiToDevanagari(text: string): string {
  let result = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= DEVANAGARI_START + GUJARATI_OFFSET && code <= DEVANAGARI_END + GUJARATI_OFFSET) {
      result += String.fromCharCode(code - GUJARATI_OFFSET);
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * Formats a citizen's set name into the active portal language script while keeping
 * their canonical saved name untouched in storage/inputs.
 */
export function getLocalizedPersonName(name: string | undefined | null, language: string): string {
  const clean = (name || '').trim();
  if (!clean) return '';

  const targetLang: SupportedLang = language.startsWith('gu')
    ? 'gu'
    : language.startsWith('hi')
    ? 'hi'
    : 'en';

  const sourceScript = detectTextScript(clean);
  if (sourceScript === targetLang || targetLang === 'en') {
    return clean;
  }

  if (sourceScript === 'hi' && targetLang === 'gu') {
    return devanagariToGujarati(clean);
  }

  if (sourceScript === 'gu' && targetLang === 'hi') {
    return gujaratiToDevanagari(clean);
  }

  // English / Latin script -> Hindi or Gujarati script token-by-token
  return clean
    .split(/\s+/)
    .map((word) => {
      const lower = word.toLowerCase().replace(/[^a-z]/g, '');
      if (targetLang === 'gu' && COMMON_WORD_OVERRIDES_GU[lower]) {
        return COMMON_WORD_OVERRIDES_GU[lower];
      }
      const hiWord = transliterateWordToDevanagari(word);
      return targetLang === 'gu' ? devanagariToGujarati(hiWord) : hiWord;
    })
    .join(' ');
}
