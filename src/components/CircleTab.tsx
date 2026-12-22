import { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Download,
  Trash2,
  QrCode,
  BarChart3,
  Calendar,
  LogOut,
  Users,
  Sparkles,
  Scale,
  BookOpen,
  FileSpreadsheet,
} from 'lucide-react';
import type { Locale, MemberRole } from '../../shared/config';
import { getDict } from '../../shared/i18n';
import { apiFetch, setStoredToken } from '../lib/api';

interface CircleTabProps {
  circleId: string;
  circleName: string;
  role: MemberRole;
  locale: Locale;
  rulesEn: string;
  rulesTa: string;
  aiEnabled: boolean;
  onSignedOut: () => void;
  onRefreshCircles: () => void;
}

export function CircleTab({
  circleId,
  circleName,
  role,
  locale,
  rulesEn,
  rulesTa,
  aiEnabled,
  onSignedOut,
  onRefreshCircles,
}: CircleTabProps) {
  const t = getDict(locale);
  const isAdmin = role === 'admin' || role === 'co_admin';
  const [section, setSection] = useState<'overview' | 'members' | 'issues' | 'admin' | 'privacy'>('overview');
  const [members, setMembers] = useState<Array<{ id: string; display_name: string; flat_number: string; role: string; status: string; flat_verified: number }>>([]);
  const [invites, setInvites] = useState<Array<{ id: string; code: string; expiresAt: string; usesCount: number; maxUses: number; revokedAt: string | null; qrSvg: string | null }>>([]);
  const [issues, setIssues] = useState<Array<{ id: string; itemName: string; type: string; summary: string; status: string; proposedFix: string; mediationRequested: boolean; messages: Array<{ id: string; author_name: string; body: string }> }>>([]);
  const [dashboard, setDashboard] = useState<{ stats: Record<string, number>; mostRequestedMissing: Array<{ query: string; count: number }> } | null>(null);
  const [pilot, setPilot] = useState<{ baselineWhatsApp: Record<string, unknown> | null; liveMetrics: Record<string, number> } | null>(null);
  const [digest, setDigest] = useState<{ remindersSummary: string; newItems: unknown[]; openRequests: unknown[] } | null>(null);
  const [reciprocity, setReciprocity] = useState<{ itemsListed: number; lentCount: number; borrowedCount: number; gentleNote: string } | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; action: string; summary: string; created_at: string }>>([]);
  const [icalUrl, setIcalUrl] = useState('');
  const [aiInput, setAiInput] = useState('');
  const [aiOutput, setAiOutput] = useState('');
  const [aiMinimized, setAiMinimized] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    apiFetch<{ remindersSummary: string; newItems: unknown[]; openRequests: unknown[] }>(`/api/circles/${circleId}/digest`).then(setDigest).catch(() => {});
    apiFetch<{ itemsListed: number; lentCount: number; borrowedCount: number; gentleNote: string }>(`/api/circles/${circleId}/my-reciprocity`).then(setReciprocity).catch(() => {});
  }, [circleId]);

  useEffect(() => {
    if (section === 'members') {
      apiFetch<{ members: typeof members }>(`/api/circles/${circleId}/members`).then((r) => setMembers(r.members)).catch(() => {});
      if (isAdmin) {
        apiFetch<{ invites: typeof invites }>(`/api/circles/${circleId}/invites`).then((r) => setInvites(r.invites)).catch(() => {});
      }
    } else if (section === 'issues') {
      apiFetch<{ issues: typeof issues }>(`/api/circles/${circleId}/issues`).then((r) => setIssues(r.issues)).catch(() => {});
    } else if (section === 'admin' && isAdmin) {
      apiFetch<typeof dashboard>(`/api/circles/${circleId}/dashboard`).then(setDashboard).catch(() => {});
      apiFetch<typeof pilot>(`/api/circles/${circleId}/pilot`).then(setPilot).catch(() => {});
      apiFetch<{ logs: typeof auditLogs }>(`/api/circles/${circleId}/audit`).then((r) => setAuditLogs(r.logs)).catch(() => {});
    }
  }, [section, circleId, isAdmin]);

  async function genInvite() {
    await apiFetch(`/api/circles/${circleId}/invites`, { method: 'POST', body: { expiresInDays: 14, maxUses: 20 } });
    const r = await apiFetch<{ invites: typeof invites }>(`/api/circles/${circleId}/invites`);
    setInvites(r.invites);
  }

  async function revokeInvite(id: string) {
    await apiFetch(`/api/circles/${circleId}/invites/${id}`, { method: 'DELETE' });
    const r = await apiFetch<{ invites: typeof invites }>(`/api/circles/${circleId}/invites`);
    setInvites(r.invites);
  }

  async function verifyMember(memberId: string) {
    await apiFetch(`/api/circles/${circleId}/members/${memberId}`, { method: 'PATCH', body: { status: 'active', flatVerified: true } });
    const r = await apiFetch<{ members: typeof members }>(`/api/circles/${circleId}/members`);
    setMembers(r.members);
  }

  async function requestMediation(issueId: string) {
    await apiFetch(`/api/circles/${circleId}/issues/${issueId}`, { method: 'PATCH', body: { mediationRequested: true } });
    const r = await apiFetch<{ issues: typeof issues }>(`/api/circles/${circleId}/issues`);
    setIssues(r.issues);
  }

  async function resolveIssue(issueId: string) {
    await apiFetch(`/api/circles/${circleId}/issues/${issueId}`, { method: 'PATCH', body: { status: 'resolved', resolutionNote: 'Mutually resolved.' } });
    const r = await apiFetch<{ issues: typeof issues }>(`/api/circles/${circleId}/issues`);
    setIssues(r.issues);
  }

  async function genMyIcal() {
    const res = await apiFetch<{ feedUrl: string }>('/api/calendar/me/token', { method: 'POST' });
    setIcalUrl(res.feedUrl);
  }

  async function exportMyData() {
    const data = await apiFetch('/api/auth/me/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pagirvu-nanbar-my-data.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function deleteAccount() {
    if (!window.confirm(t.privacy.deleteConfirm)) return;
    await apiFetch('/api/auth/me', { method: 'DELETE' });
    setStoredToken(null);
    onSignedOut();
  }

  async function leaveCircle() {
    if (!window.confirm(t.circles.leaveConfirm)) return;
    await apiFetch(`/api/circles/${circleId}/leave`, { method: 'POST' });
    onRefreshCircles();
  }

  async function logout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setStoredToken(null);
    onSignedOut();
  }

  async function toggleAi(enabled: boolean) {
    await apiFetch(`/api/circles/${circleId}/ai/settings`, {
      method: 'PATCH',
      body: { enabled, provider: enabled ? 'deterministic_local' : 'off' },
    });
    setMsg(`AI helper ${enabled ? 'enabled (local mode)' : 'disabled'}.`);
    onRefreshCircles();
  }

  async function runAiDraft() {
    const res = await apiFetch<{ suggestion: string; minimizedInput: string; warning: string }>(`/api/circles/${circleId}/ai/assist`, {
      method: 'POST',
      body: { task: 'draft_polite_message', text: aiInput, targetLang: locale },
    });
    setAiMinimized(res.minimizedInput);
    setAiOutput(res.suggestion || res.warning);
  }

  return (
    <div className="space-y-4">
      {/* Sub-navigation pills */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {(
          [
            ['overview', 'Rules', BookOpen],
            ['members', t.circles.members, Users],
            ['issues', 'Issues', Scale],
            ...(isAdmin ? ([['admin', 'Admin & Pilot', BarChart3]] as const) : []),
            ['privacy', 'DPDP Privacy', ShieldCheck],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSection(id as typeof section)}
            className={`touch-target px-3 rounded-full text-xs font-semibold shrink-0 flex items-center gap-1 border ${
              section === id ? 'bg-[#165B4C] text-white border-[#165B4C]' : 'bg-white border-[#D4DFDC]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {msg && <div className="p-3 rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-medium">{msg}</div>}

      {section === 'overview' && (
        <div className="space-y-3">
          <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-2">
            <h2 className="font-bold text-sm">{circleName} — {t.circles.rules}</h2>
            <p className="text-xs text-[#14201E] whitespace-pre-line leading-relaxed">
              {locale === 'ta' ? rulesTa : rulesEn}
            </p>
          </div>

          {reciprocity && (
            <div className="bg-[#E6F2EE] border border-[#165B4C]/20 rounded-2xl p-4 text-xs space-y-1">
              <div className="font-bold text-[#165B4C]">Private reciprocity (only you see this)</div>
              <div>Listed: {reciprocity.itemsListed} · Lent: {reciprocity.lentCount} · Borrowed: {reciprocity.borrowedCount}</div>
              <p className="text-[#4A5B57]">{reciprocity.gentleNote}</p>
            </div>
          )}

          {digest && (
            <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 text-xs space-y-1.5">
              <div className="font-bold">{t.admin.digest}</div>
              <p>{digest.remindersSummary}</p>
              <p className="text-[#4A5B57]">New items this week: {digest.newItems.length} · Open requests you can help with: {digest.openRequests.length}</p>
            </div>
          )}

          <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold flex items-center gap-1.5"><Calendar className="w-4 h-4 text-[#165B4C]" /> {t.admin.icalFeed}</span>
              <button type="button" onClick={genMyIcal} className="px-3 py-2 rounded-xl bg-[#F1F5F4] text-xs font-semibold">Generate .ics</button>
            </div>
            {icalUrl && <p className="text-[11px] font-mono break-all bg-[#F1F5F4] p-2 rounded-lg">{icalUrl}</p>}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={leaveCircle} className="touch-target rounded-xl border border-rose-200 bg-[#FFF1F2] text-[#9F1239] text-xs font-semibold">
              {t.circles.leaveCircle}
            </button>
            <button type="button" onClick={logout} className="touch-target rounded-xl border border-[#D4DFDC] bg-white text-xs font-semibold flex items-center justify-center gap-1">
              <LogOut className="w-3.5 h-3.5" /> {t.auth.signOut}
            </button>
          </div>
        </div>
      )}

      {section === 'members' && (
        <div className="space-y-3">
          {isAdmin && (
            <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold flex items-center gap-1.5"><QrCode className="w-4 h-4" /> {t.circles.invite}</h3>
                <button type="button" onClick={genInvite} className="px-3 py-2 rounded-xl bg-[#165B4C] text-white text-xs font-semibold">{t.circles.generateInvite}</button>
              </div>
              {invites.filter((i) => !i.revokedAt).slice(0, 3).map((inv) => (
                <div key={inv.id} className="p-3 rounded-xl bg-[#F1F5F4] flex items-center gap-3">
                  {inv.qrSvg && <div className="w-16 h-16 shrink-0 bg-white p-1 rounded-lg" dangerouslySetInnerHTML={{ __html: inv.qrSvg }} />}
                  <div className="text-xs flex-1 min-w-0">
                    <div className="font-mono font-bold text-sm">{inv.code}</div>
                    <div className="text-[#4A5B57]">Uses: {inv.usesCount}/{inv.maxUses}</div>
                  </div>
                  <button type="button" onClick={() => revokeInvite(inv.id)} className="px-2.5 py-1.5 rounded-lg bg-[#FFF1F2] text-[#9F1239] text-xs font-medium">{t.circles.revokeInvite}</button>
                </div>
              ))}
            </div>
          )}

          <div className="bg-white border border-[#D4DFDC] rounded-2xl divide-y divide-[#F0ECE4]">
            {members.map((m) => (
              <div key={m.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold">{m.display_name} <span className="font-normal text-[#4A5B57]">({m.flat_number})</span></div>
                  <div className="text-[#4A5B57] capitalize">{m.role} · {m.flat_verified ? 'Verified' : 'Unverified'}</div>
                </div>
                {isAdmin && (m.status === 'pending' || !m.flat_verified) && (
                  <button type="button" onClick={() => verifyMember(m.id)} className="px-2.5 py-1.5 rounded-lg bg-[#E6F2EE] text-[#165B4C] font-semibold">
                    {m.status === 'pending' ? t.circles.approve : 'Verify'}
                  </button>
                )}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[#4A5B57] text-center">Phone numbers are never listed in the member directory.</p>
        </div>
      )}

      {section === 'issues' && (
        <div className="space-y-3">
          <p className="text-xs text-[#4A5B57] bg-white border border-[#D4DFDC] p-3 rounded-xl">{t.issues.subtitle}</p>
          {issues.length === 0 ? (
            <p className="text-sm text-[#4A5B57] text-center py-6">No private issues involving you.</p>
          ) : (
            issues.map((iss) => (
              <div key={iss.id} className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-2">
                <div className="flex justify-between gap-2">
                  <div className="font-bold text-sm">{iss.itemName} · {iss.type}</div>
                  <span className="px-2 py-0.5 rounded-md bg-[#F1F5F4] text-[10px] font-bold uppercase">{iss.status}</span>
                </div>
                <p className="text-xs">{iss.summary}</p>
                {iss.messages.length > 0 && (
                  <div className="bg-[#F1F5F4] p-2.5 rounded-xl space-y-1 text-xs">
                    {iss.messages.map((m) => (
                      <div key={m.id}><strong>{m.author_name}:</strong> {m.body}</div>
                    ))}
                  </div>
                )}
                {iss.status !== 'resolved' && (
                  <div className="flex gap-2">
                    {!iss.mediationRequested && (
                      <button type="button" onClick={() => requestMediation(iss.id)} className="px-3 py-2 rounded-xl border border-[#D6D0C4] text-xs">{t.issues.askMediation}</button>
                    )}
                    <button type="button" onClick={() => resolveIssue(iss.id)} className="px-3 py-2 rounded-xl bg-[#165B4C] text-white text-xs font-semibold">{t.issues.markResolved}</button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {section === 'admin' && isAdmin && (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-[#E6F2EE] text-[#165B4C] text-xs font-medium">{t.admin.noRankings}</div>
          {dashboard && (
            <div className="grid grid-cols-2 gap-2.5">
              {[
                [t.admin.itemsShared, dashboard.stats.itemsShared],
                [t.admin.loansPerMonth, dashboard.stats.loansPerMonth],
                [t.admin.onTimeRate, `${dashboard.stats.onTimeReturnRate}%`],
                [t.admin.openIssues, dashboard.stats.openIssues],
              ].map(([label, val]) => (
                <div key={String(label)} className="bg-white border border-[#D4DFDC] rounded-2xl p-3.5">
                  <div className="text-2xl font-bold text-[#165B4C]">{String(val)}</div>
                  <div className="text-xs text-[#4A5B57] mt-0.5">{String(label)}</div>
                </div>
              ))}
            </div>
          )}

          {dashboard && dashboard.mostRequestedMissing.length > 0 && (
            <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-2">
              <h3 className="text-xs font-bold">{t.admin.mostRequested}</h3>
              <ul className="space-y-1 text-xs">
                {dashboard.mostRequestedMissing.map((mr) => (
                  <li key={mr.query} className="flex justify-between">
                    <span>{mr.query}</span>
                    <span className="font-semibold text-[#B45309]">{mr.count} req</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {pilot && (
            <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-bold">{t.admin.pilotTitle}</h3>
                <a href={`/api/circles/${circleId}/pilot/export.csv`} className="text-[#165B4C] font-semibold flex items-center gap-1">
                  <FileSpreadsheet className="w-3.5 h-3.5" /> CSV
                </a>
              </div>
              <p>Active members: {pilot.liveMetrics.membersJoined} · Fulfil rate: {pilot.liveMetrics.fulfilRate}% · Repeat borrowers: {pilot.liveMetrics.repeatBorrowers}</p>
            </div>
          )}

          {/* Optional AI helper toggle (off by default!) */}
          <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-[#B45309]" /> {t.admin.aiHelper}</span>
              <button type="button" onClick={() => toggleAi(!aiEnabled)} className={`px-3 py-1.5 rounded-lg font-semibold ${aiEnabled ? 'bg-[#165B4C] text-white' : 'bg-[#F1F5F4] text-[#14201E]'}`}>
                {aiEnabled ? 'ON (Local)' : 'OFF'}
              </button>
            </div>
            {aiEnabled && (
              <div className="space-y-2">
                <input value={aiInput} onChange={(e) => setAiInput(e.target.value)} placeholder="Topic for polite message draft..." className="w-full touch-target px-2.5 rounded-xl border border-[#D6D0C4]" />
                <button type="button" onClick={runAiDraft} className="px-3 py-2 rounded-xl bg-[#165B4C] text-white font-semibold">Draft politely</button>
                {aiMinimized && <p className="text-[10px] font-mono bg-[#F1F5F4] p-2 rounded-lg whitespace-pre-wrap">{aiMinimized}</p>}
                {aiOutput && <p className="p-2 rounded-lg bg-[#E6F2EE]">{aiOutput}</p>}
              </div>
            )}
          </div>

          <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-1.5">
            <h3 className="text-xs font-bold">{t.admin.auditLog}</h3>
            <ul className="space-y-1 text-[11px] text-[#4A5B57] max-h-40 overflow-y-auto">
              {auditLogs.slice(0, 12).map((l) => (
                <li key={l.id}><span className="font-mono">{l.created_at.slice(0, 10)}</span> · {l.summary}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {section === 'privacy' && (
        <div className="space-y-3">
          <div className="bg-white border border-[#D4DFDC] rounded-2xl p-4 space-y-2">
            <h2 className="font-bold text-sm">{t.privacy.title}</h2>
            <p className="text-xs text-[#4A5B57]">{t.privacy.subtitle}</p>
            <ul className="list-disc pl-5 space-y-1 text-xs text-[#14201E]">
              {t.privacy.points.map((pt, i) => <li key={i}>{pt}</li>)}
            </ul>
          </div>
          <button type="button" onClick={exportMyData} className="w-full touch-target rounded-xl bg-[#E6F2EE] text-[#165B4C] font-semibold text-sm flex items-center justify-center gap-2">
            <Download className="w-4 h-4" /> {t.privacy.exportData}
          </button>
          <button type="button" onClick={deleteAccount} className="w-full touch-target rounded-xl bg-[#FFF1F2] border border-rose-200 text-[#9F1239] font-semibold text-sm flex items-center justify-center gap-2">
            <Trash2 className="w-4 h-4" /> {t.privacy.deleteAccount}
          </button>
        </div>
      )}
    </div>
  );
}
