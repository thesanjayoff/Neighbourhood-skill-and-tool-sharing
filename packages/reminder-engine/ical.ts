import { dateOnly } from './dates.js';
import { computeReminderState, type ReminderContext, type ReminderInput } from './engine.js';

export function icsEscape(value: string): string {
  return (value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/** RFC 5545 line folding: max 75 UTF-8 octets per content line. */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 73) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  if (current) parts.push(current);
  return parts.join('\r\n ');
}

function icsDate(date: string): string {
  return dateOnly(date).replace(/-/g, '');
}

function icsTimestamp(date = new Date()): string {
  return `${date.toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
}

export interface ICalExportOptions {
  productId?: string;
  calendarName?: string;
  domain?: string;
  timezone?: string;
  entityLabels?: Record<string, string>;
  includeUsageEstimates?: boolean;
  includeCancelled?: boolean;
  sequenceById?: Record<string, number>;
  disclaimer?: string;
  now?: Date;
}

export function generateICalFeed(
  reminders: ReminderInput[],
  ctx: ReminderContext,
  options: ICalExportOptions = {},
): string {
  const domain = options.domain ?? 'pagirvu-nanbar.local';
  const prodId = options.productId ?? '-//Pagirvu Nanbar//Shared Reminder Engine//EN';
  const calName = options.calendarName ?? 'Pagirvu Nanbar reminders';
  const tz = options.timezone ?? 'Asia/Kolkata';
  const stamp = icsTimestamp(options.now ?? new Date());

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${icsEscape(prodId)}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(calName)}`,
    `X-WR-TIMEZONE:${icsEscape(tz)}`,
  ];

  for (const r of reminders) {
    const cancelled = !!r.deletedAt || !r.enabled;
    if (cancelled && !options.includeCancelled) continue;

    const state = computeReminderState(r, ctx);
    const eventDate =
      state.dueDate ||
      (options.includeUsageEstimates === false ? null : state.estimatedUsageDate) ||
      (cancelled ? ctx.today : null);
    if (!eventDate) continue;

    const entityLabel = options.entityLabels?.[r.entityId];
    const summary = entityLabel ? `${r.title} — ${entityLabel}` : r.title;
    const seq = options.sequenceById?.[r.id] ?? 1;

    const descParts: string[] = [];
    if (entityLabel) descParts.push(`Item: ${entityLabel}`);
    if (state.dueDate) descParts.push(`Due date: ${state.dueDate}`);
    if (state.estimatedUsageDate && r.mode !== 'date') {
      descParts.push(`Estimated by usage: ${state.estimatedUsageDate}`);
    }
    if (state.usageRemaining != null && r.usageUnit) {
      descParts.push(`Remaining: ${state.usageRemaining} ${r.usageUnit}`);
    }
    if (r.ruleSource) descParts.push(`Interval source: ${r.ruleSource}`);
    if (r.assignedTo) descParts.push(`Assigned to: ${r.assignedTo}`);
    if (options.disclaimer) descParts.push(options.disclaimer);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${icsEscape(r.id)}@${domain}`);
    lines.push(`SEQUENCE:${seq}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;VALUE=DATE:${icsDate(eventDate)}`);
    lines.push(`DTEND;VALUE=DATE:${icsDate(eventDate)}`);
    lines.push(`SUMMARY:${icsEscape(summary)}`);
    lines.push(`DESCRIPTION:${icsEscape(descParts.join('\n'))}`);
    lines.push(`STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`);
    lines.push('TRANSP:TRANSPARENT');
    lines.push(`CATEGORIES:${icsEscape(r.kind)}`);

    if (!cancelled) {
      const leads = [...(r.leadDays?.length ? r.leadDays : [7, 1])].sort((a, b) => b - a);
      for (const lead of leads) {
        if (lead <= 0) continue;
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push(`DESCRIPTION:${icsEscape(summary)}`);
        lines.push(`TRIGGER:-P${lead}D`);
        lines.push('END:VALARM');
      }
    }

    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
