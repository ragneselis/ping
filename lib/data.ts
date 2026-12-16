import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Archive } from "./archive";
import { CompanySchema, companySlug, isGambling, type Company } from "./company";
import type { Classification, ClassifiedJob, Extraction, Job, SourceReport, Usage } from "./types";

const dir = path.join(process.cwd(), "data");

function read<T>(file: string, fallback: T): T {
  const p = path.join(dir, file);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : fallback;
}

export function loadJobs(): Job[] {
  return read<Job[]>("jobs.json", []);
}

export function loadSources() {
  return read<{
    fetchedAt: string;
    totalInScope: number;
    duplicatesRemoved: number;
    unique: number;
    sources: SourceReport[];
    /** Companies whose board failed this run (their last good postings were kept). */
    failedCompanies?: { name: string; ats: string; error: string; kept: number }[];
  } | null>("sources.json", null);
}

/** One weekly discovery run (written by scripts/discover.ts). `passes`, `pass`, `foundVia` and `board` from 2026-12-16 on. */
export interface DiscoveryRun {
  at: string;
  model: string;
  searches: number;
  usage?: Usage;
  costUsd: number;
  passes?: Record<"estonia" | "ats-search", { searches: number; costUsd: number; added: number; skipped: number; error?: string }>;
  added: { name: string; ats: string; slug: string; roles: number; careersUrl: string; reason?: string; pass?: "estonia" | "ats-search"; foundVia?: string; designRole?: string }[];
  skipped: { name: string; reason: string; pass?: "estonia" | "ats-search"; board?: string }[];
}

/** The weekly discovery runs (scripts/discover.ts), oldest first. */
export function loadDiscovery(): DiscoveryRun[] {
  return read<{ runs: DiscoveryRun[] }>("discovery.json", { runs: [] }).runs;
}

/** The companies whose boards Ping reads (data/companies.json), validated. */
export function loadCompanies(): Company[] {
  return CompanySchema.array().parse(read<unknown[]>("companies.json", []));
}

/** When the refresh last finished and when the next one is due (written by scripts/stamp.ts). */
export function loadRun() {
  return read<{
    lastRun: string;
    lastStatus?: "success";
    trigger?: import("./schedule").Trigger;
    nextRun: string;
    schedule: string;
    failedSources: string[];
    history?: import("./schedule").RunRecord[];
  } | null>("run.json", null);
}

export interface ExtractionStore {
  results: Record<string, Extraction>;
  runs: { at: string; model: string; postings: number; failed: number; usage: Extraction["usage"]; costUsd: number; note?: string }[];
}

export function loadExtractions(): ExtractionStore {
  return read<ExtractionStore>("extractions.json", { results: {}, runs: [] });
}

export interface ClassificationStore {
  results: Record<string, Classification>;
  runs: ExtractionStore["runs"];
}

export function loadClassifications(): ClassificationStore {
  return read<ClassificationStore>("classifications.json", { results: {}, runs: [] });
}

/**
 * Candidates joined with the model's classification and requirements. Postings classified as not design
 * work are dropped; postings not classified yet are kept without a category until the next extract run.
 * The model's experience level replaces the title-based seniority when the title says nothing.
 * Postings from companies based in Estonia (data/companies.json) are always open to Estonia.
 */
export function loadClassifiedJobs(store = loadExtractions(), cls = loadClassifications()): ClassifiedJob[] {
  const join = joiner();
  return loadJobs()
    .map((j) => join(j, cls.results[j.id] ?? null, store.results[j.id] ?? null))
    .filter((j): j is ClassifiedJob => !!j && (!j.classification || j.classification.isDesignRole));
}

/**
 * The shared join for live and archived postings: drops gambling companies (also dropped at fetch time),
 * counts every posting of a company headquartered in Estonia as open to Estonia (whichever source listed
 * it), keeps requirements only for design roles, and lets the model's level fill a title that says none.
 */
function joiner() {
  const estonian = new Set(loadCompanies().filter((c) => c.basedInEstonia).map((c) => companySlug(c.name)));
  return (j: Job, c: Classification | null, ex: Extraction | null): ClassifiedJob | null => {
    if (isGambling(j.company)) return null;
    if (estonian.has(companySlug(j.company))) j = { ...j, openToEstonia: true };
    const e = c?.isDesignRole ? ex : null;
    const seniority = j.seniority === "unspecified" && e && e.experienceLevel !== "unspecified" ? (e.experienceLevel as Job["seniority"]) : j.seniority;
    return { ...j, seniority, titleSeniority: j.seniority, primary: c?.primary ?? null, secondary: c?.secondary ?? null, classification: c, extraction: e };
  };
}

/** The posting archive (data/archive.json, lib/archive.ts), or null before the first one is written. */
export function loadArchive(): Archive | null {
  return read<Archive | null>("archive.json", null);
}

/**
 * Every archived design posting as a ClassifiedJob, through the same join as live postings, with when it
 * was first and last seen. Only the fields Market insights counts are filled (no description, URL or
 * location text); use it for counting, never for job cards.
 */
export function loadArchivedJobs(archive = loadArchive()): (ClassifiedJob & { firstSeen: string; lastSeen: string })[] {
  if (!archive) return [];
  const join = joiner();
  return archive.postings.flatMap((a) => {
    const job: Job = {
      id: a.id, title: a.title, company: a.co, location: "", remote: "unknown", regions: [], openToEstonia: a.ee ?? null,
      seniority: a.lvl, postedAt: null, source: "", sourceType: "ats", alsoListedOn: [], url: "", description: "",
    };
    const c = { id: a.id, isDesignRole: true, primary: a.cat, secondary: a.cat2 ?? null } as Classification;
    const e = {
      id: a.id, skills: a.skills ?? [], tools: a.tools ?? [], experienceLevel: a.xlvl ?? "unspecified", yearsMin: a.yrs ?? null,
      yearsMax: null, education: null, languages: [], other: [],
    } as unknown as Extraction;
    const j = join(job, c, a.skills || a.tools || a.xlvl || a.yrs !== undefined ? e : null);
    return j ? [{ ...j, firstSeen: a.first, lastSeen: a.last }] : [];
  });
}

/** Normalised key used to count items as the same skill or tool ("Design systems" = "design-systems"). */
export const tallyKey = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9+/#]/g, "");

/** Count items across postings, case-insensitively, keeping the most common spelling. */
export function tally(lists: string[][]): { label: string; count: number }[] {
  const counts = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const list of lists) {
    const seen = new Set<string>();
    for (const raw of list) {
      const label = raw.trim();
      const key = tallyKey(label);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const e = counts.get(key) ?? { count: 0, spellings: new Map() };
      e.count++;
      e.spellings.set(label, (e.spellings.get(label) ?? 0) + 1);
      counts.set(key, e);
    }
  }
  return [...counts.values()]
    .map((e) => ({ label: [...e.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0], count: e.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
