/**
 * Weekly discovery: two passes, each with its own weekly caps, so neither can crowd out the other.
 * Runs on Mondays before the Monday refresh (.github/workflows/weekly-discovery.yml).
 *
 * 1. Estonia pass. Claude Haiku with web search looks for companies in Estonia that hire designers and
 *    are not on data/companies.json yet. Each candidate's careers page goes through the same detector as
 *    hand checks (lib/sources/detect.ts). A board the real fetcher can read is added as readable; a careers
 *    page with no readable board is added as careers link only (Discover links to it). Both carry a one-line
 *    description from the model; on Discover (inEstonia) only with evidence that they have people in Estonia.
 *    At most MAX_ADDS added and MAX_SEARCHES searches a week.
 *
 * 2. ATS search pass. The way recruiters search Google: `site:` searches on the hosted job pages of
 *    Greenhouse (job-boards.greenhouse.io), Ashby (jobs.ashbyhq.com), Lever (jobs.lever.co) and Gem
 *    (jobs.gem.com), each combined with a group of design role terms from Ping's directions (atsQueries in
 *    lib/discovery.ts: two groups per host a week, rotating so every direction comes round). The same web
 *    search tool runs the queries (thinking off, nothing else to do); board slugs are taken only from the
 *    result URLs, never from the model's memory. Each new board goes through the detector (free), round robin
 *    across hosts, and stays in only if the real fetcher reads it and it has a design title in Ping's scope
 *    (the fetch pipeline's normalize and inScope: remote, or on-site/hybrid in Europe). One small call then
 *    names those companies and flags recruiters, job boards and gambling from each board's own titles and
 *    postings. A board is added only if the real classification prompt (lib/classification.ts) calls one of
 *    its design titles design work: a current role Ping would show. Boards with design roles open to Estonia
 *    or in Europe go first. These are not Estonian companies by default: inEstonia and basedInEstonia follow
 *    the same evidence rules as the Estonia pass. At most MAX_ATS_ADDS added, MAX_ATS_SEARCHES searches and
 *    MAX_ATS_CHECKS new boards read a week. A board skipped in the last RECHECK_WEEKS runs is not checked
 *    again until then (recruiters, job boards and gambling never).
 *
 *   npm run discover                # both passes: find, check and add, record the run
 *   npm run discover -- --dry-run   # find and check, print what would be added, write nothing
 *
 * Skipped, with the reason logged: recruiters and job boards, gambling, betting and iGaming companies,
 * companies already on the list (same name, company domain or board), careers pages that do not load or
 * that redirect to another site that is not a job board (an expired or hijacked domain), boards
 * with no role Ping would show (ATS pass), and anything over a weekly cap.
 * A company is marked based in Estonia only when the model says so AND its board has a role located in
 * Estonia, because that flag makes every one of its postings count as open to Estonia.
 * Every run is recorded in data/discovery.json with its cost per pass and how each company was found
 * (`pass`, and `foundVia` for the ATS search: the hosted job pages it came from); /stats shows the latest.
 * One pass failing does not stop the other; the run exits with an error only if both fail.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { CompanySchema, boardUrl, companySlug, isGambling, isReadable, type Company } from "../lib/company";
import { loadCompanies, type DiscoveryRun } from "../lib/data";
import { costUsd } from "../lib/extraction";
import { CLASSIFY_MODEL, CLASSIFY_SYSTEM, ClassificationSchema, classifyPrompt } from "../lib/classification";
import { designCandidate } from "../lib/classify";
import { inScope, normalize } from "../lib/normalize";
import { JOB_SYSTEM_HOST, boardsIn, detectBoard, siteOf as siteOfUrl, type Board, type Detection } from "../lib/sources/detect";
import { ATS_HOSTS, atsQueries } from "../lib/discovery";
import { htmlToText } from "../lib/text";
import type { Job, RawPosting, Usage } from "../lib/types";

const MODEL = "claude-haiku-5-5";
/** Estonia pass: companies added per week at most. */
const MAX_ADDS = 5;
/** Estonia pass: web searches per run at most ($0.01 each). */
const MAX_SEARCHES = 8;
/** ATS search pass, kept apart from the Estonia pass: companies added, searches, and new boards read per week at most
 *  (reading a board is free; only boards with a design title in scope reach the model). */
