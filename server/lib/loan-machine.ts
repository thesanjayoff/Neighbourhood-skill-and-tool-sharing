import type { LoanStatus } from '../../shared/config.js';
import type { Locale } from '../../shared/config.js';
import { APP_CONFIG } from '../../shared/config.js';

/** Valid transitions for the neutral loan state machine. */
export const ALLOWED_LOAN_TRANSITIONS: Record<LoanStatus, LoanStatus[]> = {
  requested: ['accepted', 'declined', 'cancelled'],
  accepted: ['handed_over', 'cancelled', 'issue_open'],
  declined: [],
  cancelled: [],
  handed_over: ['return_pending', 'returned', 'overdue', 'issue_open'],
  overdue: ['return_pending', 'returned', 'issue_open'],
  return_pending: ['returned', 'issue_open'],
  returned: ['issue_open'],
  issue_open: ['handed_over', 'returned'],
};

export function canTransitionLoan(from: LoanStatus, to: LoanStatus): boolean {
  return ALLOWED_LOAN_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Check inclusive date-range overlap [startA, endA] vs [startB, endB]. */
export function dateRangesOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
  return startA <= endB && startB <= endA;
}

export function normalizeIndianPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

/** Build WhatsApp click-to-chat URL (no messaging provider, user sends from own WhatsApp). */
export function buildWhatsAppLink(phone: string | null | undefined, message: string): string {
  const norm = normalizeIndianPhone(phone);
  const encoded = encodeURIComponent(message);
  return norm ? `https://wa.me/${norm}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildSmsLink(phone: string | null | undefined, message: string): string {
  const norm = normalizeIndianPhone(phone);
  const encoded = encodeURIComponent(message);
  return norm ? `sms:+${norm}?body=${encoded}` : `sms:?body=${encoded}`;
}

export function buildReturnReminderMessage(opts: {
  locale: Locale;
  itemName: string;
  dueDate: string;
  borrowerName: string;
  circleName: string;
  shareUrl?: string;
}): string {
  if (opts.locale === 'ta') {
    return (
      `வணக்கம் ${opts.borrowerName}, ${opts.circleName} (${APP_CONFIG.nameTa}) குழுவிலிருந்து அன்பான நினைவூட்டல்: ` +
      `"${opts.itemName}" திருப்பித் தரும் தேதி ${opts.dueDate}. ` +
      `கூடுதல் நாட்கள் தேவைப்பட்டால் செயலியில் நீட்டிப்பு கேட்கலாம்.` +
      (opts.shareUrl ? `\n${opts.shareUrl}` : '')
    );
  }
  return (
    `Hi ${opts.borrowerName}, friendly reminder from ${opts.circleName} (${APP_CONFIG.name}): ` +
    `"${opts.itemName}" is due back on ${opts.dueDate}. ` +
    `If you need extra time, you can request an extension in the app.` +
    (opts.shareUrl ? `\n${opts.shareUrl}` : '')
  );
}

export function buildRequestShareMessage(opts: {
  locale: Locale;
  queryText: string;
  circleName: string;
  neededFrom: string;
  neededUntil: string;
  shareUrl: string;
}): string {
  if (opts.locale === 'ta') {
    return (
      `[${opts.circleName} · ${APP_CONFIG.nameTa}] தேவை: "${opts.queryText}" (${opts.neededFrom} முதல் ${opts.neededUntil} வரை). ` +
      `உங்களிடம் இருந்தால் இந்த குழு உறுப்பினர் இணைப்பில் உதவவும்:\n${opts.shareUrl}`
    );
  }
  return (
    `[${opts.circleName} · ${APP_CONFIG.name}] Looking for: "${opts.queryText}" (${opts.neededFrom} to ${opts.neededUntil}). ` +
    `Members can open this circle-only link to help:\n${opts.shareUrl}`
  );
}
