import { addDays, dateOnly, daysBetween } from './dates.js';

export type ReminderMode = 'date' | 'usage' | 'both';
export type ReminderStatus = 'done' | 'snoozed' | 'skipped' | 'overdue' | 'due' | 'soon' | 'upcoming' | 'unknown';

export interface ReminderInput {
  id: string;
  entityId: string;
  title: string;
  kind: string;
  mode: ReminderMode;
  dueDate?: string;
  intervalDays?: number;
  usageUnit?: string;
  currentUsage?: number;
  dueUsage?: number;
  intervalUsage?: number;
  avgDailyUsage?: number | null;
  recurring: boolean;
  leadDays?: number[];
  important?: boolean;
  enabled: boolean;
  snoozeUntil?: string;
  snoozeCount?: number;
  maxSnoozes?: number;
  lastDoneDate?: string;
  lastDoneUsage?: number;
  lastSkippedDate?: string;
  skipReason?: string;
  ruleSource?: string;
  assignedTo?: string;
  updatedAt?: string;
  deletedAt?: string;
}

export interface ReminderContext {
  today: string;
  usageByEntity?: Record<string, number>;
  avgDailyUsageByEntity?: Record<string, number | null>;
  defaultLeadDays?: number[];
}

export interface QuietHoursConfig {
  enabled: boolean;
  startHour: number;
  endHour: number;
}

export interface ReminderComputation {
  status: ReminderStatus;
  underlyingStatus: ReminderStatus;
  dueDate: string | null;
  estimatedUsageDate: string | null;
  effectiveDate: string | null;
  daysUntilDate: number | null;
  daysUntilEffective: number | null;
  usageRemaining: number | null;
  trigger: ReminderMode | null;
  urgency: number;
  canSnooze: boolean;
  snoozeCount: number;
  snoozedUntil: string | null;
  escalationLevel: 0 | 1 | 2 | 3;
}

const URGENCY: Record<ReminderStatus, number> = {
  overdue: 0,
  due: 1,
  soon: 2,
  upcoming: 3,
  snoozed: 4,
  skipped: 5,
  done: 6,
  unknown: 7,
};

export const DEFAULT_QUIET_HOURS: QuietHoursConfig = {
  enabled: true,
  startHour: 22,
  endHour: 7,
};

export function isWithinQuietHours(hour: number, quiet: QuietHoursConfig): boolean {
  if (!quiet.enabled) return false;
  const h = ((hour % 24) + 24) % 24;
  if (quiet.startHour === quiet.endHour) return false;
  if (quiet.startHour < quiet.endHour) {
    return h >= quiet.startHour && h < quiet.endHour;
  }
  return h >= quiet.startHour || h < quiet.endHour;
}

/** Shifts a candidate hour outside quiet hours (to endHour of the next waking slot). */
export function adjustForQuietHours(day: string, hour: number, quiet: QuietHoursConfig): { day: string; hour: number } {
  if (!isWithinQuietHours(hour, quiet)) return { day: dateOnly(day), hour };
  const h = ((hour % 24) + 24) % 24;
  if (quiet.startHour > quiet.endHour && h >= quiet.startHour) {
    return { day: addDays(day, 1), hour: quiet.endHour };
  }
  return { day: dateOnly(day), hour: quiet.endHour };
}

