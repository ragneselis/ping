/**
 * One-off: fill data/archive.json from the Git history of the data files (every refresh since
 * 20 November 2026 is committed). Run once on 16 December 2026 and committed; scripts/stamp.ts keeps the
 * archive up to date from then on. Safe to run again: it rebuilds the archive from scratch.
 *
 *   npx tsx scripts/backfill-archive.ts
 *
 * - Each commit that changed data/jobs.json is one run, at the time in that commit's data/run.json
 *   (lastRun), or the commit time for the first commits, which had no run.json yet.
 * - Runs are merged in time order with mergeArchive (lib/archive.ts), exactly as stamp.ts does, so a
 *   posting's first-seen time is the first run that listed it and its last-seen time the last one.
 * - Classifications and requirements: for each posting, the newest one in any commit of
 *   data/classifications.json and data/extractions.json (the caches are keyed by posting id and keep
 *   postings that are gone), so a posting from before a classifier change still gets a direction.
 *   Postings never classified as design work are left out, as at every live run.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ARCHIVE_FILE, mergeArchive, runStamp, serializeArchive, type Archive } from "../lib/archive";
import type { Classification, Extraction, Job } from "../lib/types";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"] });
const show = <T>(commit: string, file: string): T | null => {
  try {
    return JSON.parse(git("show", `${commit}:${file}`)) as T;
  } catch {
    return null;
  }
};
const commitsOf = (file: string) => git("log", "--reverse", "--format=%H %cI", "--", file).trim().split("\n").map((l) => l.split(" ") as [string, string]);

// Newest classification and requirements per posting, across the whole history and the working tree.
function newest<T>(file: string): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [c] of commitsOf(file)) Object.assign(out, show<{ results: Record<string, T> }>(c, file)?.results ?? {});
  if (existsSync(file)) Object.assign(out, JSON.parse(readFileSync(file, "utf8")).results ?? {});
  return out;
}
const cls = newest<Classification>("data/classifications.json");
const ext = newest<Extraction>("data/extractions.json");
console.log(`${Object.keys(cls).length} classifications, ${Object.keys(ext).length} requirement sets in the history`);

const runs = commitsOf("data/jobs.json")
  .map(([c, committed]) => ({ c, at: runStamp(show<{ lastRun?: string }>(c, "data/run.json")?.lastRun ?? committed) }))
  .sort((a, b) => (a.at < b.at ? -1 : 1));

let archive: Archive | null = null;
for (const { c, at } of runs) {
  const jobs = show<Job[]>(c, "data/jobs.json") ?? [];
  archive = mergeArchive(archive, jobs, cls, ext, at);
  console.log(`${at}  ${c.slice(0, 7)}  ${jobs.length} postings, archive ${archive.postings.length}`);
}
if (!archive) throw new Error("no runs found");
writeFileSync(ARCHIVE_FILE, serializeArchive(archive));
console.log(`\n${ARCHIVE_FILE}: ${archive.postings.length} design postings, ${archive.since} to ${archive.updated}`);
