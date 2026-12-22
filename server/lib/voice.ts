import { addDays, dateOnly } from '../../packages/reminder-engine/index.js';
import { ITEM_CATEGORIES, type ItemCategory } from '../../shared/config.js';
import { normalizeText } from '../../shared/tamil.js';

export type VoiceProviderName = 'offline' | 'bhashini' | 'sarvam';

export interface VoiceParseResult {
  provider: VoiceProviderName;
  transcript: string;
  queryText: string;
  category: ItemCategory | null;
  neededFrom: string;
  neededUntil: string;
  requiresConfirm: true;
  note: string;
}

export interface VoiceAdapter {
  name: VoiceProviderName;
  configured: boolean;
  transcribe(audioBase64: string, language: 'ta' | 'en', hintTranscript?: string): Promise<string>;
}

/**
 * Offline fallback adapter — works on low-end Android phones with zero cloud API keys.
 * Uses browser speech-to-text transcript if provided, or clean Tamil/English phrase templates.
 */
export const offlineVoiceAdapter: VoiceAdapter = {
  name: 'offline',
  configured: true,
  async transcribe(_audioBase64, _language, hintTranscript) {
    return (hintTranscript || '').trim();
  },
};

/**
 * Bhashini (MeitY Digital India) ASR adapter — activated only when env vars are set.
 * Keeps keys strictly on server; client audio is sent only when user explicitly invokes it.
 */
export const bhashiniVoiceAdapter: VoiceAdapter = {
  name: 'bhashini',
  configured: Boolean(process.env.BHASHINI_API_KEY && process.env.BHASHINI_ENDPOINT),
  async transcribe(audioBase64, language, hintTranscript) {
    if (!this.configured) return (hintTranscript || '').trim();
    const res = await fetch(process.env.BHASHINI_ENDPOINT!, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: process.env.BHASHINI_API_KEY!,
      },
      body: JSON.stringify({
        pipelineTasks: [
          {
            taskType: 'asr',
            config: {
              language: { sourceLanguage: language === 'ta' ? 'ta' : 'en' },
              audioFormat: 'webm',
              samplingRate: 16000,
            },
          },
        ],
        inputData: { audio: [{ audioContent: audioBase64 }] },
      }),
    });
    if (!res.ok) throw new Error(`Bhashini ASR returned ${res.status}`);
    const data = (await res.json()) as {
      pipelineResponse?: Array<{ output?: Array<{ source?: string }> }>;
    };
    return data.pipelineResponse?.[0]?.output?.[0]?.source?.trim() || (hintTranscript || '').trim();
  },
};

/**
 * Sarvam AI (Saarika Tamil ASR) adapter — activated only when SARVAM_API_KEY is configured.
 */
export const sarvamVoiceAdapter: VoiceAdapter = {
  name: 'sarvam',
  configured: Boolean(process.env.SARVAM_API_KEY),
  async transcribe(audioBase64, language, hintTranscript) {
    if (!this.configured) return (hintTranscript || '').trim();
    const buf = Buffer.from(audioBase64, 'base64');
    const form = new FormData();
    form.append('file', new Blob([buf], { type: 'audio/webm' }), 'request.webm');
    form.append('language_code', language === 'ta' ? 'ta-IN' : 'en-IN');
    form.append('model', 'saarika:v2');
    const res = await fetch(process.env.SARVAM_ENDPOINT || 'https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: { 'api-subscription-key': process.env.SARVAM_API_KEY! },
      body: form,
    });
    if (!res.ok) throw new Error(`Sarvam AI returned ${res.status}`);
    const data = (await res.json()) as { transcript?: string };
    return data.transcript?.trim() || (hintTranscript || '').trim();
  },
};

export function getVoiceAdapters(): VoiceAdapter[] {
  return [bhashiniVoiceAdapter, sarvamVoiceAdapter, offlineVoiceAdapter];
}

