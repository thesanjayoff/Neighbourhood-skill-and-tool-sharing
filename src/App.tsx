import { useEffect, useState } from 'react';
import {
  Home,
  Wrench,
  ClipboardList,
  Handshake,
  Users,
  Globe,
  Mic,
  Search,
  Building2,
  ShieldCheck,
  WifiOff,
  Clock,
  ChevronRight,
} from 'lucide-react';
import { APP_CONFIG, type Locale, type MemberRole } from '../shared/config';
import { getDict } from '../shared/i18n';
import type { CircleSummary, ItemRecord } from '../shared/types';
import { apiFetch, getStoredLang, getStoredToken, setStoredLang } from './lib/api';
import { AuthView } from './components/AuthView';
import { ItemsTab } from './components/ItemsTab';
import { RequestsTab } from './components/RequestsTab';
import { SkillsTab } from './components/SkillsTab';
import { CircleTab } from './components/CircleTab';
import { VoiceModal } from './components/VoiceModal';

type TabId = 'home' | 'items' | 'requests' | 'skills' | 'circle';

interface UserState {
  id: string;
  displayName: string;
  flatNumber: string;
  block: string;
  preferredLanguage: Locale;
  firstLoanAck: boolean;
}

interface ExtendedCircle extends CircleSummary {
  aiEnabled?: boolean;
}