export function computeReminderState(reminder: ReminderInput, ctx: ReminderContext): ReminderComputation {
  const today = dateOnly(ctx.today);
  const dueDate = reminder.dueDate ? dateOnly(reminder.dueDate) : null;
  const daysUntilDate = dueDate ? daysBetween(today, dueDate) : null;

  const currentUsage = ctx.usageByEntity?.[reminder.entityId] ?? reminder.currentUsage ?? null;
  const avgDailyUsage = ctx.avgDailyUsageByEntity?.[reminder.entityId] ?? reminder.avgDailyUsage ?? null;
  const usageRemaining =
    reminder.dueUsage != null && currentUsage != null
      ? Math.round(reminder.dueUsage - currentUsage)
      : null;

  let estimatedUsageDate: string | null = null;
  if (reminder.mode !== 'date' && usageRemaining != null) {
    if (usageRemaining <= 0) {
      estimatedUsageDate = today;
    } else if (avgDailyUsage != null && avgDailyUsage > 0) {
      estimatedUsageDate = addDays(today, Math.ceil(usageRemaining / avgDailyUsage));
    }
  }
  const daysUntilEstimated = estimatedUsageDate ? daysBetween(today, estimatedUsageDate) : null;

  const leads = (reminder.leadDays?.length ? reminder.leadDays : ctx.defaultLeadDays ?? [30, 14, 7, 1])
    .slice()
    .sort((a, b) => b - a);
  const maxLead = Math.max(...leads, 0);

  let underlyingStatus: ReminderStatus = 'unknown';
  let trigger: ReminderMode | null = null;

  if (!reminder.enabled || reminder.deletedAt) {
    underlyingStatus = 'done';
  } else if (reminder.mode === 'date') {
    trigger = 'date';
    if (daysUntilDate == null) underlyingStatus = 'unknown';
    else if (daysUntilDate < 0) underlyingStatus = 'overdue';
    else if (daysUntilDate === 0) underlyingStatus = 'due';
    else if (daysUntilDate <= maxLead) underlyingStatus = 'soon';
    else underlyingStatus = 'upcoming';
  } else if (reminder.mode === 'usage') {
    trigger = 'usage';
    if (usageRemaining == null) underlyingStatus = 'unknown';
    else if (usageRemaining < 0) underlyingStatus = 'overdue';
    else if (usageRemaining === 0) underlyingStatus = 'due';
    else if (daysUntilEstimated != null && daysUntilEstimated <= maxLead) underlyingStatus = 'soon';
    else underlyingStatus = 'upcoming';
  } else {
    trigger = 'both';
    const dateOverdue = daysUntilDate != null && daysUntilDate < 0;
    const usageOverdue = usageRemaining != null && usageRemaining < 0;
    const dateDue = daysUntilDate != null && daysUntilDate === 0;
    const usageDue = usageRemaining != null && usageRemaining === 0;
    const dateSoon = daysUntilDate != null && daysUntilDate <= maxLead;
    const usageSoon = daysUntilEstimated != null && daysUntilEstimated <= maxLead;

    if (dateOverdue || usageOverdue) underlyingStatus = 'overdue';
    else if (dateDue || usageDue) underlyingStatus = 'due';
    else if (dateSoon || usageSoon) underlyingStatus = 'soon';
    else if (daysUntilDate != null || usageRemaining != null) underlyingStatus = 'upcoming';
    else underlyingStatus = 'unknown';
  }

  const snoozedUntil = reminder.snoozeUntil ? dateOnly(reminder.snoozeUntil) : null;
  const isSnoozed = !!snoozedUntil && snoozedUntil >= today && underlyingStatus !== 'done';
  const status: ReminderStatus = isSnoozed ? 'snoozed' : underlyingStatus;

  const candidates = [
    reminder.mode !== 'usage' ? dueDate : null,
    reminder.mode !== 'date' ? estimatedUsageDate : null,
  ].filter(Boolean) as string[];
  const effectiveDate = candidates.length ? candidates.sort()[0] : null;
  const daysUntilEffective = effectiveDate ? daysBetween(today, effectiveDate) : null;

  const snoozeCount = reminder.snoozeCount ?? 0;
  const maxSnoozes = reminder.maxSnoozes ?? (reminder.important ? 3 : 100);
  const canSnooze = status !== 'done' && snoozeCount < maxSnoozes;

  let escalationLevel: 0 | 1 | 2 | 3 = 0;
  if (reminder.important && underlyingStatus === 'overdue' && daysUntilEffective != null) {
    const daysLate = Math.abs(daysUntilEffective);
    if (daysLate >= 7) escalationLevel = 3;
    else if (daysLate >= 3) escalationLevel = 2;
    else escalationLevel = 1;
  }

  return {
    status,
    underlyingStatus,
    dueDate,
    estimatedUsageDate,
    effectiveDate,
    daysUntilDate,
    daysUntilEffective,
    usageRemaining,
    trigger,
    urgency: URGENCY[status],
    canSnooze,
    snoozeCount,
    snoozedUntil,
    escalationLevel,
  };
}

export interface CompletionInput {
  completedDate: string;
  completedUsage?: number;
}

export function rescheduleAfterCompletion(
  reminder: ReminderInput,
  done: CompletionInput,
): Partial<ReminderInput> {
  const completedDate = dateOnly(done.completedDate);
  const patch: Partial<ReminderInput> = {
    lastDoneDate: completedDate,
    lastDoneUsage: done.completedUsage,
    currentUsage: done.completedUsage ?? reminder.currentUsage,
    snoozeUntil: undefined,
    snoozeCount: 0,
    updatedAt: new Date().toISOString(),
  };

  if (!reminder.recurring) {
    patch.enabled = false;
    return patch;
  }

  if ((reminder.mode === 'date' || reminder.mode === 'both') && reminder.intervalDays && reminder.intervalDays > 0) {
    patch.dueDate = addDays(completedDate, reminder.intervalDays);
  }
  if ((reminder.mode === 'usage' || reminder.mode === 'both') && reminder.intervalUsage && reminder.intervalUsage > 0) {
    const baseUsage = done.completedUsage ?? reminder.currentUsage ?? 0;
    patch.dueUsage = baseUsage + reminder.intervalUsage;
  }

  return patch;
}

export function skipReminder(
  reminder: ReminderInput,
  reason: string,
  today = dateOnly(new Date()),
): Partial<ReminderInput> {
  const patch: Partial<ReminderInput> = {
    lastSkippedDate: dateOnly(today),
    skipReason: reason.trim() || 'Skipped by user',
    snoozeUntil: undefined,
    snoozeCount: 0,
    updatedAt: new Date().toISOString(),
  };

  if (!reminder.recurring) {
    patch.enabled = false;
    return patch;
  }

  if ((reminder.mode === 'date' || reminder.mode === 'both') && reminder.intervalDays && reminder.intervalDays > 0) {
    patch.dueDate = addDays(today, reminder.intervalDays);
  }
  if ((reminder.mode === 'usage' || reminder.mode === 'both') && reminder.intervalUsage && reminder.intervalUsage > 0) {
    patch.dueUsage = (reminder.currentUsage ?? 0) + reminder.intervalUsage;
  }

  return patch;
}

