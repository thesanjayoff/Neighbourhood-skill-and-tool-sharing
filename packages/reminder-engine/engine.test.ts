import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  adjustForQuietHours,
  buildDigest,
  buildNotificationPlan,
  computeReminderState,
  generateICalFeed,
  isWithinQuietHours,
  rescheduleAfterCompletion,
  skipReminder,
  snoozeReminder,
  type ReminderInput,
} from './index.js';

const baseReminder: ReminderInput = {
  id: 'rem-drill-1',
  entityId: 'item-drill',
  title: 'Return Bosch Impact Drill',
  kind: 'loan_return',
  mode: 'date',
  dueDate: '2026-12-30',
  recurring: false,
  leadDays: [3, 1],
  important: true,
  enabled: true,
  ruleSource: 'Circle booking',
};

describe('@pagirvu/reminder-engine', () => {
  it('handles date-only triggers across overdue, due, soon, upcoming', () => {
    const r: ReminderInput = { ...baseReminder, dueDate: '2026-12-25', leadDays: [10] };
    expect(computeReminderState(r, { today: '2026-12-26' }).status).toBe('overdue');
    expect(computeReminderState(r, { today: '2026-12-25' }).status).toBe('due');
    expect(computeReminderState(r, { today: '2026-12-20' }).status).toBe('soon');
    expect(computeReminderState(r, { today: '2026-12-01' }).status).toBe('upcoming');
  });

  it('handles gentle escalation levels for overdue important reminders', () => {
    expect(computeReminderState(baseReminder, { today: '2026-12-31' }).escalationLevel).toBe(1);
    expect(computeReminderState(baseReminder, { today: '2027-01-03' }).escalationLevel).toBe(2);
    expect(computeReminderState(baseReminder, { today: '2027-01-07' }).escalationLevel).toBe(3);
  });

  it('disables one-off return reminders upon completion', () => {
    expect(rescheduleAfterCompletion(baseReminder, { completedDate: '2026-12-29' }).enabled).toBe(false);
  });

  it('reschedules recurring maintenance reminders from actual completion', () => {
    const maint: ReminderInput = {
      ...baseReminder,
      kind: 'maintenance',
      recurring: true,
      intervalDays: 180,
    };
    const patch = rescheduleAfterCompletion(maint, { completedDate: '2027-01-05' });
    expect(patch.dueDate).toBe(addDays('2027-01-05', 180));
  });

  it('enforces snooze limits cleanly', () => {
    expect(snoozeReminder({ ...baseReminder, snoozeCount: 2, maxSnoozes: 3 }, 2, '2026-12-20')).not.toBeNull();
    expect(snoozeReminder({ ...baseReminder, snoozeCount: 3, maxSnoozes: 3 }, 2, '2026-12-20')).toBeNull();
  });

  it('respects quiet hours when building notification plans', () => {
    expect(isWithinQuietHours(23, { enabled: true, startHour: 22, endHour: 7 })).toBe(true);
    expect(isWithinQuietHours(10, { enabled: true, startHour: 22, endHour: 7 })).toBe(false);
    expect(adjustForQuietHours('2026-12-20', 23, { enabled: true, startHour: 22, endHour: 7 })).toEqual({
      day: '2026-12-21',
      hour: 7,
    });
    const plan = buildNotificationPlan([baseReminder], { today: '2026-12-20' }, {
      preferredHour: 23,
      quietHours: { enabled: true, startHour: 22, endHour: 7 },
    });
    expect(plan.length).toBeGreaterThan(0);
    expect(plan.every((p) => p.scheduledHour === 7 && p.shiftedForQuietHours)).toBe(true);
  });

  it('skips with reason and builds weekly digest', () => {
    const skip = skipReminder({ ...baseReminder, recurring: true, intervalDays: 30 }, 'Away', '2026-12-20');
    expect(skip.skipReason).toBe('Away');
    const overdue: ReminderInput = { ...baseReminder, id: 'r1', dueDate: '2026-12-18' };
    const soon: ReminderInput = { ...baseReminder, id: 'r2', dueDate: '2026-12-24' };
    const weekly = buildDigest([overdue, soon], { today: '2026-12-20' }, 'weekly');
    expect(weekly.overdue).toHaveLength(1);
    expect(weekly.comingUp).toHaveLength(1);
  });

  it('generates RFC 5545 iCalendar feed with Tamil UTF-8 folding', () => {
    const taRem: ReminderInput = {
      ...baseReminder,
      id: 'rem-ta-1',
      title: 'துளையிடும் இயந்திரம் திருப்பித் தர நினைவூட்டல்',
    };
    const ics = generateICalFeed([taRem], { today: '2026-12-20' }, {
      includeCancelled: true,
      entityLabels: { 'item-drill': 'Bosch Impact Drill' },
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VALARM');
    expect(ics).toContain('STATUS:CONFIRMED');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('clamps month-end dates properly', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
  });
});
