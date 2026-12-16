/**
 * The ATS search pass of the weekly discovery (scripts/discover.ts): which hosted job pages it searches
 * and with which design role terms. Kept apart from the script so it can be tested (tests/discovery.test.ts).
 */
import type { Ats } from "./company";

/** The hosted job pages the ATS pass searches with `site:`, and the system each belongs to. */
export const ATS_HOSTS: readonly { host: string; ats: Ats }[] = [
  { host: "job-boards.greenhouse.io", ats: "greenhouse" },
  { host: "jobs.ashbyhq.com", ats: "ashby" },
  { host: "jobs.lever.co", ats: "lever" },
  { host: "jobs.gem.com", ats: "gem" },
];

/** Design role terms, grouped so one query covers a few at once; together they span Ping's directions (lib/categories.ts). */
export const ATS_TERM_GROUPS: readonly string[][] = [
  ["product designer", "UX designer", "UI designer", "interaction designer"], // product
  ["brand designer", "graphic designer", "visual designer", "motion designer"], // brand and visual
  ["game designer", "level designer", "game artist", "technical artist"], // game
  ["design engineer", "design technologist", "conversation designer", "UX engineer"], // design engineering, AI and behaviour
  ["UX researcher", "service designer", "content designer", "UX writer"], // research and service
  ["industrial designer", "CMF designer", "hardware designer", "footwear designer"], // industrial
];

/**
 * One week's queries: every host with two term groups, rotating week by week (week = whole weeks since
 * 1970) so every direction comes round on every host. At most `max` queries.
 */
export function atsQueries(week: number, max = ATS_HOSTS.length * 2): { host: string; query: string }[] {
  const out: { host: string; query: string }[] = [];
  ATS_HOSTS.forEach(({ host }, i) => {
    for (const k of [0, 1]) {
      const terms = ATS_TERM_GROUPS[(week * 2 + i + k * 3) % ATS_TERM_GROUPS.length];
      out.push({ host, query: `site:${host} (${terms.map((t) => `"${t}"`).join(" OR ")})` });
    }
  });
  return out.slice(0, max);
}