const MAX_ATS_ADDS = 5;
const MAX_ATS_SEARCHES = 8;
const MAX_ATS_CHECKS = 40;
/** ATS search pass: design-titled roles per board sent to the classifier at most (stops at the first design one). */
const MAX_CLASSIFY_PER_BOARD = 3;
/** A board skipped by the ATS pass is not checked again for this many weekly runs (recruiters and gambling: never). */
const RECHECK_WEEKS = 4;
const SEARCH_PRICE_USD = 0.01;
const FILE = "data/discovery.json";
const dryRun = process.argv.includes("--dry-run");

const Candidates = z.object({
  candidates: z.array(
    z.object({
      name: z.string(),
      website: z.string(),
      careersUrl: z.string(),
      kind: z.enum(["employer", "recruiter", "job_board"]),
      /** Gambling, betting, casino or iGaming business (operators, game studios and suppliers alike). */
      gambling: z.boolean(),
      hqEstonia: z.boolean(),
      /** One short factual line about what the company does, at most 80 characters, no marketing words. */
      description: z.string(),
      why: z.string(),
    }),
  ),
});

const AtsNames = z.object({
  boards: z.array(
    z.object({
      /** The board key exactly as given ("ashby:acme"). */
      board: z.string(),
      name: z.string(),
      website: z.string(),
      kind: z.enum(["employer", "recruiter", "job_board"]),
      /** Gambling, betting, casino or iGaming business (operators, game studios and suppliers alike). */
      gambling: z.boolean(),
      hqEstonia: z.boolean(),
      /** One short factual line about what the company does, at most 80 characters, no marketing words. */
      description: z.string(),
    }),
  ),
});

type Pass = "estonia" | "ats-search";

const SYSTEM = `You find companies for Ping, a job site for design students at the Estonian Academy of Arts (EKA).
Find companies based in Estonia (headquartered there, or with a real design team in Tallinn or Tartu) that employ designers: product, UX and UI, brand and visual, game, industrial and product design, service design. Product companies, scale-ups, design agencies and studios, game studios, hardware firms, banks and telecoms with in-house design teams all count.
Use web search. For each company give the URL of the page that lists its open roles (its careers page), as exact as you can,
and one short factual line about what the company does (at most 80 characters, British English, no marketing words, no em dashes).
Mark recruiters, staffing agencies and job boards with their kind; do not leave them out silently.
Mark every gambling, betting, casino or iGaming business (operators, slot and game studios for casinos, their suppliers) with gambling: true.
Never suggest a company from the list of names you are given: those are already tracked or already checked.`;

const ATS_SEARCH_SYSTEM = `Run each web search query you are given, exactly as written, once each. Do not search for anything else. When all have run, reply with the single word: done.`;

const ATS_NAME_SYSTEM = `You help Ping, a job site for design students at the Estonian Academy of Arts (EKA), sort company job boards found in web search results.
For each board you are given (its key, its URL and the titles of the search results that pointed to it), return the key exactly as given,
the company's name as it writes it, its website (your best knowledge, or an empty string), and one short factual line about what it does
(at most 80 characters, British English, no marketing words, no em dashes; empty if you do not know the company).
kind: "recruiter" for recruiters, headhunters, staffing and talent agencies, AI recruiting and talent marketplaces and anyone else who posts other companies' roles
(signs: the board's own postings describe the poster as a talent agent, recruiter or marketplace; titles for unrelated clients or industries, such as "(US AI startup)",
"($3M pre-seed)" or "for our client"; the same role repeated across many cities); "job_board" for job boards and job aggregators; otherwise "employer".
gambling: true for every gambling, betting, casino or iGaming business (operators, slot and game studios for casinos, their suppliers).
hqEstonia: true only if you know the company is headquartered in Estonia. Return every board you are given, once.`;

const client = new Anthropic({ maxRetries: 4 });

function load(): { runs: DiscoveryRun[] } {
  return existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { runs: [] };
}

const emptyUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
function addUsage(to: Usage, u: Anthropic.Usage) {
  to.input += u.input_tokens;
  to.output += u.output_tokens;
  to.cacheRead += u.cache_read_input_tokens ?? 0;
  to.cacheWrite += u.cache_creation_input_tokens ?? 0;
}

