/**
 * The ATS search pass of the weekly discovery (lib/discovery.ts) and the Gem board patterns it relies on:
 * npm run check:discovery.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ATS_HOSTS, ATS_TERM_GROUPS, atsQueries } from "../lib/discovery";
import { boardUrl } from "../lib/company";
import { JOB_SYSTEM_HOST, boardsIn, siteOf } from "../lib/sources/detect";

test("each week has two queries per host, at most the cap", () => {
  const q = atsQueries(2918);
  assert.equal(q.length, 8);
  for (const { host } of ATS_HOSTS) assert.equal(q.filter((x) => x.host === host).length, 2);
  for (const x of q) assert.match(x.query, new RegExp(`^site:${x.host.replace(/\./g, "\\.")} \\(".+"\\)$`));
  assert.equal(atsQueries(2918, 5).length, 5);
});

test("a host's two queries use different term groups", () => {
  for (let week = 2900; week < 2912; week++) {
    for (const { host } of ATS_HOSTS) {
      const [a, b] = atsQueries(week).filter((x) => x.host === host);
      assert.notEqual(a.query, b.query);
    }
  }
});

test("every term group comes round on every host within a few weeks", () => {
  for (const { host } of ATS_HOSTS) {
    const seen = new Set<string>();
    for (let week = 2918; week < 2918 + ATS_TERM_GROUPS.length; week++) for (const x of atsQueries(week)) if (x.host === host) seen.add(x.query);
    assert.equal(seen.size, ATS_TERM_GROUPS.length, host);
  }
});

test("Gem boards are found in job page and API addresses", () => {
  assert.deepEqual(boardsIn("https://jobs.gem.com/linktree/am9icG9zdDrWxzzbVFqGbDibd9TQp5qf"), [{ ats: "gem", slug: "linktree" }]);
  assert.deepEqual(boardsIn("https://api.gem.com/job_board/v0/acme-co/job_posts/"), [{ ats: "gem", slug: "acme-co" }]);
  assert.equal(boardUrl("gem", "linktree"), "https://jobs.gem.com/linktree");
});

test("a search result URL on each host gives its board", () => {
  assert.deepEqual(boardsIn("https://job-boards.greenhouse.io/zyngacareers/jobs/5542639004"), [{ ats: "greenhouse", slug: "zyngacareers" }]);
  assert.deepEqual(boardsIn("https://jobs.ashbyhq.com/triggerdev/d1197ead-55d9-4a9c-b577-715ee20b732c"), [{ ats: "ashby", slug: "triggerdev" }]);
  assert.deepEqual(boardsIn("https://jobs.lever.co/blinkux?location=All+Locations"), [{ ats: "lever", slug: "blinkux" }]);
});

test("the site of a URL, for duplicate and redirect checks", () => {
  assert.equal(siteOf("https://www.dux.ee"), "dux.ee");
  assert.equal(siteOf("https://dux.ee/"), "dux.ee");
  assert.equal(siteOf("https://careers.acme.com/jobs"), "acme.com");
  assert.equal(siteOf("https://www.acme.co.uk/careers"), "acme.co.uk");
  assert.notEqual(siteOf("https://www.spotonconnections.com/careers"), siteOf("https://linklist.bio/koitotologin/"));
  assert.ok(JOB_SYSTEM_HOST.test("topia.bamboohr.com"));
  assert.ok(JOB_SYSTEM_HOST.test("ashbyhq.com"));
  assert.ok(!JOB_SYSTEM_HOST.test("linklist.bio"));
});
