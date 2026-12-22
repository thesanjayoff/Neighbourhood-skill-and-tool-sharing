import type { Locale } from '../config.js';
import { en } from './en.js';
import { ta } from './ta.js';

export type Dictionary = typeof en;

export const dictionaries: Record<Locale, Dictionary> = {
  en,
  ta,
};

export function getDict(locale: Locale): Dictionary {
  return dictionaries[locale] ?? dictionaries.en;
}