function guessCategory(text: string): ItemCategory | null {
  const n = normalizeText(text);
  const map: Array<[ItemCategory, string[]]> = [
    ['tools', ['drill', 'ladder', 'hammer', 'wrench', 'screwdriver', 'துளையிடு', 'ஏணி', 'சுத்தி', 'கருவி', 'thulai', 'eani']],
    ['kitchen', ['cooker', 'mixie', 'mixer', 'blender', 'idli', 'biryani', 'குக்கர்', 'மிக்சி', 'பாத்திரம்']],
    ['cleaning', ['vacuum', 'mop', 'washer', 'wiper', 'drain', 'தூசி', 'மாப்', 'சுத்தம்']],
    ['garden', ['hose', 'pruner', 'soil', 'garden', 'தோட்டம்', 'குழாய்']],
    ['electronics', ['projector', 'speaker', 'cord', 'lantern', 'torch', 'புரொஜெக்டர்', 'விளக்கு', 'டார்ச்']],
    ['medical_aids', ['wheelchair', 'bp', 'thermometer', 'cane', 'சக்கர நாற்காலி', 'ரத்த அழுத்தம்']],
    ['party_event', ['chair', 'table', 'vilakku', 'lights', 'நாற்காலி', 'மேஜை', 'விளக்கு']],
    ['kids_baby', ['stroller', 'baby', 'toy', 'குழந்தை', 'தள்ளுவண்டி']],
    ['books', ['book', 'novel', 'ponniyin', 'புத்தகம்']],
    ['travel', ['suitcase', 'bag', 'umbrella', 'குடை', 'பயண']],
    ['sports', ['bat', 'carrom', 'badminton', 'yoga', 'கேரம்']],
  ];
  for (const [cat, kws] of map) {
    if (kws.some((kw) => n.includes(normalizeText(kw)))) return cat;
  }
  return null;
}

function parseTamilOrEnglishDate(transcript: string, today = dateOnly(new Date())): { neededFrom: string; neededUntil: string } {
  const n = normalizeText(transcript);
  let from = today;
  if (n.includes('tomorrow') || n.includes('நாளை') || n.includes('naalai')) {
    from = addDays(today, 1);
  } else if (n.includes('saturday') || n.includes('சனி') || n.includes('sani')) {
    const dt = new Date(today + 'T12:00:00Z');
    const diff = (6 - dt.getUTCDay() + 7) % 7 || 7;
    from = addDays(today, diff);
  } else if (n.includes('sunday') || n.includes('ஞாயிறு') || n.includes('nyayiru')) {
    const dt = new Date(today + 'T12:00:00Z');
    const diff = (0 - dt.getUTCDay() + 7) % 7 || 7;
    from = addDays(today, diff);
  } else if (n.includes('next week') || n.includes('அடுத்த வாரம்')) {
    from = addDays(today, 7);
  }
  const until = n.includes('week') || n.includes('வாரம்') ? addDays(from, 7) : n.includes('9 to 11') || n.includes('மணி') ? from : addDays(from, 2);
  return { neededFrom: from, neededUntil: until };
}

/**
 * Parse a spoken Tamil/English request into structured fields.
 * ALWAYS returns `requiresConfirm: true` so the user verifies before posting.
 */
export async function parseVoiceRequest(opts: {
  provider?: VoiceProviderName;
  audioBase64?: string;
  transcript?: string;
  language: 'ta' | 'en';
  today?: string;
}): Promise<VoiceParseResult> {
  const requested = opts.provider ?? 'offline';
  const adapter =
    getVoiceAdapters().find((a) => a.name === requested && a.configured) ?? offlineVoiceAdapter;

  let text = (opts.transcript || '').trim();
  let note =
    adapter.name === 'offline'
      ? requested !== 'offline'
        ? `${requested} API key not configured on server; used offline fallback.`
        : 'Parsed locally offline.'
      : `Transcribed using ${adapter.name}.`;

  try {
    if (opts.audioBase64 && adapter.configured && adapter.name !== 'offline') {
      text = await adapter.transcribe(opts.audioBase64, opts.language, opts.transcript);
    } else if (adapter.name === 'offline') {
      text = await adapter.transcribe('', opts.language, opts.transcript);
    }
  } catch (err) {
    note = `${adapter.name} unavailable (${err instanceof Error ? err.message : 'error'}); fell back to offline transcript.`;
    text = (opts.transcript || '').trim();
  }

  const dates = parseTamilOrEnglishDate(text, opts.today ?? dateOnly(new Date()));
  const guessed = guessCategory(text);
  const category: ItemCategory | null = guessed && (ITEM_CATEGORIES as readonly string[]).includes(guessed) ? guessed : null;

  return {
    provider: adapter.name,
    transcript: text,
    queryText: text.slice(0, 180),
    category,
    neededFrom: dates.neededFrom,
    neededUntil: dates.neededUntil,
    requiresConfirm: true,
    note,
  };
}