/** Run web searches only (no answer needed, no thinking): every result URL and title, for the ATS pass. */
async function runSearches(queries: string[], allowedDomains: string[]): Promise<{ usage: Usage; searches: number; results: { url: string; title: string }[] }> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: queries.map((q) => `- ${q}`).join("\n") }];
  const usage = emptyUsage();
  const results: { url: string; title: string }[] = [];
  let searches = 0;
  for (let turn = 0; turn < 4; turn++) {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 2000,
      thinking: { type: "disabled" },
      system: ATS_SEARCH_SYSTEM,
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: queries.length, allowed_domains: allowedDomains }],
      messages,
    });
    addUsage(usage, res.usage);
    searches += res.usage.server_tool_use?.web_search_requests ?? 0;
    for (const b of res.content) if (b.type === "web_search_tool_result" && Array.isArray(b.content)) results.push(...b.content.map((r) => ({ url: r.url, title: r.title })));
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content });
  }
  if (!searches) throw new Error("no web searches ran");
  return { usage, searches, results };
}

/** One web search conversation with structured output. Also returns every URL the searches found. */
async function searchWithModel<T>(opts: {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  maxSearches: number;
  allowedDomains?: string[];
}): Promise<{ out: T; usage: Usage; searches: number; urls: string[] }> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: opts.prompt }];
  const usage = emptyUsage();
  const urls: string[] = [];
  let searches = 0;
  // Web search can pause a long turn; continue it a few times at most.
  for (let turn = 0; turn < 4; turn++) {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 8000,
      output_config: { effort: "low", format: zodOutputFormat(opts.schema as any) },
      system: opts.system,
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: opts.maxSearches, ...(opts.allowedDomains ? { allowed_domains: opts.allowedDomains } : {}) }],
      messages,
    });
    addUsage(usage, res.usage);
    searches += res.usage.server_tool_use?.web_search_requests ?? 0;
    for (const b of res.content) if (b.type === "web_search_tool_result" && Array.isArray(b.content)) urls.push(...b.content.map((r) => r.url));
    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content });
      continue;
    }
    if (res.stop_reason === "refusal") throw new Error(`refused (${res.stop_details?.category ?? "no category"})`);
    const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new Error(`no candidates returned (stop: ${res.stop_reason}, ${res.usage.output_tokens} output tokens)`); }
    return { out: opts.schema.parse(parsed), usage, searches, urls };
  }
  throw new Error("web search kept pausing; giving up for this week");
}

