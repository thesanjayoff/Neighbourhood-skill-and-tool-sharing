import { useEffect, useState } from 'react';
import {
  Mic,
  Plus,
  MessageCircle,
  Clock,
  Phone,
  CheckCircle2,
  AlertTriangle,
  Heart,
  X,
  Moon,
} from 'lucide-react';
import type { Locale } from '../../shared/config';
import { getDict } from '../../shared/i18n';
import type { LoanRecord, RequestRecord } from '../../shared/types';
import { apiFetch, fileToCompressedDataUrl } from '../lib/api';

interface ReminderItem {
  loanId: string;
  title: string;
  dueDate: string;
  borrowerName: string;
  status: string;
  escalationLevel: number;
  canSnooze: boolean;
  snoozeCount: number;
  whatsappLink: string;
  smsLink: string;
}

interface RequestsTabProps {
  circleId: string;
  userId: string;
  locale: Locale;
  onOpenVoice: () => void;
}

export function RequestsTab({ circleId, userId, locale, onOpenVoice }: RequestsTabProps) {
  const t = getDict(locale);
  const [requests, setRequests] = useState<RequestRecord[]>([]);
  const [loans, setLoans] = useState<LoanRecord[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [quietActive, setQuietActive] = useState(false);
  const [showPost, setShowPost] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10));
  const [until, setUntil] = useState(new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  // Handover / return modal
  const [actionLoan, setActionLoan] = useState<{ loan: LoanRecord; mode: 'handover' | 'return' } | null>(null);
  const [condText, setCondText] = useState('Clean and in good working order');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  // Issue modal
  const [issueLoan, setIssueLoan] = useState<LoanRecord | null>(null);
  const [issueType, setIssueType] = useState<'damage' | 'delay' | 'loss' | 'misunderstanding'>('delay');
  const [issueSummary, setIssueSummary] = useState('');

  async function loadAll() {
    try {
      const [rRes, lRes, remRes] = await Promise.all([
        apiFetch<{ requests: RequestRecord[] }>(`/api/circles/${circleId}/requests`),
        apiFetch<{ loans: LoanRecord[] }>(`/api/circles/${circleId}/loans`),
        apiFetch<{ items: ReminderItem[]; quietHoursActiveNow: boolean }>(`/api/circles/${circleId}/reminders`),
      ]);
      setRequests(rRes.requests);
      setLoans(lRes.loans);
      setReminders(remRes.items);
      setQuietActive(remRes.quietHoursActiveNow);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circleId]);

  async function postRequest(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ whatsappLink: string }>(`/api/circles/${circleId}/requests`, {
        method: 'POST',
        body: { queryText, neededFrom: from, neededUntil: until },
      });
      setShareLink(res.whatsappLink);
      setQueryText('');
      setShowPost(false);
      setMsg('Request posted to circle board!');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function decideLoan(loanId: string, action: 'accept' | 'decline' | 'cancel') {
    const reason = action === 'decline' ? 'Not available on these dates' : undefined;
    try {
      await apiFetch(`/api/circles/${circleId}/loans/${loanId}/decision`, {
        method: 'PATCH',
        body: { action, reason },
      });
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function submitHandoverOrReturn() {
    if (!actionLoan) return;
    try {
      await apiFetch(`/api/circles/${circleId}/loans/${actionLoan.loan.id}/${actionLoan.mode}`, {
        method: 'POST',
        body: { condition: condText, checklist: [], photoUrl },
      });
      setActionLoan(null);
      setPhotoUrl(null);
      setMsg(actionLoan.mode === 'handover' ? 'Handover recorded.' : 'Return recorded.');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function snooze(loanId: string) {
    try {
      await apiFetch(`/api/circles/${circleId}/reminders/${loanId}/snooze`, { method: 'POST', body: { days: 1 } });
      setMsg('Reminder snoozed for 1 day.');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function sendThanks(loanId: string) {
    try {
      await apiFetch(`/api/circles/${circleId}/loans/${loanId}/thanks`, {
        method: 'POST',
        body: { note: locale === 'ta' ? 'மிக்க நன்றி, மிகவும் உதவியாக இருந்தது!' : 'Thank you, worked well!', workedWell: true },
      });
      setMsg('Private thank-you sent.');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function submitIssue(e: React.FormEvent) {
    e.preventDefault();
    if (!issueLoan) return;
    try {
      await apiFetch(`/api/circles/${circleId}/issues`, {
        method: 'POST',
        body: { loanId: issueLoan.id, type: issueType, summary: issueSummary, proposedFix: 'none' },
      });
      setIssueLoan(null);
      setIssueSummary('');
      setMsg('Neutral issue record opened privately under Circle tab.');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function uploadActionPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await fileToCompressedDataUrl(file);
    const res = await apiFetch<{ url: string }>('/api/uploads', { method: 'POST', body: { dataUrl } });
    setPhotoUrl(res.url);
  }

  return (
    <div className="space-y-5">
      {/* Quick request CTA bar */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setShowPost(true)}
          className="touch-target px-3 rounded-2xl bg-[#165B4C] text-white font-semibold text-sm flex items-center justify-center gap-2"
        >
          <Plus className="w-4 h-4" />
          {t.requests.newRequest}
        </button>
        <button
          type="button"
          onClick={onOpenVoice}
          className="touch-target px-3 rounded-2xl bg-[#E6F2EE] text-[#165B4C] border border-[#165B4C]/30 font-semibold text-sm flex items-center justify-center gap-2"
        >
          <Mic className="w-4 h-4" />
          {t.requests.voiceRequest}
        </button>
      </div>

      {msg && <div className="p-3 rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-medium">{msg}</div>}
      {error && <div className="p-3 rounded-xl bg-[#FFF1F2] text-[#9F1239] text-xs">{error}</div>}
      {shareLink && (
        <a
          href={shareLink}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 touch-target rounded-xl bg-[#165B4C]/10 text-[#165B4C] font-semibold text-xs border border-[#165B4C]/30"
        >
          <MessageCircle className="w-4 h-4" />
          {t.requests.shareWhatsapp}
        </a>
      )}

      {/* Return reminders strip */}
      {reminders.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#B45309]" />
              Reminders ({reminders.length})
            </h2>
            {quietActive && (
              <span className="text-[11px] text-[#4A5B57] flex items-center gap-1">
                <Moon className="w-3.5 h-3.5" /> Quiet hours active
              </span>
            )}
          </div>
          {reminders.map((rem) => (
            <div key={rem.loanId} className="bg-[#FEF3C7] border border-amber-300 rounded-2xl p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm text-amber-950">{rem.title}</span>
                <span className="text-[11px] font-semibold text-amber-900">Due {rem.dueDate}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={rem.whatsappLink} target="_blank" rel="noopener noreferrer" className="px-3 py-2 rounded-xl bg-white border border-amber-300 text-xs font-semibold text-[#165B4C] flex items-center gap-1">
                  <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                </a>
                <a href={rem.smsLink} className="px-3 py-2 rounded-xl bg-white border border-amber-300 text-xs font-semibold text-[#14201E]">
                  SMS
                </a>
                {rem.canSnooze && (
                  <button type="button" onClick={() => snooze(rem.loanId)} className="px-3 py-2 rounded-xl bg-white border border-amber-300 text-xs font-medium">
                    {t.requests.snooze} ({rem.snoozeCount}/3)
                  </button>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Loans & Handover */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold">{t.requests.myLoans} & {t.requests.incoming}</h2>
        {loans.length === 0 ? (
          <p className="text-xs text-[#4A5B57]">No active loans yet.</p>
        ) : (
          loans.map((ln) => {
            const isBorrower = ln.borrowerId === userId;
            return (
              <div key={ln.id} className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm">{locale === 'ta' && ln.itemNameTa ? ln.itemNameTa : ln.itemNameEn}</h3>
                    <p className="text-xs text-[#4A5B57]">
                      {ln.startDate} → {ln.dueDate} · {isBorrower ? `From ${ln.ownerName} (${ln.ownerFlat})` : `To ${ln.borrowerName} (${ln.borrowerFlat})`}
                    </p>
                  </div>
                  <span className="px-2 py-1 rounded-lg text-[10px] font-bold bg-[#F1F5F4] text-[#14201E]">
                    {t.requests.status[ln.status]}
                  </span>
                </div>

                {/* Contact phone revealed ONLY while accepted/active */}
                {ln.contactPhoneVisible && (
                  <div className="flex items-center gap-1.5 text-xs text-[#165B4C] bg-[#E6F2EE] px-2.5 py-1.5 rounded-lg">
                    <Phone className="w-3.5 h-3.5" />
                    <span>{ln.contactPhoneVisible}</span>
                    <span className="text-[10px] text-[#4A5B57] ml-auto">(Hidden after return)</span>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {ln.status === 'requested' && !isBorrower && (
                    <>
                      <button type="button" onClick={() => decideLoan(ln.id, 'accept')} className="px-3 py-2 rounded-xl bg-[#165B4C] text-white text-xs font-semibold">{t.requests.accept}</button>
                      <button type="button" onClick={() => decideLoan(ln.id, 'decline')} className="px-3 py-2 rounded-xl border border-[#D6D0C4] text-xs">{t.requests.decline}</button>
                    </>
                  )}
                  {['accepted', 'handed_over'].includes(ln.status) && (
                    <button
                      type="button"
                      onClick={() => { setActionLoan({ loan: ln, mode: 'handover' }); setCondText('Clean, accessories checked'); }}
                      className="px-3 py-2 rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-semibold flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> {t.requests.handover}
                    </button>
                  )}
                  {['handed_over', 'overdue', 'return_pending'].includes(ln.status) && (
                    <button
                      type="button"
                      onClick={() => { setActionLoan({ loan: ln, mode: 'return' }); setCondText('Returned clean and intact'); }}
                      className="px-3 py-2 rounded-xl bg-[#165B4C] text-white text-xs font-semibold"
                    >
                      {t.requests.returnItem}
                    </button>
                  )}
                  {ln.status === 'returned' && !ln.thankYouNote && (
                    <button type="button" onClick={() => sendThanks(ln.id)} className="px-3 py-2 rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-semibold flex items-center gap-1">
                      <Heart className="w-3.5 h-3.5" /> {t.requests.thankYou}
                    </button>
                  )}
                  {['handed_over', 'overdue', 'return_pending', 'returned'].includes(ln.status) && (
                    <button type="button" onClick={() => setIssueLoan(ln)} className="px-3 py-2 rounded-xl bg-[#FFF1F2] text-[#9F1239] text-xs font-medium flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" /> {t.requests.raiseIssue}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Open Request Board */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold">Circle Request Board</h2>
        {requests.map((r) => (
          <div key={r.id} className="bg-white border border-[#D4DFDC] rounded-2xl p-3.5 flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold text-sm">{r.queryText}</p>
              <p className="text-xs text-[#4A5B57] mt-0.5">
                {r.requesterName} ({r.requesterFlat}) · {r.neededFrom} → {r.neededUntil}
                {r.viaVoice && ` · Voice (${r.voiceProvider || 'offline'})`}
              </p>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-[#F1F5F4] text-[10px] font-bold uppercase text-[#4A5B57]">{r.status}</span>
          </div>
        ))}
      </section>

      {/* Post Request Modal */}
      {showPost && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form onSubmit={postRequest} className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{t.requests.newRequest}</h2>
              <button type="button" onClick={() => setShowPost(false)} className="touch-target w-12 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <input required value={queryText} onChange={(e) => setQueryText(e.target.value)} placeholder="I need a drill Saturday 9 to 11" className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm" />
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm" />
              <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className="touch-target px-2 rounded-xl border border-[#D6D0C4] text-sm" />
            </div>
            <button type="submit" className="w-full touch-target rounded-xl bg-[#165B4C] text-white font-semibold text-sm">{t.requests.broadcast}</button>
          </form>
        </div>
      )}

      {/* Handover / Return Modal */}
      {actionLoan && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{actionLoan.mode === 'handover' ? t.requests.handover : t.requests.returnItem}</h2>
              <button type="button" onClick={() => setActionLoan(null)} className="touch-target w-12 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-[#4A5B57]">Neutral record only: facts & timestamp confirmed by both parties.</p>
            <textarea rows={2} value={condText} onChange={(e) => setCondText(e.target.value)} className="w-full p-2.5 rounded-xl border border-[#D6D0C4] text-sm" />
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={uploadActionPhoto} className="text-xs" />
            <button type="button" onClick={submitHandoverOrReturn} className="w-full touch-target rounded-xl bg-[#165B4C] text-white font-semibold text-sm">
              {t.common.confirm}
            </button>
          </div>
        </div>
      )}

      {/* Neutral Issue Modal */}
      {issueLoan && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form onSubmit={submitIssue} className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{t.issues.title}</h2>
              <button type="button" onClick={() => setIssueLoan(null)} className="touch-target w-12 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-[#4A5B57]">{t.issues.subtitle}</p>
            <select value={issueType} onChange={(e) => setIssueType(e.target.value as typeof issueType)} className="w-full touch-target px-3 rounded-xl border border-[#D6D0C4] text-sm">
              {(['damage', 'delay', 'loss', 'misunderstanding'] as const).map((ty) => <option key={ty} value={ty}>{t.issues.types[ty]}</option>)}
            </select>
            <textarea required rows={3} value={issueSummary} onChange={(e) => setIssueSummary(e.target.value)} placeholder="Describe facts neutrally..." className="w-full p-2.5 rounded-xl border border-[#D6D0C4] text-sm" />
            <button type="submit" className="w-full touch-target rounded-xl bg-[#165B4C] text-white font-semibold text-sm">{t.common.submit}</button>
          </form>
        </div>
      )}
    </div>
  );
}