export function snoozeReminder(
  reminder: ReminderInput,
  days: number,
  today = dateOnly(new Date()),
): Partial<ReminderInput> | null {
  const count = reminder.snoozeCount ?? 0;
  const maxSnoozes = reminder.maxSnoozes ?? (reminder.important ? 3 : 100);
  if (count >= maxSnoozes) return null;
  return {
    snoozeUntil: addDays(today, Math.max(1, Math.round(days))),
    snoozeCount: count + 1,
    updatedAt: new Date().toISOString(),
  };
}

export interface NotificationPlanItem {
  id: string;
  reminderId: string;
  entityId: string;
  title: string;
  kind: string;
  at: string;
  scheduledDay: string;
  scheduledHour: number;
  dueDate: string;
  leadDays: number;
  escalation: boolean;
  shiftedForQuietHours: boolean;
}

export interface NotificationPlanOptions {
  today?: string;
  preferredHour?: number;
  horizonDays?: number;
  quietHours?: QuietHoursConfig;
  includeEscalations?: boolean;
  maxItems?: number;
}

export function buildNotificationPlan(
  reminders: ReminderInput[],
  ctx: ReminderContext,
  options: NotificationPlanOptions = {},
): NotificationPlanItem[] {
  const today = dateOnly(options.today ?? ctx.today);
  const preferredHour = options.preferredHour ?? 9;
  const horizonDays = options.horizonDays ?? 90;
  const quiet = options.quietHours ?? DEFAULT_QUIET_HOURS;
  const includeEscalations = options.includeEscalations !== false;
  const maxItems = options.maxItems ?? 100;

  const out: NotificationPlanItem[] = [];

  for (const r of reminders) {
    if (!r.enabled || r.deletedAt) continue;
    const state = computeReminderState(r, { ...ctx, today });
    const targetDue = state.effectiveDate;
    if (!targetDue) continue;

    const leads = new Set<number>([...(r.leadDays?.length ? r.leadDays : [30, 7, 1]), 0]);
    if (includeEscalations && r.important) {
      leads.add(-1);
      leads.add(-3);
      leads.add(-7);
    }

    for (const lead of leads) {
      const offset = lead >= 0 ? -lead : Math.abs(lead);
      const rawDay = addDays(targetDue, offset);
      if (rawDay < today) continue;
      if (daysBetween(today, rawDay) > horizonDays) continue;

      const adjusted = adjustForQuietHours(rawDay, preferredHour, quiet);
      const shiftedForQuietHours = adjusted.day !== rawDay || adjusted.hour !== preferredHour;
      const iso = `${adjusted.day}T${String(adjusted.hour).padStart(2, '0')}:00:00`;

      out.push({
        id: `${r.id}:${lead}`,
        reminderId: r.id,
        entityId: r.entityId,
        title: r.title,
        kind: r.kind,
        at: iso,
        scheduledDay: adjusted.day,
        scheduledHour: adjusted.hour,
        dueDate: targetDue,
        leadDays: lead,
        escalation: lead < 0,
        shiftedForQuietHours,
      });
    }
  }

  return out
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .slice(0, maxItems);
}

export interface DigestEntry {
  reminder: ReminderInput;
  state: ReminderComputation;
}

export interface HouseholdDigest {
  period: 'daily' | 'weekly';
  generatedFor: string;
  overdue: DigestEntry[];
  dueNow: DigestEntry[];
  comingUp: DigestEntry[];
  summaryText: string;
}

export function buildDigest(
  reminders: ReminderInput[],
  ctx: ReminderContext,
  period: 'daily' | 'weekly',
): HouseholdDigest {
  const today = dateOnly(ctx.today);
  const windowDays = period === 'daily' ? 1 : 7;

  const entries = reminders
    .filter((r) => r.enabled && !r.deletedAt)
    .map((reminder) => ({ reminder, state: computeReminderState(reminder, { ...ctx, today }) }))
    .filter(({ state }) => state.status !== 'snoozed' && state.status !== 'done')
    .sort((a, b) => a.state.urgency - b.state.urgency || (a.state.daysUntilEffective ?? 999) - (b.state.daysUntilEffective ?? 999));

  const overdue = entries.filter((e) => e.state.underlyingStatus === 'overdue');
  const dueNow = entries.filter((e) => e.state.underlyingStatus === 'due');
  const comingUp = entries.filter(
    (e) =>
      e.state.daysUntilEffective != null &&
      e.state.daysUntilEffective > 0 &&
      e.state.daysUntilEffective <= windowDays,
  );

  const label = period === 'daily' ? 'Today' : 'Next 7 days';
  const summaryText = `${label}: ${overdue.length} overdue, ${dueNow.length} due today, ${comingUp.length} upcoming.`;

  return {
    period,
    generatedFor: today,
    overdue,
    dueNow,
    comingUp,
    summaryText,
  };
}
