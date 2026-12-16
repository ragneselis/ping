/**
 * The posting archive, data/archive.json: every design posting Ping has ever seen, with when it was first
 * and last seen and only the fields Market insights counts. data/jobs.json holds the live postings of the
 * latest run only; the archive is what lets the insights period filter (lib/period.ts) reach back.
 *
 * Written by scripts/stamp.ts on every refresh (mergeArchive), and first filled from the Git history of
 * the data files by scripts/backfill-archive.ts. Read by loadArchivedJobs in lib/data.ts.
 *
 * Compact on purpose: one posting per line, short field names, empty fields left out, no descriptions.
 */
import type { Category, Classification, Extraction, Job, Seniority } from "./types";

export interface ArchivedPosting {
  id: string;
  /** Company, for the gambling rule and the based-in-Estonia rule, applied when read (as for live jobs). */
  co: string;
  title: string;
  /** Level from the title (Job.seniority before the model's level fills a gap). */
  lvl: Seniority;
  /** Open to Estonia as the posting itself says (Job.openToEstonia). */
  ee?: boolean;
  /** Primary and secondary direction (the classification). */
  cat: Category;
  cat2?: Category;
  /** Requirements, when extracted: skills, tools, the posting's level and minimum years. */
  skills?: string[];
  tools?: string[];
  xlvl?: string;
  yrs?: number;
  /** First and last run that listed it (ISO, seconds). A posting no longer listed keeps its last-seen time. */
  first: string;
  last: string;
}

export interface Archive {
  /** The first run in the archive: Ping's first data. */
  since: string;
  /** The latest run merged in. */
  updated: string;
  postings: ArchivedPosting[];
}

export const ARCHIVE_FILE = "data/archive.json";

/** A run's time as stored: ISO without milliseconds. */
export const runStamp = (d: Date | string) => new Date(d).toISOString().replace(/\.\d{3}Z$/, "Z");

/** One live posting as an archive entry, or null if it is not a classified design posting. */
export function toArchived(j: Job, c: Classification | undefined, e: Extraction | undefined, first: string, last: string): ArchivedPosting | null {
  if (!c?.isDesignRole || !c.primary) return null;
  return {
    id: j.id,
    co: j.company,
    title: j.title,
    lvl: j.seniority,
    ...(j.openToEstonia ? { ee: true } : {}),
    cat: c.primary,
    ...(c.secondary && c.secondary !== c.primary ? { cat2: c.secondary } : {}),
    ...(e?.skills?.length ? { skills: e.skills } : {}),
    ...(e?.tools?.length ? { tools: e.tools } : {}),
    ...(e && e.experienceLevel && e.experienceLevel !== "unspecified" ? { xlvl: e.experienceLevel } : {}),
    ...(typeof e?.yearsMin === "number" ? { yrs: e.yearsMin } : {}),
    first,
    last,
  };
}

/**
 * Merge one run into the archive: live design postings get this run as last seen (and their fields
 * refreshed, so a re-classification shows), new ones get it as first seen too, and postings no longer
 * listed stay exactly as they were. A live posting re-classified as not design work is dropped.
 */
export function mergeArchive(
  before: Archive | null,
  jobs: Job[],
  cls: Record<string, Classification>,
  ext: Record<string, Extraction>,
  at: string,
): Archive {
  const byId = new Map((before?.postings ?? []).map((p) => [p.id, p]));
  for (const j of jobs) {
    const old = byId.get(j.id);
    const entry = toArchived(j, cls[j.id], ext[j.id], old?.first ?? at, at);
    if (entry) byId.set(j.id, entry);
    // Re-classified as not design work: it never counted.
    else if (cls[j.id] && !cls[j.id].isDesignRole) byId.delete(j.id);
  }
  const postings = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const since = before?.since && before.since < at ? before.since : at;
  return { since, updated: before?.updated && before.updated > at ? before.updated : at, postings };
}

/** One posting per line: small, and each run's diff shows only what changed. */
export function serializeArchive(a: Archive): string {
  return `{\n"since": ${JSON.stringify(a.since)},\n"updated": ${JSON.stringify(a.updated)},\n"postings": [\n${a.postings.map((p) => JSON.stringify(p)).join(",\n")}\n]\n}\n`;
}
