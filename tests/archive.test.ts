/**
 * The posting archive (lib/archive.ts) and the Market insights period (lib/period.ts): npm run check:archive.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeArchive } from "../lib/archive";
import { insightsQuery, parsePeriod, pingAge, youngPing } from "../lib/period";
import type { Classification, Extraction, Job } from "../lib/types";

const job = (id: string): Job => ({
  id, title: `Designer ${id}`, company: "Acme", location: "Tallinn", remote: "onsite", regions: ["Estonia"], openToEstonia: true,
  seniority: "junior", postedAt: null, source: "Test", sourceType: "ats", alsoListedOn: [], url: "", description: "",
});
const design = (id: string) => ({ id, isDesignRole: true, primary: "product", secondary: null }) as unknown as Classification;
const notDesign = (id: string) => ({ id, isDesignRole: false, primary: null, secondary: null }) as unknown as Classification;
const req = (id: string) => ({ id, skills: ["Prototyping"], tools: ["Figma"], experienceLevel: "junior", yearsMin: 1 }) as unknown as Extraction;

test("first and last seen across runs; a posting that disappears keeps its last-seen time", () => {
  const cls = { a: design("a"), b: design("b"), c: notDesign("c") };
  const ext = { a: req("a") };
  let ar = mergeArchive(null, [job("a"), job("b"), job("c")], cls, ext, "2026-11-20T10:00:00Z");
  ar = mergeArchive(ar, [job("a")], cls, ext, "2026-11-23T10:00:00Z");
  const a = ar.postings.find((p) => p.id === "a")!;
  const b = ar.postings.find((p) => p.id === "b")!;
  assert.deepEqual([a.first, a.last], ["2026-11-20T10:00:00Z", "2026-11-23T10:00:00Z"]);
  assert.deepEqual([b.first, b.last], ["2026-11-20T10:00:00Z", "2026-11-20T10:00:00Z"]);
  assert.equal(ar.postings.length, 2, "not-design postings are left out");
  assert.deepEqual([a.skills, a.tools, a.yrs, a.xlvl, a.ee], [["Prototyping"], ["Figma"], 1, "junior", true]);
  assert.equal(b.skills, undefined, "empty fields are left out");
  assert.equal(ar.since, "2026-11-20T10:00:00Z");
  assert.equal(ar.updated, "2026-11-23T10:00:00Z");
});

test("a live posting re-classified as not design work drops out", () => {
  let ar = mergeArchive(null, [job("a")], { a: design("a") }, {}, "2026-11-20T10:00:00Z");
  ar = mergeArchive(ar, [job("a")], { a: notDesign("a") }, {}, "2026-11-23T10:00:00Z");
  assert.equal(ar.postings.length, 0);
});

test("period in the URL", () => {
  assert.equal(parsePeriod("6m"), "6m");
  assert.equal(parsePeriod("year"), "week");
  assert.equal(parsePeriod(undefined), "week");
  assert.equal(insightsQuery("", "week"), "/insights");
  assert.equal(insightsQuery("game", "week"), "/insights?category=game");
  assert.equal(insightsQuery("game", "3m"), "/insights?category=game&period=3m");
  assert.equal(insightsQuery("", "all"), "/insights?period=all");
});

test("Ping's age and the young-Ping note", () => {
  const since = new Date("2026-11-20T14:19:37Z");
  const now = new Date("2026-12-16T18:00:00Z");
  assert.equal(pingAge(since, now), "3 weeks");
  assert.equal(pingAge(since, new Date("2026-11-25T00:00:00Z")), "4 days");
  assert.equal(pingAge(since, new Date("2027-03-01T00:00:00Z")), "3 months");
  const six = youngPing("6m", since, now)!;
  assert.equal(six.title, "Ping is only 3 weeks old");
  assert.match(six.body, /^Ping started counting on 20 November, so there's no half-year to show yet\. /);
  assert.match(youngPing("month", since, now)!.body, /there's no full month to show yet/);
  assert.match(six.body, /check back in spring\.$/);
  assert.match(youngPing("month", since, now)!.body, /check back on 20 December\.$/);
  assert.match(youngPing("3m", since, now)!.body, /check back in February\.$/);
  // The whole period is covered, or the period has no start: no note.
  assert.equal(youngPing("month", since, new Date("2027-01-01T00:00:00Z")), null);
  assert.equal(youngPing("week", since, now), null);
  assert.equal(youngPing("all", since, now), null);
  for (const p of ["month", "3m", "6m"] as const) assert.doesNotMatch(youngPing(p, since, now)!.body, /—/);
});