const hostOf = (url: string) => {
  try {
    return new URL(/^https?:\/\//.test(url) ? url : `https://${url}`).host.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};
/** A company's own domain, for duplicate checks: "careers.acme.com" and "www.acme.com" are both "acme.com". */
const siteOf = (url: string) => siteOfUrl(/^https?:\/\//.test(url) ? url : `https://${url}`);
/** Hosts that belong to a job system, not to a company: never a duplicate signal. */
const SHARED_HOST = JOB_SYSTEM_HOST;
const boardKey = (b: Pick<Board, "ats" | "slug">) => `${b.ats}:${b.slug.toLowerCase()}`;
const IN_ESTONIA = /\b(estonia|eesti|tallinn|tartu)\b/i;
const rolesInEstonia = (postings: RawPosting[]) => postings.some((p) => IN_ESTONIA.test([p.location, ...(p.regionHints ?? [])].join(" ")));
const cleanDescription = (d: string) => d.replace(/\s+/g, " ").replace(/[—·]/g, ",").trim().slice(0, 90);

/** What is on the list already, shared by both passes so a company found by one is a duplicate for the other. */
class Known {
  slugs: Set<string>;
  sites: Set<string>;
  boards: Set<string>;
  constructor(companies: Company[]) {
    this.slugs = new Set(companies.map((c) => companySlug(c.name)));
    this.sites = new Set(companies.map((c) => siteOf(c.careersUrl)).filter((h) => h && !SHARED_HOST.test(h)));
    this.boards = new Set(companies.filter(isReadable).map((c) => boardKey(c)));
  }
  /** Same name, or the same company domain (shared job system hosts do not count). */
  has(name: string, ...urls: string[]) {
    return this.slugs.has(companySlug(name)) || urls.some((u) => { const h = siteOf(u); return !!h && !SHARED_HOST.test(h) && this.sites.has(h); });
  }
  add(c: Company, ...urls: string[]) {
    this.slugs.add(companySlug(c.name));
    for (const u of [c.careersUrl, ...urls]) { const h = siteOf(u); if (h && !SHARED_HOST.test(h)) this.sites.add(h); }
    if (isReadable(c)) this.boards.add(boardKey(c));
  }
}

interface PassResult {
  usage: Usage;
  searches: number;
  added: DiscoveryRun["added"];
  skipped: DiscoveryRun["skipped"];
  companies: Company[];
}

const today = () => new Date().toISOString().slice(0, 10);

/* ---------- Pass 1: companies in Estonia ---------- */

async function estoniaPass(known: Known, checkedBefore: string[]): Promise<PassResult> {
  const names = [...new Set([...known.slugs, ...checkedBefore])];
  const { out, usage, searches } = await searchWithModel({
    system: SYSTEM,
    prompt: `Already tracked or checked, do not suggest: ${names.join(", ")}.\n\nFind up to 15 more companies in Estonia that hire designers, and return them as JSON.`,
    schema: Candidates,
    maxSearches: MAX_SEARCHES,
  });
  const candidates = out.candidates;
  console.log(`${candidates.length} candidates from ${searches} searches.`);
  const r: PassResult = { usage, searches, added: [], skipped: [], companies: [] };

  for (const c of candidates) {
    const skip = (reason: string) => {
      r.skipped.push({ name: c.name, reason, pass: "estonia" });
      console.log(`  skip  ${c.name}: ${reason}`);
    };
    if (c.kind !== "employer") { skip(c.kind === "recruiter" ? "recruiter" : "job board"); continue; }
    if (c.gambling || isGambling(c.name)) { skip("gambling, betting or iGaming: Ping does not list them"); continue; }
    if (known.has(c.name, c.careersUrl)) { skip("already on the list"); continue; }
    if (r.added.length >= MAX_ADDS) { skip(`weekly cap of ${MAX_ADDS} reached`); continue; }
    const careersUrl = /^https?:\/\//.test(c.careersUrl) ? c.careersUrl : `https://${c.careersUrl}`;
    const description = cleanDescription(c.description);
    const d = await detectBoard(careersUrl, c.name);
    // A careers page that does not load, or ends up on another site, cannot even be linked: skip. One that loads but has no board Ping
    // can read joins the list as careers link only, so Discover still shows the company.
    if (!d.ok && /could not be loaded|redirects to another site/.test(d.reason)) { skip(d.reason); continue; }
    if (d.ok && known.boards.has(boardKey(d.board))) { skip("board already on the list"); continue; }
    // Based in Estonia only with evidence on the board itself (see the header).
    const inEstonia = d.ok && rolesInEstonia(d.postings);
    const company = CompanySchema.parse({
      name: c.name,
      careersUrl,
      ...(d.ok ? { ats: d.board.ats, slug: d.board.slug, ...(d.board.eu ? { eu: true } : {}) } : { careersLinkOnly: true }),
      basedInEstonia: d.ok ? c.hqEstonia && inEstonia : c.hqEstonia,
      // On Discover only with evidence: a readable board with a role located in Estonia, or (careers link
      // only, nothing to read) the model's word that it is headquartered there.
      inEstonia: d.ok ? inEstonia : c.hqEstonia,
      ...(description ? { description } : {}),
      addedAt: today(),
      addedBy: "discovery",
    });
    r.companies.push(company);
    known.add(company, c.website);
    r.added.push(
      d.ok
        ? { name: c.name, ats: d.board.ats, slug: d.board.slug, roles: d.roles, careersUrl, pass: "estonia" }
        : { name: c.name, ats: "careers link only", slug: "", roles: 0, careersUrl, reason: d.reason, pass: "estonia" },
    );
    console.log(`  ${dryRun ? "would add" : "add"}  ${c.name}: ${d.ok ? `${d.board.ats} ${d.board.slug}, ${d.roles} open roles` : `careers link only (${d.reason})`}${company.basedInEstonia ? ", based in Estonia" : ""}`);
  }
  return r;
}

/* ---------- Pass 2: hosted ATS job pages ---------- */

/**
 * A role Ping would show, in two steps from the fetch pipeline itself: designJobsInScope is the title
 * pre-filter and scope (lib/normalize.ts); classifyFirstDesign runs the real classification prompt
 * (lib/classification.ts) on at most MAX_CLASSIFY_PER_BOARD of them, stopping at the first design role.
 */
/** A role a student in Estonia could take: open to Estonia, or located in Europe. */
const nearby = (j: Job) => j.openToEstonia === true || j.regions.includes("Europe");

function designJobsInScope(postings: RawPosting[]): Job[] {
  const seen = new Set<string>();
  return postings
    .filter((p) => !isGambling(p.company))
    .map((p) => normalize(p, "discovery", "ats"))
    .filter((j): j is Job => !!j && inScope(j))
    .filter((j) => !seen.has(j.title.toLowerCase()) && !!seen.add(j.title.toLowerCase()))
    // Roles nearby first, then plain design titles: they are the likeliest yes, so fewer calls.
    .sort((a, b) => Number(nearby(b)) - Number(nearby(a)) || Number(/\b(designer|design)\b/i.test(b.title)) - Number(/\b(designer|design)\b/i.test(a.title)));
}

async function classifyFirstDesign(name: string, jobs: Job[], usage: Usage): Promise<{ job: Job; category: string } | null> {
  for (const job of jobs.slice(0, MAX_CLASSIFY_PER_BOARD)) {
    const res = await client.messages.parse({
      model: CLASSIFY_MODEL,
      max_tokens: 1000,
      output_config: { effort: "low", format: zodOutputFormat(ClassificationSchema) },
      system: CLASSIFY_SYSTEM,
      messages: [{ role: "user", content: classifyPrompt({ ...job, company: name }) }],
    });
    addUsage(usage, res.usage);
    const o = res.parsed_output;
    if (o?.isDesignRole && o.primary) return { job, category: o.primary };
  }
  return null;
}

async function atsPass(known: Known, store: { runs: DiscoveryRun[] }): Promise<PassResult> {
  // Boards skipped before: recruiters and gambling never again, the rest not for RECHECK_WEEKS runs.
  const recent = store.runs.slice(-RECHECK_WEEKS);
  const skippedBoards = new Set([
    ...store.runs.flatMap((r) => r.skipped.filter((s) => s.board && /recruiter|job board|gambling/.test(s.reason)).map((s) => s.board!)),
    ...recent.flatMap((r) => r.skipped.filter((s) => s.board && !/weekly cap/.test(s.reason)).map((s) => s.board!)),
  ]);
  const week = Math.floor(Date.now() / (7 * 86400000));
  const queries = atsQueries(week, MAX_ATS_SEARCHES);
  const { usage, searches, results } = await runSearches(queries.map((q) => q.query), ATS_HOSTS.map((h) => h.host));
  const r: PassResult = { usage, searches, added: [], skipped: [], companies: [] };

  // Board slugs only from the result URLs on the four hosts, never from the model's memory.
  const found = new Map<string, { host: string; board: Board; url: string; titles: string[] }>();
  for (const { url, title } of results) {
    const host = hostOf(url);
    const h = ATS_HOSTS.find((x) => x.host === host);
    if (!h) continue;
    const b = boardsIn(url).find((x) => x.ats === h.ats);
    if (!b) continue;
    const f = found.get(boardKey(b)) ?? found.set(boardKey(b), { host, board: b, url, titles: [] }).get(boardKey(b))!;
    if (title && f.titles.length < 3) f.titles.push(title.slice(0, 120));
  }
  console.log(`${found.size} boards in ${results.length} results from ${searches} searches.`);

  // Round robin over the four hosts, so a cap never leaves one of them unread.
  const byHost = ATS_HOSTS.map((h) => [...found.entries()].filter(([, f]) => f.host === h.host));
  const ordered: typeof byHost[number] = [];
  for (let i = 0; i < Math.max(0, ...byHost.map((l) => l.length)); i++) for (const list of byHost) if (list[i]) ordered.push(list[i]);
  const knownOnHost = (ats: string) => [...known.boards].filter((k) => k.startsWith(`${ats}:`)).map((k) => k.slice(ats.length + 1));
  const fresh = ordered.filter(([key, f]) => {
    // A company's test board ("onrunningsandbox"), or a second board whose slug extends one on the list: not a new company.
    if (/(sandbox|test|demo|staging)/i.test(f.board.slug)) { r.skipped.push({ name: key, reason: "a test board, not a live careers board", pass: "ats-search", board: key }); console.log(`  skip  ${key}: a test board, not a live careers board`); return false; }
    const slug = f.board.slug.toLowerCase();
    const stem = knownOnHost(f.board.ats).find((k) => slug.startsWith(k) && /^-?(careers?|jobs|inc|hq|group|global|eu|europe|uk|us|team|talent|recruiting|\d+)$/.test(slug.slice(k.length)));
    if (stem && !known.boards.has(key)) { r.skipped.push({ name: key, reason: `a second board of ${f.board.ats}:${stem}, which is on the list`, pass: "ats-search", board: key }); console.log(`  skip  ${key}: a second board of ${f.board.ats}:${stem}, which is on the list`); return false; }
    if (known.boards.has(key)) { r.skipped.push({ name: key, reason: "board already on the list", pass: "ats-search", board: key }); console.log(`  skip  ${key}: board already on the list`); return false; }
    if (skippedBoards.has(key)) { console.log(`  skip  ${key}: skipped in a recent run, not checked again yet`); return false; }
    return true;
  });
  // Read each new board with the detector (free: no model), and keep the roles Ping's pipeline would keep.
  const read: { key: string; host: string; f: (typeof fresh)[number][1]; d: Extract<Detection, { ok: true }>; jobs: Job[] }[] = [];
  const skipBoard = (key: string, name: string, reason: string) => {
    r.skipped.push({ name, reason, pass: "ats-search", board: key });
    console.log(`  skip  ${name} (${key}): ${reason}`);
  };
  let reads = 0;
  for (const [key, f] of fresh) {
    if (reads++ >= MAX_ATS_CHECKS) {
      skipBoard(key, f.board.slug, `weekly cap of ${MAX_ATS_CHECKS} boards checked by the ATS search reached`);
      continue;
    }
    const d = await detectBoard(boardUrl(f.board.ats, f.board.slug));
    if (!d.ok) { skipBoard(key, f.board.slug, d.reason); continue; }
    if (known.boards.has(boardKey(d.board))) { skipBoard(key, f.board.slug, "board already on the list"); continue; }
    const jobs = designJobsInScope(d.postings);
    if (!jobs.length) { skipBoard(key, f.board.slug, `readable (${d.roles} open roles), but no design title in Ping's scope (remote, or on-site/hybrid in Europe)`); continue; }
    read.push({ key, host: f.host, f, d, jobs });
  }
  if (!read.length) return r;
  // Boards whose design roles a student in Estonia could take (open to Estonia, or in Europe) go first, so the weekly cap goes to them.
  read.sort((a, b) => Number(b.jobs.some(nearby)) - Number(a.jobs.some(nearby)));

  // Name the boards left and flag recruiters, job boards and gambling: one small call, no tools, no thinking.
  // It sees each board's own titles and the opening of a posting, which is where recruiters give themselves away.
  const lines = read.map(({ key, f, d, jobs }) => {
    const titles = [...new Set(d.postings.map((p) => p.title.trim()))].slice(0, 12).join("; ");
    const opening = (p: { description?: string; descriptionText?: string; descriptionHtml?: string }) =>
      (p.description ?? p.descriptionText ?? htmlToText(p.descriptionHtml ?? "")).replace(/\s+/g, " ").slice(0, 300);
    return `${key} | ${f.url} | search results: ${f.titles.join(" / ")} | ${d.roles} open roles, e.g. ${titles} | first posting opens: ${opening(d.postings[0])} | a design posting opens: ${opening(jobs[0])}`;
  });
  const named = await client.messages.parse({
    model: MODEL,
    max_tokens: 6000,
    thinking: { type: "disabled" },
    output_config: { format: zodOutputFormat(AtsNames) },
    system: ATS_NAME_SYSTEM,
    messages: [{ role: "user", content: lines.join("\n\n") }],
  });
  addUsage(r.usage, named.usage);
  const names = new Map((named.parsed_output?.boards ?? []).map((c) => [c.board.toLowerCase(), c]));

  for (const { key, host, d, jobs } of read) {
    const c = names.get(key);
    const name = c?.name.trim() || d.board.slug;
    const skip = (reason: string) => skipBoard(key, name, reason);
    if (!c) { skip("the model did not name this board, so it could not be checked for recruiters or gambling"); continue; }
    if (c.kind !== "employer") { skip(c.kind === "recruiter" ? "recruiter" : "job board"); continue; }
    if (c.gambling || isGambling(c.name)) { skip("gambling, betting or iGaming: Ping does not list them"); continue; }
    if (known.has(c.name, c.website)) { skip("already on the list"); continue; }
    if (r.added.length >= MAX_ATS_ADDS) { skip(`weekly cap of ${MAX_ATS_ADDS} for the ATS search reached`); continue; }
    const role = await classifyFirstDesign(c.name, jobs, r.usage);
    if (!role) { skip(`readable (${d.roles} open roles), but the classifier found no design role among its design titles`); continue; }
    const inEstonia = rolesInEstonia(d.postings);
    const description = cleanDescription(c.description);
    const careersUrl = boardUrl(d.board.ats, d.board.slug, d.board.eu);
    const company = CompanySchema.parse({
      name,
      careersUrl,
      ats: d.board.ats,
      slug: d.board.slug,
      ...(d.board.eu ? { eu: true } : {}),
      // Same evidence rules as the Estonia pass: not Estonian unless its board has a role located there.
      basedInEstonia: c.hqEstonia && inEstonia,
      inEstonia,
      ...(description ? { description } : {}),
      addedAt: today(),
      addedBy: "discovery",
    });
    r.companies.push(company);
    known.add(company, c.website);
    r.added.push({ name, ats: d.board.ats, slug: d.board.slug, roles: d.roles, careersUrl, pass: "ats-search", foundVia: host, designRole: `${role.job.title} (${role.category}, ${role.job.location})` });
    console.log(`  ${dryRun ? "would add" : "add"}  ${name}: ${d.board.ats} ${d.board.slug}, ${d.roles} open roles, e.g. "${role.job.title}" (${role.category}, ${role.job.location})${inEstonia ? ", roles in Estonia" : ""}`);
  }
  return r;
}

/* ---------- Run ---------- */

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  const companies = loadCompanies();
  const store = load();
  const known = new Known(companies);
  // Names the Estonia pass checked before (not the ATS pass's: a board with no role this week is no reason to drop a company).
  const checkedBefore = store.runs.flatMap((r) => r.skipped.filter((s) => (s.pass ?? "estonia") === "estonia").map((s) => s.name));

  const results = {} as Record<Pass, PassResult & { error?: string }>;
  for (const [pass, run] of [
    ["estonia", () => estoniaPass(known, checkedBefore)],
    ["ats-search", () => atsPass(known, store)],
  ] as const) {
    console.log(`\n== ${pass === "estonia" ? "Estonia pass" : "ATS search pass"}`);
    try {
      results[pass] = await run();
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      console.error(`::warning::Discovery ${pass} pass stopped: ${error}`);
      results[pass] = { usage: emptyUsage(), searches: 0, added: [], skipped: [], companies: [], error };
    }
  }

  const passCost = (p: PassResult) => Number((costUsd(p.usage) + p.searches * SEARCH_PRICE_USD).toFixed(4));
  const all = Object.values(results);
  const usage = emptyUsage();
  for (const p of all) for (const k of Object.keys(usage) as (keyof Usage)[]) usage[k] += p.usage[k];
  const searches = all.reduce((n, p) => n + p.searches, 0);
  const cost = Number(all.reduce((n, p) => n + passCost(p), 0).toFixed(4));
  const passes = Object.fromEntries(
    Object.entries(results).map(([k, p]) => [k, { searches: p.searches, costUsd: passCost(p), added: p.added.length, skipped: p.skipped.length, ...(p.error ? { error: p.error } : {}) }]),
  ) as DiscoveryRun["passes"];
  const added = all.flatMap((p) => p.added);
  const skipped = all.flatMap((p) => p.skipped);
  const summary = Object.entries(passes!).map(([k, p]) => `${k}: ${p.added} added, ${p.skipped} skipped, ${p.searches} searches, $${p.costUsd.toFixed(4)}${p.error ? `, FAILED (${p.error})` : ""}`).join("\n");
  const bothFailed = all.every((p) => p.error);

  if (dryRun) {
    console.log(`\nDry run, nothing written.\n${summary}\nTotal $${cost.toFixed(4)}.`);
  } else {
    writeFileSync("data/companies.json", JSON.stringify([...companies, ...all.flatMap((p) => p.companies)], null, 2) + "\n");
    const run: DiscoveryRun = { at: new Date().toISOString(), model: MODEL, searches, usage, costUsd: cost, passes, added, skipped };
    // Keep half a year of runs.
    writeFileSync(FILE, JSON.stringify({ runs: [...store.runs, run].slice(-26) }, null, 2) + "\n");
    console.log(`\n${summary}\nTotal: ${added.length} added, ${skipped.length} skipped, $${cost.toFixed(4)}.`);
  }
  if (bothFailed) throw new Error("both passes failed");
}

main().catch((e) => {
  console.error(`Discovery stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
