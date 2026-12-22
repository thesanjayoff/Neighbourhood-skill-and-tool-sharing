/** Pure calendar-day helpers (timezone-safe YYYY-MM-DD arithmetic). */

export function dateOnly(input: string | Date): string {
  if (input instanceof Date) {
    const y = input.getFullYear();
    const m = String(input.getMonth() + 1).padStart(2, '0');
    const d = String(input.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const trimmed = (input || '').trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return dateOnly(new Date());
  return dateOnly(parsed);
}

export function parseDateUTC(dateStr: string): number {
  const [y, m, d] = dateOnly(dateStr).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDays(dateStr: string, days: number): string {
  const ms = parseDateUTC(dateStr) + Math.round(days) * 86_400_000;
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateOnly(dateStr).split('-').map(Number);
  const targetMonthIndex = m - 1 + Math.round(months);
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDay);
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function daysBetween(fromDate: string, toDate: string): number {
  return Math.round((parseDateUTC(toDate) - parseDateUTC(fromDate)) / 86_400_000);
}
