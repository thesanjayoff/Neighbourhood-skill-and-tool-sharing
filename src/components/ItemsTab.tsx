import { useEffect, useState } from 'react';
import {
  Search,
  Plus,
  ShieldAlert,
  QrCode,
  Upload,
  Wrench,
  X,
  Building2,
  Printer,
  Calendar,
} from 'lucide-react';
import { ITEM_CATEGORIES, type ItemCategory, type Locale, type MemberRole } from '../../shared/config';
import { getDict } from '../../shared/i18n';
import type { ItemRecord } from '../../shared/types';
import { apiFetch, fileToCompressedDataUrl } from '../lib/api';

interface ItemsTabProps {
  circleId: string;
  role: MemberRole;
  locale: Locale;
  firstLoanAck: boolean;
  onRefreshUser: () => void;
  initialQuery?: string;
  initialShelfOnly?: boolean;
}

export function ItemsTab({
  circleId,
  role,
  locale,
  firstLoanAck,
  onRefreshUser,
  initialQuery = '',
  initialShelfOnly = false,
}: ItemsTabProps) {
  const t = getDict(locale);
  const [items, setItems] = useState<ItemRecord[]>([]);
  const [q, setQ] = useState(initialQuery);
  const [category, setCategory] = useState('');
  const [shelfOnly, setShelfOnly] = useState(initialShelfOnly);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ItemRecord | null>(null);
  const [selectedQr, setSelectedQr] = useState<string | null>(null);
  const [maintLogs, setMaintLogs] = useState<Array<{ id: string; entry_type: string; note: string; cost_note: string; created_at: string }>>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [showLabels, setShowLabels] = useState(false);
  const [labels, setLabels] = useState<Array<{ id: string; assetCode: string; nameEn: string; nameTa: string; qrSvg: string }>>([]);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  // Add item form
  const [nameEn, setNameEn] = useState('');
  const [nameTa, setNameTa] = useState('');
  const [addCat, setAddCat] = useState<ItemCategory>('tools');
  const [desc, setDesc] = useState('');
  const [accessories, setAccessories] = useState('');
  const [safetyNotes, setSafetyNotes] = useState('');
  const [feeNote, setFeeNote] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [isShelfAdd, setIsShelfAdd] = useState(false);
  const [duplicates, setDuplicates] = useState<Array<{ id: string; nameEn: string; nameTa: string }>>([]);

  // Bulk CSV form
  const [csvText, setCsvText] = useState('nameEn,nameTa,category,condition,notes\nStep Stool,ஸ்டூல்,tools,good,Aluminium 2-step\n');

  // Booking form
  const todayStr = new Date().toISOString().slice(0, 10);
  const plus2Str = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(todayStr);
  const [dueDate, setDueDate] = useState(plus2Str);
  const [ackRisk, setAckRisk] = useState(false);
  const [ackFirst, setAckFirst] = useState(firstLoanAck);

  // Maintenance form
  const [mntNote, setMntNote] = useState('');
  const [mntType, setMntType] = useState<'inspection' | 'repair' | 'cleaning' | 'replacement'>('inspection');

  const canManageShelf = ['admin', 'co_admin', 'custodian'].includes(role);

  async function loadItems() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (category) params.set('category', category);
      if (shelfOnly) params.set('shelf', '1');
      const res = await apiFetch<{ items: ItemRecord[] }>(`/api/circles/${circleId}/items?${params}`);
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      loadItems();
    }, 180);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circleId, q, category, shelfOnly]);

  useEffect(() => {
    if (!showAdd || nameEn.trim().length < 3) {
      setDuplicates([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ matches: Array<{ id: string; nameEn: string; nameTa: string }> }>(
          `/api/circles/${circleId}/items/duplicates?name=${encodeURIComponent(nameEn.trim())}`,
        );
        setDuplicates(res.matches);
      } catch {
        setDuplicates([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [circleId, nameEn, showAdd]);

  async function openItem(it: ItemRecord) {
    setSelected(it);
    setSelectedQr(null);
    setMaintLogs([]);
    setAckRisk(false);
    setAckFirst(firstLoanAck);
    setError('');
    setMsg('');
    try {
      const det = await apiFetch<{ qrSvg: string }>(`/api/circles/${circleId}/items/${it.id}`);
      setSelectedQr(det.qrSvg);
      if (it.isAssociationShelf) {
        const m = await apiFetch<{ logs: typeof maintLogs }>(`/api/circles/${circleId}/shelf/${it.id}/maintenance`);
        setMaintLogs(m.logs);
      }
    } catch {
      // keep drawer open
    }
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      const res = await apiFetch<{ url: string }>('/api/uploads', { method: 'POST', body: { dataUrl } });
      setPhotoUrl(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiFetch(`/api/circles/${circleId}/items`, {
        method: 'POST',
        body: {
          nameEn,
          nameTa,
          category: addCat,
          description: desc,
          accessories: accessories.split(',').map((s) => s.trim()).filter(Boolean),
          safetyNotes,
          feeNote,
          photoUrl,
          isAssociationShelf: isShelfAdd,
        },
      });
      setShowAdd(false);
      setNameEn('');
      setNameTa('');
      setDesc('');
      setAccessories('');
      setSafetyNotes('');
      setFeeNote('');
      setPhotoUrl(null);
      setMsg('Item listed!');
      loadItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function handleBulkAdd() {
    setError('');
    try {
      const res = await apiFetch<{ addedCount: number; skipped: Array<{ line: string; reason: string }> }>(
        `/api/circles/${circleId}/items/bulk`,
        { method: 'POST', body: { csv: csvText } },
      );
      setShowBulk(false);
      setMsg(`Added ${res.addedCount} items (${res.skipped.length} skipped).`);
      loadItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function handleBook() {
    if (!selected) return;
    setError('');
    try {
      await apiFetch(`/api/circles/${circleId}/loans`, {
        method: 'POST',
        body: {
          itemId: selected.id,
          startDate,
          dueDate,
          safetyAcknowledged: selected.riskTier !== 'high' || ackRisk,
          firstLoanDisclaimerAck: ackFirst,
        },
      });
      if (ackFirst && !firstLoanAck) onRefreshUser();
      setMsg(locale === 'ta' ? 'கடன் கோரிக்கை அனுப்பப்பட்டது!' : 'Booking request sent!');
      setSelected(null);
      loadItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function handleAddMaint() {
    if (!selected || !mntNote.trim()) return;
    try {
      await apiFetch(`/api/circles/${circleId}/shelf/${selected.id}/maintenance`, {
        method: 'POST',
        body: { entryType: mntType, note: mntNote },
      });
      setMntNote('');
      const m = await apiFetch<{ logs: typeof maintLogs }>(`/api/circles/${circleId}/shelf/${selected.id}/maintenance`);
      setMaintLogs(m.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function openLabelsSheet() {
    try {
      const res = await apiFetch<{ labels: typeof labels }>(`/api/circles/${circleId}/shelf/labels`);
      setLabels(res.labels);
      setShowLabels(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function generateItemIcal() {
    if (!selected) return;
    try {
      const res = await apiFetch<{ feedUrl: string }>(`/api/calendar/${circleId}/items/${selected.id}/token`, { method: 'POST' });
      await navigator.clipboard?.writeText(res.feedUrl);
      setMsg(`iCal URL copied: ${res.feedUrl}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  return (
    <div className="space-y-4">
      {/* Search & actions */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#4A5B57] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t.common.search}
            className="w-full touch-target pl-9 pr-3 rounded-xl bg-white border border-[#D4DFDC] text-sm"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowAdd(true)}
          className="touch-target px-3.5 rounded-xl bg-[#165B4C] text-white font-semibold text-sm flex items-center gap-1.5 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span className="hidden sm:inline">{t.items.addItem}</span>
        </button>
      </div>

      {/* Filters strip */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setShelfOnly(!shelfOnly)}
          className={`touch-target px-3 rounded-full text-xs font-semibold shrink-0 flex items-center gap-1 border ${
            shelfOnly ? 'bg-[#165B4C] text-white border-[#165B4C]' : 'bg-white border-[#D4DFDC] text-[#14201E]'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" />
          {t.items.associationShelf}
        </button>
        <button
          type="button"
          onClick={() => setShowBulk(true)}
          className="touch-target px-3 rounded-full text-xs font-medium shrink-0 bg-white border border-[#D4DFDC]"
        >
          {t.items.bulkAdd}
        </button>
        <button
          type="button"
          onClick={openLabelsSheet}
          className="touch-target px-3 rounded-full text-xs font-medium shrink-0 bg-white border border-[#D4DFDC] flex items-center gap-1"
        >
          <QrCode className="w-3.5 h-3.5" />
          QR Labels
        </button>
      </div>

      {/* Category pills */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setCategory('')}
          className={`px-3 py-2 rounded-full text-xs font-medium shrink-0 border ${
            !category ? 'bg-[#14201E] text-white border-[#14201E]' : 'bg-white border-[#D4DFDC] text-[#4A5B57]'
          }`}
        >
          {t.common.all}
        </button>
        {ITEM_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCategory(category === c ? '' : c)}
            className={`px-3 py-2 rounded-full text-xs font-medium shrink-0 border ${
              category === c ? 'bg-[#14201E] text-white border-[#14201E]' : 'bg-white border-[#D4DFDC] text-[#4A5B57]'
            }`}
          >
            {t.categories[c]}
          </button>
        ))}
      </div>

      {msg && <div className="p-3 rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-medium">{msg}</div>}
      {error && <div className="p-3 rounded-xl bg-[#FFF1F2] text-[#9F1239] text-xs">{error}</div>}

      {/* Items grid */}
      {loading ? (
        <p className="text-sm text-[#4A5B57] py-8 text-center">{t.common.loading}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-[#4A5B57] py-8 text-center">No matching items found.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              onClick={() => openItem(it)}
              className="text-left bg-white border border-[#D4DFDC] rounded-2xl p-3.5 hover:border-[#165B4C] transition-colors flex flex-col gap-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {it.isAssociationShelf && (
                      <span className="px-2 py-0.5 rounded-md bg-[#E6F2EE] text-[#165B4C] text-[10px] font-bold">
                        {t.items.associationShelf}
                      </span>
                    )}
                    {it.riskTier === 'high' && (
                      <span className="px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#B45309] text-[10px] font-bold flex items-center gap-0.5">
                        <ShieldAlert className="w-3 h-3" /> Safety
                      </span>
                    )}
                  </div>
                  <h3 className="font-bold text-sm text-[#14201E] mt-1 leading-snug">
                    {locale === 'ta' && it.nameTa ? it.nameTa : it.nameEn}
                  </h3>
                  <p className="text-xs text-[#4A5B57] truncate">
                    {locale === 'ta' ? it.nameEn : it.nameTa}
                  </p>
                </div>
                {it.photoUrl ? (
                  <img src={it.photoUrl} alt={it.nameEn} className="w-14 h-14 rounded-xl object-cover shrink-0 border border-[#D4DFDC]" />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-[#F1F5F4] border border-[#D4DFDC] flex items-center justify-center shrink-0">
                    <Wrench className="w-5 h-5 text-[#4A5B57]" />
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between text-xs pt-1 border-t border-[#F0ECE4]">
                <span className="text-[#4A5B57]">
                  {t.categories[it.category]} · {it.ownerFlat}
                </span>
                <span className={it.available ? 'text-[#165B4C] font-semibold' : 'text-[#B45309] font-semibold'}>
                  {it.available ? t.common.free : t.common.unavailable}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Item Detail & Booking Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-mono text-[#4A5B57]">{selected.assetCode}</span>
                <h2 className="text-lg font-bold">{selected.nameEn}</h2>
                {selected.nameTa && <p className="text-sm text-[#4A5B57]">{selected.nameTa}</p>}
              </div>
              <button type="button" onClick={() => setSelected(null)} className="touch-target w-12 flex items-center justify-center rounded-xl hover:bg-[#F1F5F4]">
                <X className="w-5 h-5" />
              </button>
            </div>

            {selected.photoUrl && (
              <img src={selected.photoUrl} alt={selected.nameEn} className="w-full h-44 object-cover rounded-xl border border-[#D4DFDC]" />
            )}

            <p className="text-sm text-[#14201E]">{selected.description}</p>
            <div className="text-xs text-[#4A5B57] space-y-1 bg-[#F1F5F4] p-3 rounded-xl">
              <div><strong>Owner:</strong> {selected.ownerName} ({selected.ownerFlat})</div>
              <div><strong>Pickup:</strong> {selected.pickupPlace}</div>
              <div><strong>Max days:</strong> {selected.maxDays} · <strong>Condition:</strong> {selected.condition}</div>
              {selected.accessories.length > 0 && <div><strong>Checklist:</strong> {selected.accessories.join(', ')}</div>}
              {selected.feeNote && <div><strong>Private note:</strong> {selected.feeNote}</div>}
            </div>

            {(selected.riskTier === 'high' || selected.safetyNotes) && (
              <div className="p-3 rounded-xl bg-[#FEF3C7] border border-amber-300 text-amber-900 text-xs space-y-1">
                <div className="font-bold flex items-center gap-1">
                  <ShieldAlert className="w-4 h-4" />
                  {t.items.riskHigh}
                </div>
                {selected.safetyNotes && <p>{selected.safetyNotes}</p>}
                {selected.ownerPresentRequired && <p>• {t.items.ownerPresent}</p>}
              </div>
            )}

            {/* Booking form */}
            <div className="border-t border-[#D4DFDC] pt-3 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-xs text-[#4A5B57]">{t.requests.neededFrom}</span>
                  <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="mt-1 w-full touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm" />
                </label>
                <label className="block">
                  <span className="text-xs text-[#4A5B57]">{t.requests.neededUntil}</span>
                  <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="mt-1 w-full touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm" />
                </label>
              </div>

              {!firstLoanAck && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#E6F2EE] text-xs cursor-pointer">
                  <input type="checkbox" checked={ackFirst} onChange={(e) => setAckFirst(e.target.checked)} className="mt-0.5 w-4 h-4" />
                  <span><strong>{t.disclaimer.firstLoanTitle}:</strong> {t.disclaimer.firstLoanBody}</span>
                </label>
              )}

              {selected.riskTier === 'high' && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FEF3C7] text-xs cursor-pointer">
                  <input type="checkbox" checked={ackRisk} onChange={(e) => setAckRisk(e.target.checked)} className="mt-0.5 w-4 h-4" />
                  <span>I have read the safety note and agree to handle this item carefully at my own risk.</span>
                </label>
              )}

              {error && <p className="text-xs text-[#9F1239] bg-[#FFF1F2] p-2.5 rounded-xl">{error}</p>}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleBook}
                  className="flex-1 touch-target rounded-xl bg-[#165B4C] text-white font-semibold text-sm"
                >
                  {t.items.requestBorrow}
                </button>
                <button
                  type="button"
                  onClick={generateItemIcal}
                  className="touch-target px-3 rounded-xl border border-[#D6D0C4] text-xs flex items-center gap-1"
                  title="Copy iCal feed URL"
                >
                  <Calendar className="w-4 h-4" />
                  .ics
                </button>
              </div>
            </div>

            {selectedQr && (
              <div className="flex items-center gap-3 pt-2 border-t border-[#D4DFDC]">
                <div className="w-24 h-24 shrink-0" dangerouslySetInnerHTML={{ __html: selectedQr }} />
                <div className="text-xs text-[#4A5B57]">
                  <div className="font-semibold text-[#14201E]">{selected.assetCode}</div>
                  <p>Scan inside your circle to open this item for handover & return checks.</p>
                </div>
              </div>
            )}

            {selected.isAssociationShelf && (
              <div className="pt-3 border-t border-[#D4DFDC] space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#4A5B57]">{t.items.maintenanceLog}</h3>
                {maintLogs.length === 0 ? (
                  <p className="text-xs text-[#4A5B57]">No maintenance logs yet.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {maintLogs.map((ml) => (
                      <li key={ml.id} className="p-2 rounded-lg bg-[#F1F5F4]">
                        <span className="font-semibold capitalize">{ml.entry_type}:</span> {ml.note} {ml.cost_note && `(${ml.cost_note})`}
                      </li>
                    ))}
                  </ul>
                )}
                {canManageShelf && (
                  <div className="flex gap-2">
                    <select value={mntType} onChange={(e) => setMntType(e.target.value as typeof mntType)} className="touch-target px-2 rounded-xl border border-[#D6D0C4] text-xs">
                      <option value="inspection">Inspection</option>
                      <option value="repair">Repair</option>
                      <option value="cleaning">Cleaning</option>
                    </select>
                    <input value={mntNote} onChange={(e) => setMntNote(e.target.value)} placeholder="Add log note..." className="flex-1 touch-target px-2.5 rounded-xl border border-[#D6D0C4] text-xs" />
                    <button type="button" onClick={handleAddMaint} className="touch-target px-3 rounded-xl bg-[#14201E] text-white text-xs font-semibold">
                      Add
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add Item Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form onSubmit={handleAddItem} className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl max-h-[90vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{t.items.addItem}</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="touch-target w-12 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <label className="block">
              <span className="text-xs text-[#4A5B57]">{t.items.nameEn}</span>
              <input required value={nameEn} onChange={(e) => setNameEn(e.target.value)} placeholder="e.g. Electric Drill" className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm" />
            </label>
            {duplicates.length > 0 && (
              <div className="p-2.5 rounded-xl bg-[#FEF3C7] text-xs text-amber-900">
                <strong>{t.items.duplicateHint}</strong> {duplicates.map((d) => d.nameEn).join(', ')}
              </div>
            )}
            <label className="block">
              <span className="text-xs text-[#4A5B57]">{t.items.nameTa}</span>
              <input value={nameTa} onChange={(e) => setNameTa(e.target.value)} placeholder="எ.கா. துளையிடும் இயந்திரம்" className="mt-1 w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs text-[#4A5B57]">{t.items.category}</span>
                <select value={addCat} onChange={(e) => setAddCat(e.target.value as ItemCategory)} className="mt-1 w-full touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm">
                  {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{t.categories[c]}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-[#4A5B57]">{t.items.photoLabel}</span>
                <div className="mt-1 relative">
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoUpload} className="hidden" id="item-photo-input" />
                  <label htmlFor="item-photo-input" className="touch-target px-3 rounded-xl border border-dashed border-[#165B4C] text-[#165B4C] text-xs font-medium flex items-center justify-center gap-1 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> {photoUrl ? 'Uploaded ✓' : 'Photo'}
                  </label>
                </div>
              </label>
            </div>
            <textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t.items.description} className="w-full p-2.5 rounded-xl border border-[#D6D0C4] text-sm" />
            <input value={accessories} onChange={(e) => setAccessories(e.target.value)} placeholder={t.items.accessories} className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm" />
            <input value={safetyNotes} onChange={(e) => setSafetyNotes(e.target.value)} placeholder={t.items.safetyNotes} className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm" />
            <input value={feeNote} onChange={(e) => setFeeNote(e.target.value)} placeholder={t.items.feeNote} className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-xs" />
            {canManageShelf && (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={isShelfAdd} onChange={(e) => setIsShelfAdd(e.target.checked)} className="w-4 h-4" />
                Add to community {t.items.associationShelf}
              </label>
            )}
            {error && <p className="text-xs text-[#9F1239]">{error}</p>}
            <button type="submit" className="w-full touch-target rounded-xl bg-[#165B4C] text-white font-semibold text-sm">{t.common.save}</button>
          </form>
        </div>
      )}

      {/* Bulk CSV Modal */}
      {showBulk && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{t.items.bulkAdd}</h2>
              <button type="button" onClick={() => setShowBulk(false)} className="touch-target w-12 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-[#4A5B57]">Format: <code>nameEn,nameTa,category,condition,notes</code></p>
            <textarea rows={6} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="w-full p-2.5 rounded-xl border border-[#D6D0C4] text-xs font-mono" />
            <button type="button" onClick={handleBulkAdd} className="w-full touch-target rounded-xl bg-[#165B4C] text-white font-semibold text-sm">{t.common.submit}</button>
          </div>
        </div>
      )}

      {/* Printable QR Labels Sheet */}
      {showLabels && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between no-print">
              <h2 className="text-lg font-bold">{t.items.associationShelf} — QR Labels</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => window.print()} className="touch-target px-3 rounded-xl bg-[#165B4C] text-white text-xs font-semibold flex items-center gap-1">
                  <Printer className="w-4 h-4" /> Print
                </button>
                <button type="button" onClick={() => setShowLabels(false)} className="touch-target w-12 flex items-center justify-center"><X className="w-5 h-5" /></button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {labels.map((lb) => (
                <div key={lb.id} className="border border-[#D4DFDC] rounded-xl p-3 flex flex-col items-center text-center">
                  <div className="w-24 h-24" dangerouslySetInnerHTML={{ __html: lb.qrSvg }} />
                  <div className="text-xs font-mono font-bold mt-1">{lb.assetCode}</div>
                  <div className="text-[11px] font-semibold leading-tight mt-0.5">{lb.nameEn}</div>
                  <div className="text-[10px] text-[#4A5B57]">{lb.nameTa}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