export default function App() {
  const [locale, setLocale] = useState<Locale>(getStoredLang());
  const [user, setUser] = useState<UserState | null>(null);
  const [circles, setCircles] = useState<ExtendedCircle[]>([]);
  const [activeCircleId, setActiveCircleId] = useState('');
  const [tab, setTab] = useState<TabId>('home');
  const [booting, setBooting] = useState(true);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [showVoice, setShowVoice] = useState(false);
  const [featuredItems, setFeaturedItems] = useState<ItemRecord[]>([]);
  const [homeQuery, setHomeQuery] = useState('');
  const [itemsInitQuery, setItemsInitQuery] = useState('');
  const [itemsInitShelf, setItemsInitShelf] = useState(false);
  const [reminderCount, setReminderCount] = useState(0);
  const [toast, setToast] = useState('');

  const t = getDict(locale);
  const activeCircle = circles.find((c) => c.id === activeCircleId) ?? circles[0] ?? null;

  const initialInvite = new URLSearchParams(window.location.search).get('invite') || '';

  useEffect(() => {
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  async function bootstrap() {
    if (!getStoredToken()) {
      setUser(null);
      setBooting(false);
      return;
    }
    try {
      const [meRes, cRes] = await Promise.all([
        apiFetch<{ user: UserState }>('/api/auth/me'),
        apiFetch<{ circles: ExtendedCircle[] }>('/api/circles'),
      ]);
      setUser(meRes.user);
      setCircles(cRes.circles);
      if (cRes.circles.length > 0) {
        setActiveCircleId((prev) => (cRes.circles.some((c) => c.id === prev) ? prev : cRes.circles[0].id));
      }
    } catch {
      setUser(null);
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => {
    bootstrap();
  }, []);

  useEffect(() => {
    if (!activeCircle) return;
    apiFetch<{ items: ItemRecord[] }>(`/api/circles/${activeCircle.id}/items`)
      .then((r) => setFeaturedItems(r.items.slice(0, 6)))
      .catch(() => {});
    apiFetch<{ items: unknown[] }>(`/api/circles/${activeCircle.id}/reminders`)
      .then((r) => setReminderCount(r.items.length))
      .catch(() => {});
  }, [activeCircle?.id]);

  function toggleLocale() {
    const next: Locale = locale === 'ta' ? 'en' : 'ta';
    setLocale(next);
    setStoredLang(next);
    if (user) {
      apiFetch('/api/auth/me', { method: 'PATCH', body: { preferredLanguage: next } }).catch(() => {});
    }
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F1F5F4] text-[#165B4C] font-semibold">
        {t.common.loading}
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        locale={locale}
        onToggleLocale={toggleLocale}
        initialInviteCode={initialInvite}
        onAuthenticated={bootstrap}
      />
    );
  }

  const navItems: Array<[TabId, string, typeof Home]> = [
    ['home', t.nav.home, Home],
    ['items', t.nav.items, Wrench],
    ['requests', t.nav.requests, ClipboardList],
    ['skills', t.nav.skills, Handshake],
    ['circle', t.nav.circle, Users],
  ];

  return (
    <div className="min-h-screen bg-[#F1F5F4] text-[#14201E] flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-[#165B4C] text-white px-4 py-3 no-print shadow-sm">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-base font-bold leading-tight truncate">
              {locale === 'ta' ? APP_CONFIG.nameTa : APP_CONFIG.name}
            </h1>
            {activeCircle && (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-100 truncate">
                <span className="truncate">{activeCircle.name}</span>
                <span>·</span>
                <span>{user.flatNumber}</span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {circles.length > 1 && (
              <select
                value={activeCircle?.id || ''}
                onChange={(e) => setActiveCircleId(e.target.value)}
                aria-label={t.circles.switchCircle}
                className="bg-white/15 text-white text-xs rounded-lg px-2 py-2 border border-white/20"
              >
                {circles.map((c) => (
                  <option key={c.id} value={c.id} className="text-[#14201E]">{c.name}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={toggleLocale}
              className="touch-target px-3 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold flex items-center gap-1"
            >
              <Globe className="w-3.5 h-3.5" />
              {t.common.switchLang}
            </button>
          </div>
        </div>
      </header>

      {offline && (
        <div className="bg-[#FEF3C7] text-amber-950 text-xs px-4 py-2 flex items-center justify-center gap-1.5">
          <WifiOff className="w-3.5 h-3.5" /> {t.common.offline}
        </div>
      )}

      {toast && (
        <div className="max-w-2xl mx-auto w-full px-4 pt-3">
          <div className="p-3 rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-medium flex justify-between items-center">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast('')} className="underline ml-2">OK</button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 pt-4 pb-24">
        {!activeCircle ? (
          <div className="bg-white border border-[#D4DFDC] rounded-2xl p-6 text-center space-y-3">
            <h2 className="font-bold text-lg">No circle joined yet</h2>
            <p className="text-sm text-[#4A5B57]">Ask a neighbour for an invitation code or create a circle for your apartment or street.</p>
          </div>
        ) : tab === 'home' ? (
          <div className="space-y-4">
            {/* Hero search + voice CTA */}
            <section className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-3">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#4A5B57] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={homeQuery}
                    onChange={(e) => setHomeQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setItemsInitQuery(homeQuery);
                        setItemsInitShelf(false);
                        setTab('items');
                      }
                    }}
                    placeholder={t.common.search}
                    className="w-full touch-target pl-9 pr-3 rounded-xl bg-[#F1F5F4] border border-[#D4DFDC] text-sm"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowVoice(true)}
                  className="touch-target w-12 rounded-xl bg-[#165B4C] text-white flex items-center justify-center shrink-0"
                  aria-label={t.requests.voiceRequest}
                >
                  <Mic className="w-5 h-5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setItemsInitQuery('');
                    setItemsInitShelf(false);
                    setTab('items');
                  }}
                  className="touch-target rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Wrench className="w-4 h-4" />
                  {t.items.title} ({activeCircle.itemCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setItemsInitQuery('');
                    setItemsInitShelf(true);
                    setTab('items');
                  }}
                  className="touch-target rounded-xl bg-[#F1F5F4] border border-[#D4DFDC] text-[#14201E] text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Building2 className="w-4 h-4 text-[#165B4C]" />
                  {t.items.associationShelf}
                </button>
              </div>
            </section>

            {/* Reminder banner */}
            {reminderCount > 0 && (
              <button
                type="button"
                onClick={() => setTab('requests')}
                className="w-full text-left bg-[#FEF3C7] border border-amber-300 rounded-2xl p-3.5 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5">
                  <Clock className="w-5 h-5 text-[#B45309] shrink-0" />
                  <div>
                    <div className="text-sm font-bold text-amber-950">
                      {reminderCount} active return reminder{reminderCount > 1 ? 's' : ''}
                    </div>
                    <div className="text-xs text-amber-900">Quiet hours respected · WhatsApp/SMS links ready</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-amber-900" />
              </button>
            )}

            {/* Featured items */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">{t.items.title}</h2>
                <button type="button" onClick={() => setTab('items')} className="text-xs font-semibold text-[#165B4C]">
                  {t.common.all} →
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {featuredItems.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      setItemsInitQuery(it.nameEn);
                      setItemsInitShelf(false);
                      setTab('items');
                    }}
                    className="text-left bg-white border border-[#D4DFDC] rounded-2xl p-3 hover:border-[#165B4C] transition-colors flex flex-col justify-between gap-2"
                  >
                    <div>
                      {it.isAssociationShelf && (
                        <span className="inline-block px-1.5 py-0.5 rounded bg-[#E6F2EE] text-[#165B4C] text-[10px] font-bold mb-1">Shelf</span>
                      )}
                      <div className="text-xs font-bold leading-snug line-clamp-2">
                        {locale === 'ta' && it.nameTa ? it.nameTa : it.nameEn}
                      </div>
                      <div className="text-[11px] text-[#4A5B57] truncate">{it.ownerFlat}</div>
                    </div>
                    <span className={`text-[10px] font-bold ${it.available ? 'text-[#165B4C]' : 'text-[#B45309]'}`}>
                      {it.available ? t.common.free : t.common.unavailable}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* Trust & neutral disclaimer */}
            <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-white border border-[#D4DFDC] text-xs text-[#4A5B57]">
              <ShieldCheck className="w-4 h-4 text-[#165B4C] shrink-0 mt-0.5" />
              <span>{t.disclaimer.banner}</span>
            </div>
          </div>
        ) : tab === 'items' ? (
          <ItemsTab
            circleId={activeCircle.id}
            role={activeCircle.role as MemberRole}
            locale={locale}
            firstLoanAck={user.firstLoanAck}
            onRefreshUser={bootstrap}
            initialQuery={itemsInitQuery}
            initialShelfOnly={itemsInitShelf}
          />
        ) : tab === 'requests' ? (
          <RequestsTab
            circleId={activeCircle.id}
            userId={user.id}
            locale={locale}
            onOpenVoice={() => setShowVoice(true)}
          />
        ) : tab === 'skills' ? (
          <SkillsTab circleId={activeCircle.id} locale={locale} />
        ) : (
          <CircleTab
            circleId={activeCircle.id}
            circleName={activeCircle.name}
            role={activeCircle.role as MemberRole}
            locale={locale}
            rulesEn={activeCircle.rulesEn}
            rulesTa={activeCircle.rulesTa}
            aiEnabled={Boolean(activeCircle.aiEnabled)}
            onSignedOut={() => {
              setUser(null);
              setCircles([]);
              setActiveCircleId('');
            }}
            onRefreshCircles={bootstrap}
          />
        )}
      </main>

      {/* Bottom Mobile Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-[#D4DFDC] pb-safe no-print">
        <div className="max-w-2xl mx-auto grid grid-cols-5">
          {navItems.map(([id, label, Icon]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`touch-target py-2 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                  active ? 'text-[#165B4C] font-bold' : 'text-[#4A5B57]'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'stroke-[2.5]' : ''}`} />
                <span className="truncate max-w-full px-1">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {showVoice && activeCircle && (
        <VoiceModal
          circleId={activeCircle.id}
          locale={locale}
          onClose={() => setShowVoice(false)}
          onPosted={() => {
            setToast(locale === 'ta' ? 'குரல் கோரிக்கை குழுவில் பதிவிடப்பட்டது!' : 'Voice request posted to your circle!');
            setTab('requests');
          }}
        />
      )}
    </div>
  );
}
