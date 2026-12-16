/**
 * The Market insights period filter (?period=): which postings a view counts. Client-safe.
 * "This week" is today's live postings; the others count every posting from the archive
 * (data/archive.json, lib/archive.ts) that was open at any point in the period.
 */
export const PERIODS = [
  { value: "week", label: "This week", days: null },
  { value: "month", label: "Last month", days: 30 },
  { value: "3m", label: "Last 3 months", days: 91 },
  { value: "6m", label: "Last 6 months", days: 182 },
  { value: "all", label: "All time", days: null },
] as const;
export type Period = (typeof PERIODS)[number]["value"];
export const DEFAULT_PERIOD: Period = "week";

export function parsePeriod(v: unknown): Period {
  return PERIODS.some((p) => p.value === v) ? (v as Period) : DEFAULT_PERIOD;
}

/** Days a period reaches back, or null for This week (live postings) and All time (everything). */
export const periodDays = (p: Period) => PERIODS.find((x) => x.value === p)!.days;

/** The query string for /insights with a direction and a period (both left out at their defaults). */
export function insightsQuery(category: string, period: Period): string {
  const qs = new URLSearchParams();
  if (category) qs.set("category", category);
  if (period !== DEFAULT_PERIOD) qs.set("period", period);
  const s = qs.toString();
  return s ? `/insights?${s}` : "/insights";
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SEASON = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"];
const DAY = 86_400_000;

/** "20 November", in Tallinn time. */
export const dayMonth = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Tallinn", day: "numeric", month: "long" }).format(d);

/** How old Ping is: "5 days", "3 weeks", "2 months". */
export function pingAge(since: Date, now: Date): string {
  const days = Math.max(1, Math.floor((now.getTime() - since.getTime()) / DAY));
  if (days < 14) return `${days} day${days === 1 ? "" : "s"}`;
  if (days < 61) return `${Math.floor(days / 7)} weeks`;
  return `${Math.floor(days / 30.4)} months`;
}

/**
 * The young-Ping note for a period that reaches back before Ping's first data, or null when Ping has
 * the whole period. In Ping's voice: third person, friendly, exact about dates.
 */
export function youngPing(period: Period, since: Date, now: Date): { title: string; body: string } | null {
  const days = periodDays(period);
  if (!days || now.getTime() - days * DAY >= since.getTime()) return null;
  const span = { month: "full month", "3m": "full three months", "6m": "half-year" }[period as "month" | "3m" | "6m"];
  // When the period will be complete: a date when it is close, a month when it is a while, a season when it is far off.
  const full = new Date(since.getTime() + days * DAY);
  const ahead = (full.getTime() - now.getTime()) / DAY;
  const when = ahead <= 31 ? `on ${dayMonth(full)}` : ahead <= 92 ? `in ${MONTHS[full.getUTCMonth()]}` : `in ${SEASON[full.getUTCMonth()]}`;
  return {
    title: `Ping is only ${pingAge(since, now)} old`,
    body: `Ping started counting on ${dayMonth(since)}, so there's no ${span} to show yet. Below is everything he has seen since then. He's growing, check back ${when}.`,
  };
}

/** The period mid-sentence: "open in the last month", "Ping has seen since he started". */
export const PERIOD_PHRASE: Record<Exclude<Period, "week">, string> = {
  month: "in the last month",
  "3m": "in the last 3 months",
  "6m": "in the last 6 months",
  all: "since Ping started",
};
