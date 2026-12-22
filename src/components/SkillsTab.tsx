import { useEffect, useState } from 'react';
import { Plus, Repeat, ShieldAlert, X } from 'lucide-react';
import { SKILL_CATEGORIES, type Locale, type SkillCategory } from '../../shared/config';
import { getDict } from '../../shared/i18n';
import type { SkillRecord } from '../../shared/types';
import { apiFetch } from '../lib/api';

interface SkillsTabProps {
  circleId: string;
  locale: Locale;
}

export function SkillsTab({ circleId, locale }: SkillsTabProps) {
  const t = getDict(locale);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [matches, setMatches] = useState<Array<{ requestTitle: string; offerTitle: string; offerMember: string; swapSuggested: boolean }>>([]);
  const [kindFilter, setKindFilter] = useState<'all' | 'offer' | 'request'>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [kind, setKind] = useState<'offer' | 'request'>('offer');
  const [category, setCategory] = useState<SkillCategory>('repairs');
  const [titleEn, setTitleEn] = useState('');
  const [titleTa, setTitleTa] = useState('');
  const [desc, setDesc] = useState('');
  const [availability, setAvailability] = useState('Weekends');
  const [rateType, setRateType] = useState<'free' | 'volunteer' | 'own_rate'>('free');
  const [rateNote, setRateNote] = useState('');
  const [involvesMinors, setInvolvesMinors] = useState(false);
  const [swapPreferred, setSwapPreferred] = useState(false);

  async function loadSkills() {
    const params = kindFilter !== 'all' ? `?kind=${kindFilter}` : '';
    const res = await apiFetch<{ skills: SkillRecord[]; matches: typeof matches }>(`/api/circles/${circleId}/skills${params}`);
    setSkills(res.skills);
    setMatches(res.matches);
  }

  useEffect(() => {
    loadSkills();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circleId, kindFilter]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch(`/api/circles/${circleId}/skills`, {
      method: 'POST',
      body: { kind, category, titleEn, titleTa, description: desc, availability, rateType, rateNote, involvesMinors, swapPreferred },
    });
    setShowAdd(false);
    setTitleEn('');
    setTitleTa('');
    setDesc('');
    setRateNote('');
    loadSkills();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1.5">
          {(['all', 'offer', 'request'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`touch-target px-3 rounded-full text-xs font-semibold border ${
                kindFilter === k ? 'bg-[#165B4C] text-white border-[#165B4C]' : 'bg-white border-[#D4DFDC]'
              }`}
            >
              {k === 'all' ? t.common.all : k === 'offer' ? t.skills.offer : t.skills.request}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowAdd(true)}
          className="touch-target px-3.5 rounded-xl bg-[#165B4C] text-white text-xs font-semibold flex items-center gap-1"
        >
          <Plus className="w-4 h-4" />
          Add
        </button>
      </div>

      <p className="text-xs text-[#4A5B57] bg-white border border-[#D4DFDC] p-3 rounded-xl">
        {t.skills.minorsNote}
      </p>

      {matches.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-[#E6F2EE] border border-[#165B4C]/20 space-y-1.5">
          <h3 className="text-xs font-bold text-[#165B4C] flex items-center gap-1.5">
            <Repeat className="w-3.5 h-3.5" /> {t.skills.matches}
          </h3>
          {matches.slice(0, 3).map((m, idx) => (
            <p key={idx} className="text-xs text-[#14201E]">
              <strong>{m.requestTitle}</strong> ↔ {m.offerTitle} ({m.offerMember})
              {m.swapSuggested && ' · Swap suggested'}
            </p>
          ))}
        </div>
      )}

      <div className="space-y-2.5">
        {skills.map((s) => (
          <div key={s.id} className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 flex-wrap mb-1">
                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${s.kind === 'offer' ? 'bg-[#E6F2EE] text-[#165B4C]' : 'bg-[#FEF3C7] text-[#B45309]'}`}>
                    {s.kind === 'offer' ? t.skills.offer : t.skills.request}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[#F1F5F4] text-[10px] font-medium text-[#4A5B57]">
                    {t.skillCategories[s.category]}
                  </span>
                  {s.swapPreferred && (
                    <span className="px-2 py-0.5 rounded-md bg-[#E6F2EE] text-[10px] text-[#165B4C]">Swap OK</span>
                  )}
                </div>
                <h3 className="font-bold text-sm">{locale === 'ta' && s.titleTa ? s.titleTa : s.titleEn}</h3>
                {s.titleTa && <p className="text-xs text-[#4A5B57]">{locale === 'ta' ? s.titleEn : s.titleTa}</p>}
              </div>
            </div>
            <p className="text-xs text-[#14201E]">{s.description}</p>
            <div className="text-xs text-[#4A5B57] flex flex-wrap gap-x-3 gap-y-1 pt-1 border-t border-[#F0ECE4]">
              <span>{s.memberName} ({s.memberFlat})</span>
              <span>{s.availability}</span>
              <span className="font-medium text-[#165B4C]">{t.skills.rateTypes[s.rateType]}</span>
            </div>
            {s.rateNote && <p className="text-[11px] text-[#4A5B57]">{s.rateNote}</p>}
            {(s.involvesMinors || s.safetyScopeNote) && (
              <div className="flex items-start gap-1.5 text-[11px] text-amber-900 bg-[#FEF3C7] p-2 rounded-lg mt-1">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{s.safetyScopeNote || t.skills.minorsNote}</span>
              </div>
            )}
          </div>
        ))}
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form onSubmit={handleAdd} className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl max-h-[90vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{t.skills.addSkill}</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="touch-target w-12 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={kind} onChange={(e) => setKind(e.target.value as 'offer' | 'request')} className="touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm">
                <option value="offer">{t.skills.offer}</option>
                <option value="request">{t.skills.request}</option>
              </select>
              <select value={category} onChange={(e) => setCategory(e.target.value as SkillCategory)} className="touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm">
                {SKILL_CATEGORIES.map((c) => <option key={c} value={c}>{t.skillCategories[c]}</option>)}
              </select>
            </div>
            <input required value={titleEn} onChange={(e) => setTitleEn(e.target.value)} placeholder="Title (English)" className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm" />
            <input value={titleTa} onChange={(e) => setTitleTa(e.target.value)} placeholder="Title (Tamil)" className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm" />
            <textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Description & scope" className="w-full p-2.5 rounded-xl border border-[#D6D0C4] text-sm" />
            <input value={availability} onChange={(e) => setAvailability(e.target.value)} placeholder="Availability" className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm" />
            <select value={rateType} onChange={(e) => setRateType(e.target.value as typeof rateType)} className="w-full touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm">
              <option value="free">{t.skills.rateTypes.free}</option>
              <option value="volunteer">{t.skills.rateTypes.volunteer}</option>
              <option value="own_rate">{t.skills.rateTypes.own_rate}</option>
            </select>
            {rateType === 'own_rate' && (
              <input value={rateNote} onChange={(e) => setRateNote(e.target.value)} placeholder="e.g. ₹200/hr agreed directly" className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-xs" />
            )}
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={involvesMinors} onChange={(e) => setInvolvesMinors(e.target.checked)} className="w-4 h-4" />
              Involves children / tutoring (adds safeguarding note)
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={swapPreferred} onChange={(e) => setSwapPreferred(e.target.checked)} className="w-4 h-4" />
              {t.skills.swap}
            </label>
            <button type="submit" className="w-full touch-target rounded-xl bg-[#165B4C] text-white font-semibold text-sm">{t.common.save}</button>
          </form>
        </div>
      )}
    </div>
  );
}
