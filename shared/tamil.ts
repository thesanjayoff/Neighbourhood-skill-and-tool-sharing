/**
 * Tamil Unicode normalization + Tanglish/Romanized transliteration helpers
 * so neighbours can search "thulai", "drill", "eani", "cooker", or "ஏணி" interchangeably.
 */

const TAMIL_CONSONANTS: Record<string, string> = {
  'க': 'k', 'ங': 'ng', 'ச': 'ch', 'ஞ': 'nj', 'ட': 't', 'ண': 'n',
  'த': 'th', 'ந': 'n', 'ப': 'p', 'ம': 'm', 'ய': 'y', 'ர': 'r',
  'ல': 'l', 'வ': 'v', 'ழ': 'zh', 'ள': 'l', 'ற': 'r', 'ன': 'n',
  'ஜ': 'j', 'ஷ': 'sh', 'ஸ': 's', 'ஹ': 'h', 'க்ஷ': 'ksh',
};

const TAMIL_VOWELS: Record<string, string> = {
  'அ': 'a', 'ஆ': 'aa', 'இ': 'i', 'ஈ': 'ee', 'உ': 'u', 'ஊ': 'oo',
  'எ': 'e', 'ஏ': 'ae', 'ஐ': 'ai', 'ஒ': 'o', 'ஓ': 'oo', 'ஔ': 'au',
};

const TAMIL_VOWEL_SIGNS: Record<string, string> = {
  'ா': 'aa', 'ி': 'i', 'ீ': 'ee', 'ு': 'u', 'ூ': 'oo',
  'ெ': 'e', 'ே': 'ae', 'ை': 'ai', 'ொ': 'o', 'ோ': 'oo', 'ௌ': 'au',
  '்': '', // pulli removes inherent 'a'
};

/** Common bilingual neighbourhood synonyms (Tamil <-> Tanglish <-> English). */
export const BILINGUAL_SYNONYMS: Record<string, string[]> = {
  drill: ['துளையிடும்', 'துளையிடு', 'டிரில்', 'thulaiyidum', 'thulai', 'dril', 'impact'],
  ladder: ['ஏணி', 'eani', 'eni', 'step ladder', 'step'],
  cooker: ['குக்கர்', 'பிரஷர் குக்கர்', 'pressure cooker', 'kukkar'],
  mixer: ['மிக்சி', 'mixie', 'miksy', 'grinder', 'கிரைண்டர்'],
  sewing: ['தையல்', 'தையல் இயந்திரம்', 'thaiyal', 'tailoring', 'machine'],
  cycle: ['சைக்கிள்', 'bicycle', 'mitivandi', 'மிதிவண்டி'],
  wheelchair: ['சக்கர நாற்காலி', 'naarkali', 'sakkaram', 'medical'],
  bp: ['ரத்த அழுத்தம்', 'blood pressure', 'rattha azhutham', 'monitor'],
  chair: ['நாற்காலி', 'folding chair', 'naarkali', 'seating'],
  table: ['மேஜை', 'mejai', 'folding table'],
  hammer: ['சுத்தி', 'suththi', 'suthi'],
  wrench: ['ரெஞ்ச்', 'ஸ்பேனர்', 'spanner', 'rench'],
  screwdriver: ['திருகு', 'ஸ்க்ரூடிரைவர்', 'thirugu'],
  vacuum: ['தூசி', 'vacuum cleaner', 'vaakyum'],
  iron: ['இஸ்திரி', 'isthiri', 'iron box', 'steam'],
  garden: ['தோட்டம்', 'thottam', 'pruner', 'hedge', 'hose', 'குழாய்'],
  book: ['புத்தகம்', 'puthagam', 'puthakam', 'novel', 'tamil'],
  tent: ['கூடாரம்', 'camping', 'koodaram'],
  fan: ['மின்விசிறி', 'minvisiri', 'visiri'],
  lights: ['விளக்கு', 'சீரியல் லைட்', 'vilakku', 'festival', 'decor', 'deepam'],
  repair: ['பழுது', 'pazhuthu', 'fix', 'mending'],
  tutor: ['பாடம்', 'paadam', 'tuition', 'teach', 'கல்வி'],
  cooking: ['சமையல்', 'samayal', 'cook'],
  computer: ['கணினி', 'kanini', 'laptop', 'phone'],
  form: ['படிவம்', 'padivam', 'form filling', 'government', 'online'],
  pet: ['செல்லப்பிராணி', 'sellappirani', 'dog', 'cat'],
  baby: ['குழந்தை', 'kuzhandhai', 'stroller', 'crib', 'toy'],
  umbrella: ['குடை', 'kudai', 'rain', 'monsoon', 'மழை'],
  torch: ['டார்ச்', 'flashlight', 'vilakku', 'lamp'],
};

/** Normalize Tamil Unicode (NFC) and collapse whitespace/punctuation. */
export function normalizeText(input: string): string {
  return (input || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Transliterate Tamil Unicode text to simplified phonetic Latin (Tanglish). */
export function transliterateTamil(input: string): string {
  const s = (input || '').normalize('NFC');
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];
    // Handle க்ஷ conjunct
    if (ch === 'க' && next === '்' && s[i + 2] === 'ஷ') {
      const after = s[i + 3];
      if (after && after in TAMIL_VOWEL_SIGNS) {
        out += 'ksh' + TAMIL_VOWEL_SIGNS[after];
        i += 3;
      } else {
        out += 'ksha';
        i += 2;
      }
      continue;
    }
    if (ch in TAMIL_VOWELS) {
      out += TAMIL_VOWELS[ch];
      continue;
    }
    if (ch in TAMIL_CONSONANTS) {
      const base = TAMIL_CONSONANTS[ch];
      if (next && next in TAMIL_VOWEL_SIGNS) {
        out += base + TAMIL_VOWEL_SIGNS[next];
        i += 1;
      } else {
        out += base + 'a';
      }
      continue;
    }
    if (ch in TAMIL_VOWEL_SIGNS) {
      out += TAMIL_VOWEL_SIGNS[ch];
      continue;
    }
    out += ch;
  }
  return normalizeText(out);
}

