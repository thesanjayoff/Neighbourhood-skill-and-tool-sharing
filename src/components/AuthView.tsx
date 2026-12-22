import { useState } from 'react';
import { ShieldCheck, Globe, Users, KeyRound, PlusCircle } from 'lucide-react';
import { APP_CONFIG, type Locale } from '../../shared/config';
import { getDict } from '../../shared/i18n';
import { apiFetch, setStoredToken } from '../lib/api';

interface AuthViewProps {
  locale: Locale;
  onToggleLocale: () => void;
  onAuthenticated: () => void;
  initialInviteCode?: string;
}

export function AuthView({ locale, onToggleLocale, onAuthenticated, initialInviteCode = '' }: AuthViewProps) {
  const t = getDict(locale);
  const [mode, setMode] = useState<'login' | 'join' | 'create'>(initialInviteCode ? 'join' : 'login');
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [flatNumber, setFlatNumber] = useState('');
  const [block, setBlock] = useState('A');
  const [phone, setPhone] = useState('');
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [circleName, setCircleName] = useState('');
  const [circleArea, setCircleArea] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch<{ token: string }>('/api/auth/login', {
          method: 'POST',
          body: { handle, password },
        });
        setStoredToken(res.token);
      } else {
        const res = await apiFetch<{ token: string }>('/api/auth/register', {
          method: 'POST',
          body: {
            handle,
            password,
            displayName,
            flatNumber,
            block,
            phone: phone || undefined,
            preferredLanguage: locale,
            inviteCode: mode === 'join' ? inviteCode : undefined,
          },
        });
        setStoredToken(res.token);
        if (mode === 'create' && circleName.trim()) {
          await apiFetch('/api/circles', {
            method: 'POST',
            body: { name: circleName, area: circleArea || 'Chennai', type: 'apartment' },
          });
        }
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F1F5F4] flex flex-col">
      <header className="bg-[#165B4C] text-white px-4 py-4">
        <div className="max-w-md mx-auto flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight">
              {locale === 'ta' ? APP_CONFIG.nameTa : APP_CONFIG.name}
            </h1>
            <p className="text-xs text-emerald-100 mt-0.5">{t.auth.privacyNote}</p>
          </div>
          <button
            type="button"
            onClick={onToggleLocale}
            className="touch-target px-3 rounded-lg bg-white/15 hover:bg-white/25 text-sm font-medium flex items-center gap-1.5"
          >
            <Globe className="w-4 h-4" />
            {t.common.switchLang}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-md w-full mx-auto px-4 py-6 space-y-5">
        <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 shadow-sm">
          <p className="text-sm text-[#4A5B57] leading-relaxed">
            {locale === 'ta' ? APP_CONFIG.taglineTa : APP_CONFIG.tagline}
          </p>

          <div className="grid grid-cols-3 gap-2 mt-4">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`touch-target rounded-xl text-xs font-semibold flex flex-col items-center justify-center gap-1 border ${
                mode === 'login' ? 'bg-[#165B4C] text-white border-[#165B4C]' : 'bg-[#F1F5F4] text-[#14201E] border-[#D4DFDC]'
              }`}
            >
              <KeyRound className="w-4 h-4" />
              {t.auth.signIn}
            </button>
            <button
              type="button"
              onClick={() => setMode('join')}
              className={`touch-target rounded-xl text-xs font-semibold flex flex-col items-center justify-center gap-1 border ${
                mode === 'join' ? 'bg-[#165B4C] text-white border-[#165B4C]' : 'bg-[#F1F5F4] text-[#14201E] border-[#D4DFDC]'
              }`}
            >
              <Users className="w-4 h-4" />
              {t.circles.invite}
            </button>
            <button
              type="button"
              onClick={() => setMode('create')}
              className={`touch-target rounded-xl text-xs font-semibold flex flex-col items-center justify-center gap-1 border ${
                mode === 'create' ? 'bg-[#165B4C] text-white border-[#165B4C]' : 'bg-[#F1F5F4] text-[#14201E] border-[#D4DFDC]'
              }`}
            >
              <PlusCircle className="w-4 h-4" />
              {t.auth.createCircle}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-3">
            {mode !== 'login' && (
              <>
                <label className="block">
                  <span className="text-xs font-medium text-[#4A5B57]">{t.auth.displayName}</span>
                  <input
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-xs font-medium text-[#4A5B57]">{t.auth.flatNumber}</span>
                    <input
                      required
                      value={flatNumber}
                      onChange={(e) => setFlatNumber(e.target.value)}
                      placeholder="B-204"
                      className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-[#4A5B57]">{t.auth.block}</span>
                    <input
                      required
                      value={block}
                      onChange={(e) => setBlock(e.target.value)}
                      placeholder="B"
                      className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="text-xs font-medium text-[#4A5B57]">{t.auth.phoneOptional}</span>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="98400 00000"
                    className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm"
                  />
                </label>
              </>
            )}

            {mode === 'join' && (
              <label className="block">
                <span className="text-xs font-medium text-[#4A5B57]">{t.auth.inviteCode}</span>
                <input
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="KAVE-RI40-MYLP"
                  className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm font-mono tracking-wider"
                />
              </label>
            )}

            {mode === 'create' && (
              <div className="grid grid-cols-1 gap-2">
                <label className="block">
                  <span className="text-xs font-medium text-[#4A5B57]">Circle name</span>
                  <input
                    required
                    value={circleName}
                    onChange={(e) => setCircleName(e.target.value)}
                    placeholder="Sundaram Apartments"
                    className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#4A5B57]">Area / locality</span>
                  <input
                    required
                    value={circleArea}
                    onChange={(e) => setCircleArea(e.target.value)}
                    placeholder="Adyar, Chennai"
                    className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm"
                  />
                </label>
              </div>
            )}

            <label className="block">
              <span className="text-xs font-medium text-[#4A5B57]">{t.auth.emailOrHandle}</span>
              <input
                required
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="a101@kaveri.local"
                className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[#4A5B57]">{t.auth.password}</span>
              <input
                required
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] bg-white text-sm"
              />
            </label>

            {error && (
              <div className="p-3 rounded-xl bg-[#FFF1F2] border border-rose-200 text-[#9F1239] text-sm">{error}</div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full touch-target rounded-xl bg-[#165B4C] hover:bg-[#10453A] text-white font-semibold text-sm disabled:opacity-60"
            >
              {busy ? t.common.loading : mode === 'login' ? t.auth.signIn : mode === 'join' ? t.auth.joinWithCode : t.auth.createCircle}
            </button>
          </form>

          {mode === 'login' && (
            <div className="mt-4 pt-3 border-t border-[#D4DFDC]">
              <p className="text-xs text-[#4A5B57] mb-2">{t.auth.demoHint}</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setHandle('a101@kaveri.local');
                    setPassword('demo1234');
                  }}
                  className="touch-target px-2 rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-semibold"
                >
                  Fill Admin (A-101)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHandle('b203@kaveri.local');
                    setPassword('demo1234');
                  }}
                  className="touch-target px-2 rounded-xl bg-[#E3ECE9] text-[#14201E] text-xs font-semibold"
                >
                  Fill Member (B-203)
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-white border border-[#D4DFDC] text-xs text-[#4A5B57]">
          <ShieldCheck className="w-4 h-4 text-[#165B4C] shrink-0 mt-0.5" />
          <span>{locale === 'ta' ? APP_CONFIG.disclaimer.ta : APP_CONFIG.disclaimer.en}</span>
        </div>
      </main>
    </div>
  );
}
