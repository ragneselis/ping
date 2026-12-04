/**
 * The refresh guard (shouldRun in lib/schedule.ts): npm run check:guard. Fixed dates in December 2026,
 * when Tallinn is UTC+2. Run days are Monday and Thursday: Thursday 3, Monday 7.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { owedRunDay, shouldRun, type RunLog } from "../lib/schedule";

const at = (iso: string) => new Date(iso);
/** run.json after a successful run at these moments (lastRun is the latest). */
const ran = (...times: string[]): RunLog => ({ lastRun: times.at(-1), lastStatus: "success", history: times.map((t) => ({ at: t })) });

// Thursday 3 December's run succeeded by hand at 18:30 Tallinn.
const thursdayDone = ran("2026-11-30T05:36:49Z", "2026-12-03T16:30:15Z");
// The last success was Monday 30 November: Thursday 3 December was missed.
const thursdayMissed = ran("2026-11-28T12:28:37Z", "2026-11-30T05:36:49Z");

test("Monday with no run yet: runs", () => {
  const r = shouldRun("schedule", at("2026-12-07T03:47:00Z"), thursdayDone);
  assert.equal(r.run, true, r.reason);
});

test("Monday already done: the backup and Vercel cron skip", () => {
  const log = ran("2026-12-03T16:30:15Z", "2026-12-07T03:55:00Z");
  for (const trigger of ["backup", "vercel-cron"]) {
    const r = shouldRun(trigger, at("2026-12-07T05:20:00Z"), log);
    assert.equal(r.run, false, r.reason);
    assert.match(r.reason, /Monday's run already succeeded/);
  }
});

test("Friday, a late Thursday event when Thursday succeeded: skips", () => {
  const r = shouldRun("schedule", at("2026-12-04T04:50:39Z"), thursdayDone);
  assert.equal(r.run, false, r.reason);
  assert.equal(r.reason, "Late Thursday trigger on Friday: Thursday's run already succeeded, nothing to do.");
});

test("Friday when Thursday has no successful run: catches up", () => {
  const r = shouldRun("schedule", at("2026-12-04T04:50:39Z"), thursdayMissed);
  assert.equal(r.run, true, r.reason);
  assert.match(r.reason, /^Late Thursday trigger on Friday: Thursday has no successful run yet/);
});

test("Friday catch-up done: a second late event skips", () => {
  const log = ran("2026-11-30T05:36:49Z", "2026-12-04T04:55:04Z");
  const r = shouldRun("backup", at("2026-12-04T05:34:16Z"), log);
  assert.equal(r.run, false, r.reason);
});

test("Sunday when Thursday succeeded: skips", () => {
  const r = shouldRun("vercel-cron", at("2026-12-06T10:00:00Z"), thursdayDone);
  assert.equal(r.run, false, r.reason);
  assert.match(r.reason, /^Late Thursday trigger on Sunday/);
});

test("manual runs on any day, done or not", () => {
  for (const iso of ["2026-12-03T17:00:00Z", "2026-12-04T09:00:00Z", "2026-12-05T12:00:00Z", "2026-12-06T21:59:00Z", "2026-12-07T05:00:00Z"]) {
    assert.equal(shouldRun("manual", at(iso), ran("2026-12-03T16:30:15Z", "2026-12-07T03:55:00Z")).run, true, iso);
  }
});

test("just after midnight Tallinn: Thursday 22:30 UTC is already Friday 00:30 in Tallinn", () => {
  const now = at("2026-12-03T22:30:00Z");
  assert.equal(owedRunDay(now), "2026-12-03");
  // Thursday's run succeeded at 18:30 Tallinn: the late event skips.
  const done = shouldRun("schedule", now, thursdayDone);
  assert.equal(done.run, false, done.reason);
  assert.match(done.reason, /on Friday/);
  // Without it, the event catches up.
  assert.equal(shouldRun("schedule", now, thursdayMissed).run, true);
});

test("just after midnight Tallinn on a run day: Sunday 22:05 UTC is Monday 00:05, Monday is owed", () => {
  const now = at("2026-12-06T22:05:00Z");
  assert.equal(owedRunDay(now), "2026-12-07");
  const r = shouldRun("vercel-cron", now, thursdayDone);
  assert.equal(r.run, true, r.reason);
  // A run that succeeded at 23:50 Tallinn on Sunday does not count for Monday.
  assert.equal(shouldRun("backup", now, ran("2026-12-06T21:50:00Z")).run, true);
});

test("a run.json without a success, or empty, owes the run", () => {
  assert.equal(shouldRun("schedule", at("2026-12-04T04:50:39Z"), {}).run, true);
  assert.equal(shouldRun("schedule", at("2026-12-04T04:50:39Z"), { lastRun: "2026-12-03T16:30:15Z", lastStatus: "failed" }).run, true);
});