/** Phonetic squash for fuzzy Tanglish matching (aa->a, ee->i, oo->u, th->t, zh->l, etc.). */
export function phoneticFold(input: string): string {
  return transliterateTamil(input)
    .replace(/aa/g, 'a')
    .replace(/ee|ea/g, 'i')
    .replace(/oo|ou/g, 'u')
    .replace(/ae/g, 'e')
    .replace(/th/g, 't')
    .replace(/zh|ll|l/g, 'l')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/rr/g, 'r')
    .replace(/nn|n/g, 'n')
    .replace(/ph/g, 'p')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/([a-z])\1+/g, '$1');
}

/** Build a searchable index string combining raw text, transliteration, folded form, and synonyms. */
export function buildSearchTokens(fields: Array<string | null | undefined>): string[] {
  const joined = fields.filter(Boolean).join(' ');
  const norm = normalizeText(joined);
  const translit = transliterateTamil(joined);
  const folded = phoneticFold(joined);
  const tokenSet = new Set<string>([norm, translit, folded]);
  for (const w of norm.split(' ')) {
    if (w) tokenSet.add(w);
  }
  for (const w of translit.split(' ')) {
    if (w) tokenSet.add(w);
  }
  for (const w of folded.split(' ')) {
    if (w) tokenSet.add(w);
  }
  const normWords = new Set(norm.split(' ').filter(Boolean));
  const foldedWords = new Set(folded.split(' ').filter(Boolean));
  for (const [key, list] of Object.entries(BILINGUAL_SYNONYMS)) {
    const allTerms = [key, ...list];
    const hit = allTerms.some((t) => {
      const tn = normalizeText(t);
      const tf = phoneticFold(t);
      return (
        (tn && (normWords.has(tn) || (tn.length >= 5 && norm.includes(tn)))) ||
        (tf && (foldedWords.has(tf) || (tf.length >= 6 && folded.includes(tf))))
      );
    });
    if (hit) {
      for (const term of allTerms) {
        tokenSet.add(normalizeText(term));
        tokenSet.add(phoneticFold(term));
      }
    }
  }
  return Array.from(tokenSet).filter(Boolean);
}

/**
 * Score how well a query matches target bilingual fields.
 * Returns 0 if no match, higher score for stronger/exact match.
 */
export function matchBilingualQuery(query: string, fields: Array<string | null | undefined>): number {
  const qNorm = normalizeText(query);
  if (!qNorm) return 1;
  const qTranslit = transliterateTamil(query);
  const qFolded = phoneticFold(query);
  const haystack = fields.filter(Boolean).join(' ');
  const hNorm = normalizeText(haystack);
  const hNormWords = new Set(hNorm.split(' ').filter(Boolean));
  const hTokens = buildSearchTokens(fields);
  const hJoined = hTokens.join(' ');
  const hWordSet = new Set(hTokens.flatMap((t) => t.split(' ')).filter(Boolean));

  if (hNormWords.has(qNorm) || (qNorm.includes(' ') && hNorm.includes(qNorm))) return 100;
  if (qNorm.length >= 5 && hNorm.includes(qNorm)) return 95;
  if (qTranslit && (hWordSet.has(qTranslit) || (qTranslit.length >= 5 && hJoined.includes(qTranslit)))) return 90;
  if (qFolded && (hWordSet.has(qFolded) || (qFolded.length >= 5 && hJoined.includes(qFolded)))) return 80;

  const words = qNorm.split(' ').filter((w) => w.length >= 2);
  if (!words.length) return 0;

  let hits = 0;
  for (const w of words) {
    const wf = phoneticFold(w);
    const wt = transliterateTamil(w);
    if (
      hNormWords.has(w) ||
      (w.length >= 5 && hNorm.includes(w)) ||
      (wt && (hWordSet.has(wt) || (wt.length >= 5 && hJoined.includes(wt)))) ||
      (wf && (hWordSet.has(wf) || (wf.length >= 5 && hJoined.includes(wf))))
    ) {
      hits += 1;
    } else {
      // Check synonym table for query word
      for (const [key, list] of Object.entries(BILINGUAL_SYNONYMS)) {
        const group = [key, ...list];
        if (group.some((g) => phoneticFold(g) === wf || normalizeText(g) === w)) {
          if (group.some((g) => hNorm.includes(normalizeText(g)) || hJoined.includes(phoneticFold(g)))) {
            hits += 0.85;
            break;
          }
        }
      }
    }
  }

  return hits > 0 ? Math.round((hits / words.length) * 65) : 0;
}

/** Check whether an item name/description matches high-risk tool/appliance keywords. */
export function detectRiskTier(text: string, highRiskKeywords: readonly string[]): 'standard' | 'caution' | 'high' {
  const lower = normalizeText(text);
  const translit = transliterateTamil(text);
  for (const kw of highRiskKeywords) {
    const k = normalizeText(kw);
    if (lower.includes(k) || translit.includes(k)) {
      if (['drill', 'saw', 'grinder', 'ladder', 'pressure cooker', 'cooker', 'gas', 'welding', 'chainsaw', 'generator', 'எரிவாயு', 'ஏணி', 'குக்கர்'].includes(kw)) {
        return 'high';
      }
      return 'caution';
    }
  }
  return 'standard';
}
