import { describe, expect, it } from 'vitest';
import {
  buildSearchTokens,
  detectRiskTier,
  matchBilingualQuery,
  normalizeText,
  phoneticFold,
  transliterateTamil,
} from './tamil.js';
import { HIGH_RISK_KEYWORDS } from './config.js';

describe('Tamil search & transliteration', () => {
  it('normalizes Tamil Unicode NFC cleanly', () => {
    const nfc = 'பகிர்வு நண்பர்'.normalize('NFC');
    expect(normalizeText('  பகிர்வு   நண்பர்! ')).toBe(nfc);
  });

  it('transliterates Tamil words to phonetic Tanglish', () => {
    expect(transliterateTamil('ஏணி')).toContain('aen');
    expect(transliterateTamil('குக்கர்')).toContain('kuk');
    expect(phoneticFold('துளையிடும்')).toContain('tul');
  });

  it('matches English, Tamil, and Tanglish queries interchangeably', () => {
    const drillFields = ['Bosch Impact Drill', 'பாஷ் துளையிடும் இயந்திரம்'];
    expect(matchBilingualQuery('drill', drillFields)).toBeGreaterThan(50);
    expect(matchBilingualQuery('துளையிடும்', drillFields)).toBeGreaterThan(50);
    expect(matchBilingualQuery('thulai', drillFields)).toBeGreaterThan(30);
    expect(matchBilingualQuery('banana', drillFields)).toBe(0);
  });

  it('matches ladder across Tamil and Tanglish synonyms', () => {
    const ladderFields = ['12-ft Aluminium Ladder', '12 அடி அலுமினிய ஏணி'];
    expect(matchBilingualQuery('eani', ladderFields)).toBeGreaterThan(30);
    expect(matchBilingualQuery('eni', ladderFields)).toBeGreaterThan(30);
    expect(matchBilingualQuery('ஏணி', ladderFields)).toBeGreaterThan(80);
    expect(matchBilingualQuery('eani', ['Vacuum Cleaner Wet & Dry', 'தூசி உறிஞ்சி'])).toBe(0);
  });

  it('builds search tokens including bilingual synonyms', () => {
    const tokens = buildSearchTokens(['Pressure Cooker', 'பிரஷர் குக்கர்']);
    expect(tokens.some((t) => t.includes('kuk'))).toBe(true);
  });

  it('detects high-risk and caution tool tiers automatically', () => {
    expect(detectRiskTier('Bosch Impact Drill 550W', HIGH_RISK_KEYWORDS)).toBe('high');
    expect(detectRiskTier('12 அடி ஏணி', HIGH_RISK_KEYWORDS)).toBe('high');
    expect(detectRiskTier('Prestige 5L Pressure Cooker', HIGH_RISK_KEYWORDS)).toBe('high');
    expect(detectRiskTier('Folding Wooden Chair', HIGH_RISK_KEYWORDS)).toBe('standard');
  });
});
