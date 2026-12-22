import { useState } from 'react';
import { Mic, MicOff, X, CheckCircle2, Sparkles } from 'lucide-react';
import type { Locale } from '../../shared/config';
import { getDict } from '../../shared/i18n';
import { apiFetch } from '../lib/api';

interface ParsedVoice {
  provider: string;
  transcript: string;
  queryText: string;
  category: string | null;
  neededFrom: string;
  neededUntil: string;
  note: string;
  matches: Array<{ itemId: string; nameEn: string; nameTa: string; available: boolean; reason: string }>;
}

interface VoiceModalProps {
  circleId: string;
  locale: Locale;
  onClose: () => void;
  onPosted: (whatsappLink?: string) => void;
}

export function VoiceModal({ circleId, locale, onClose, onPosted }: VoiceModalProps) {
  const t = getDict(locale);
  const [provider, setProvider] = useState<'offline' | 'bhashini' | 'sarvam'>('offline');
  const [transcript, setTranscript] = useState('');
  const [listening, setListening] = useState(false);
  const [parsed, setParsed] = useState<ParsedVoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const quickPhrases =
    locale === 'ta'
      ? ['சனிக்கிழமை துளையிடும் இயந்திரம் வேண்டும் 9 to 11', 'நாளை 12 அடி ஏணி வேண்டும்', 'ஞாயிறு பிரஷர் குக்கர் வேண்டும்']
      : ['I need a drill Saturday 9 to 11', 'Need a 12-ft ladder tomorrow', 'Looking for a pressure cooker Sunday'];

  function startBrowserSpeech() {
    const win = window as unknown as {
      SpeechRecognition?: new () => { lang: string; onresult: (e: unknown) => void; onend: () => void; onerror: () => void; start: () => void };
      webkitSpeechRecognition?: new () => { lang: string; onresult: (e: unknown) => void; onend: () => void; onerror: () => void; start: () => void };
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      setError('Browser speech recognition unavailable. Tap a quick phrase or type below.');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = locale === 'ta' ? 'ta-IN' : 'en-IN';
      setListening(true);
      setError('');
      rec.onresult = (ev: unknown) => {
        const res = ev as { results: Array<Array<{ transcript: string }>> };
        const txt = res.results?.[0]?.[0]?.transcript || '';
        if (txt) setTranscript(txt);
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      rec.start();
    } catch {
      setListening(false);
    }
  }

  async function parseDraft() {
    if (!transcript.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<ParsedVoice>(`/api/circles/${circleId}/voice/parse`, {
        method: 'POST',
        body: { provider, language: locale, transcript },
      });
      setParsed(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    } finally {
      setBusy(false);
    }
  }

  async function confirmAndPost() {
    if (!parsed) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ whatsappLink: string }>(`/api/circles/${circleId}/requests`, {
        method: 'POST',
        body: {
          queryText: parsed.queryText,
          category: parsed.category,
          neededFrom: parsed.neededFrom,
          neededUntil: parsed.neededUntil,
          viaVoice: true,
          voiceProvider: parsed.provider,
        },
      });
      onPosted(res.whatsappLink);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-[#14201E] flex items-center gap-2">
            <Mic className="w-5 h-5 text-[#165B4C]" />
            {t.requests.voiceRequest}
          </h2>
          <button type="button" onClick={onClose} className="touch-target w-12 flex items-center justify-center rounded-xl hover:bg-[#F1F5F4]" aria-label={t.common.close}>
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-[#4A5B57]">{t.requests.offlineVoiceNote}</p>

        {!parsed ? (
          <>
            <div className="flex gap-2">
              {(['offline', 'bhashini', 'sarvam'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProvider(p)}
                  className={`flex-1 touch-target rounded-xl text-xs font-semibold border ${
                    provider === p ? 'bg-[#165B4C] text-white border-[#165B4C]' : 'bg-[#F1F5F4] border-[#D4DFDC] text-[#14201E]'
                  }`}
                >
                  {p === 'offline' ? 'Offline' : p === 'bhashini' ? 'Bhashini' : 'Sarvam AI'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={startBrowserSpeech}
              className={`w-full touch-target py-4 rounded-2xl flex items-center justify-center gap-2 font-semibold text-sm ${
                listening ? 'bg-[#9F1239] text-white' : 'bg-[#E6F2EE] text-[#165B4C] border border-[#165B4C]/30'
              }`}
            >
              {listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              {listening ? 'Listening...' : locale === 'ta' ? 'மைக்கை அழுத்திப் பேசுங்கள்' : 'Tap to speak'}
            </button>

            <textarea
              rows={2}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={locale === 'ta' ? 'எ.கா: சனிக்கிழமை துளையிடும் இயந்திரம் வேண்டும்' : 'e.g. I need a drill Saturday 9 to 11'}
              className="w-full p-3 rounded-xl border border-[#D6D0C4] text-sm"
            />

            <div className="flex flex-wrap gap-1.5">
              {quickPhrases.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => setTranscript(qp)}
                  className="px-3 py-2 rounded-full bg-[#F1F5F4] border border-[#D4DFDC] text-xs text-[#14201E]"
                >
                  {qp}
                </button>
              ))}
            </div>

            {error && <p className="text-xs text-[#9F1239] bg-[#FFF1F2] p-2.5 rounded-xl">{error}</p>}

            <button
              type="button"
              disabled={!transcript.trim() || busy}
              onClick={parseDraft}
              className="w-full touch-target rounded-xl bg-[#165B4C] text-white font-semibold text-sm disabled:opacity-50"
            >
              {busy ? t.common.loading : t.common.confirm}
            </button>
          </>
        ) : (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-[#E6F2EE] border border-[#165B4C]/20">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#165B4C] mb-1">
                <CheckCircle2 className="w-4 h-4" />
                {t.requests.confirmScreenTitle} ({parsed.provider})
              </div>
              <p className="text-xs text-[#4A5B57]">{parsed.note}</p>
            </div>

            <label className="block">
              <span className="text-xs font-medium text-[#4A5B57]">{t.requests.confirmScreenHint}</span>
              <input
                value={parsed.queryText}
                onChange={(e) => setParsed({ ...parsed, queryText: e.target.value })}
                className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs text-[#4A5B57]">{t.requests.neededFrom}</span>
                <input
                  type="date"
                  value={parsed.neededFrom}
                  onChange={(e) => setParsed({ ...parsed, neededFrom: e.target.value })}
                  className="mt-1 w-full touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs text-[#4A5B57]">{t.requests.neededUntil}</span>
                <input
                  type="date"
                  value={parsed.neededUntil}
                  onChange={(e) => setParsed({ ...parsed, neededUntil: e.target.value })}
                  className="mt-1 w-full touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm"
                />
              </label>
            </div>

            {parsed.matches.length > 0 && (
              <div className="p-3 rounded-xl bg-[#F1F5F4] border border-[#D4DFDC]">
                <div className="text-xs font-semibold flex items-center gap-1 mb-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#B45309]" />
                  {t.requests.matches} ({parsed.matches.length})
                </div>
                <ul className="space-y-1 text-xs">
                  {parsed.matches.slice(0, 3).map((m) => (
                    <li key={m.itemId} className="flex justify-between gap-2">
                      <span className="truncate">{locale === 'ta' && m.nameTa ? m.nameTa : m.nameEn}</span>
                      <span className={m.available ? 'text-[#165B4C] font-medium' : 'text-[#B45309]'}>{m.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {error && <p className="text-xs text-[#9F1239] bg-[#FFF1F2] p-2.5 rounded-xl">{error}</p>}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setParsed(null)}
                className="touch-target rounded-xl border border-[#D6D0C4] text-sm font-medium"
              >
                {t.common.back}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={confirmAndPost}
                className="touch-target rounded-xl bg-[#165B4C] text-white text-sm font-semibold"
              >
                {busy ? t.common.loading : t.requests.newRequest}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
