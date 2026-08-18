/** Period boundary maths for covenant schedules, SLA clocks and ageing buckets. */

export function periodBoundaries(period: string): { start: string; end: string } {
  const [yearPart, quarterPart] = period.split('-');
  const year = Number(yearPart);
  const quarter = Number((quarterPart ?? 'Q1').replace('Q', ''));
  const startMonth = (quarter - 1) * 3;
  const start = new Date(Date.UTC(year, startMonth, 1));
  const end = new Date(Date.UTC(year, startMonth + 3, 0));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

export function isWithinWindow(date: string, start: string, end: string): boolean {
  return date >= start && date <= end;
}

/** Days-past-due bucketing for the past-due facility report (M6-07). */
export function agingBucket(daysPastDue: number): '1-30' | '31-60' | '61-90' | '90+' | 'current' {
  if (daysPastDue <= 0) return 'current';
  if (daysPastDue <= 30) return '1-30';
  if (daysPastDue <= 60) return '31-60';
  if (daysPastDue <= 90) return '61-90';
  return '90+';
}

export function daysBetween(from: string, to: string): number {
  return Math.floor((Date.parse(to) - Date.parse(from)) / 86_400_000);
}
