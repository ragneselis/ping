# Companies

Every company Ping knows is in one list, `data/companies.json` (schema `CompanySchema` in `lib/company.ts`; see "Companies and discovery" in [DEVELOPMENT.md](DEVELOPMENT.md)). Each entry is one of two kinds:

- **Readable**: Ping reads its jobs every Monday and Thursday, from one of the nine public job boards (Greenhouse, Lever, Ashby, Teamtailor, Workable, Recruitee, SmartRecruiters, Personio, Gem) or one of the readers in `lib/sources/readers.ts` (Workday, Teamdash, or a site's own careers page).
- **Careers link only** (`careersLinkOnly: true`): Ping cannot read its jobs, so Discover shows the company with a link to its careers page.

Companies with designers in Estonia (`inEstonia: true`: headquartered there, or a real team in Tallinn or Tartu) are listed on Discover, each with a one-line `description`.

To check a company: `npm run detect -- "Name=https://their.site/careers"`. It finds the job board behind the careers page (or tries likely board names, accepting one only when its roles are located in Estonia) and reads it with the real fetcher.

## Not listed: gambling, betting and iGaming

Ping is a job site for students and does not list gambling, betting or iGaming companies: casino and betting operators, slot and casino game studios, and their suppliers. The names are in `GAMBLING` in `lib/company.ts` (matched however the name is spelled), plus any company whose own name says casino, betting, sportsbook, iGaming, gambling, lottery, poker or slots.

- Their postings are dropped from every source when jobs are fetched and when the data is read, so they never reach Jobs, Discover, Market insights or the email digest.
- Weekly discovery skips them in both passes and logs the reason (the model flags them as gambling too).
- Removed from the list on 2026-11-21: Relax Gaming, Sisu Group, Studioworks, Playtech and Betsson. Coolbet, Evolution and Games Global were found in research and never added.
- Removed on 2026-12-16, the day the discovery added them: All41 Studios (its careers page redirects to All For One Studios, a slot studio for online casinos distributed by Games Global; both names are now in `GAMBLING`) and SpotOn Connections (its careers page redirects to a gambling login page on another site, an expired or hijacked domain). Since then the detector refuses a careers page that redirects to another site that is not a job board.

## Own careers sites: checked 2026-11-21

Rules for a reader: the site serves its jobs to every visitor in a structured form (a public JSON endpoint, or records in the page), its robots.txt allows the pages read, and its terms do not forbid it. Never CV.ee, CV Keskus or LinkedIn. Full descriptions are fetched only for titles that could be design work.

| Company | Result | How |
|---|---|---|
| Bolt | **Read** (custom reader `bolt`) | The careers page renders every position as a record (title, team, locations, date); the detail page holds the full description. robots.txt allows everything; no website terms about automated access found. |
| Telia | Careers link only (since 2026-12-03) | Workday (`teliacompany.wd3/Telia_careers`) answers requests from GitHub's runners with HTTP 429, even a few paced design searches with long backoff, though the same requests work from elsewhere. robots.txt allows `/Telia_careers/`; no clause in Telia's terms. The Workday reader stays for other Workday companies. |
| Helmes | **Read** (Teamdash, `www.helmes.com/career/`) | Job pages on helmes.teamdash.com, linked from the careers page. Teamdash's robots.txt allows everything; no clause in Helmes's terms. |
| Cybernetica | **Read** (Teamdash, `cyber.ee/careers/open-positions/`) | As Helmes. cyber.ee's robots.txt allows the careers page. |
| SEB Estonia | Skipped | Its legal notice forbids reproducing site information without written permission, and its jobs are on CV.ee. |
| Tallink Grupp | Skipped | Jobs are only on CV Keskus. |
| Elisa Eesti | Skipped | The careers page lists no jobs and links to no job source. |
| Enefit | Skipped | The careers page lists no jobs and links to no job source. |
| Cleveron | Skipped | The "job offers" section has no job links or data. |
| Net Group | Skipped | No job list or job data on the careers page (its structured data describes the website, not jobs). |
| Lingvist | Skipped | No job list on the jobs page. |
| Nexos.ai | Careers link only (checked 2026-12-03) | Left Lever (its board now returns 404) for its own careers page, nexos.ai/careers/, with its own application form. robots.txt only blocks archive bots, but the whole site sits behind a Cloudflare bot challenge that answers every non-browser request, robots.txt included, with HTTP 403, so it cannot be read without getting around bot protection. |

## Careers link only

The companies below have designers in Estonia but no board or careers site Ping can read (their own system, a page without a job list, or listings only on CV.ee or LinkedIn). They are in `data/companies.json` as careers link only and show on Discover. Checked 2026-11-21; revisit when they change systems.

Cleveron, Clevon, Toggl, Lingvist, ESTO, Funderbeam, Insly, Ampler Bikes, Auve Tech, Elisa Eesti, SEB Estonia, Coop Pank, Bigbank, Tallink Grupp, Enefit, Ridango, Net Group, Mooncascade, Trinidad Wiseman, Fob Solutions, Mobi Lab, Velvet, celerart, CM Games, Playstack, Bercman Technologies, Woola, Karl Storz Video Endoscopy Estonia, DS Smith Packaging Estonia, Tarmeko, 1oT, Speakly, Äripäev, Omniva, SMIT, RIK, TEHIK, Zendesk, Telia.

Also left out during research: Yolo Group (pausing operations), Ready Player Me (site did not respond), Torerro (registered in Malta, no listings), Wallester (lists jobs only on CV.ee, no careers page). Agencies without a careers page at all: Kontuur Leo Burnett, Tank, Identity, Division, and probably Rakett and Taevas Ogilvy. Game studios without one: Galaxy4Games, Placeholder Gameworks, Interactive Fate.

## Weekly discovery

`scripts/discover.ts` runs every Monday in two passes, each with its own weekly caps so neither crowds out the other. It records every addition and every skipped candidate, with the reason, in `data/discovery.json` (`pass` says which pass, `foundVia` which hosted job pages an ATS search find came from); /stats shows the latest run.

- **Estonia pass:** web search for companies in Estonia that hire designers. At most 5 added and 8 searches a week. Readable boards are added as readable, other careers pages as careers link only.
- **ATS search pass** (since 2026-12-16): `site:` searches on the hosted job pages of Greenhouse (`job-boards.greenhouse.io`), Ashby (`jobs.ashbyhq.com`), Lever (`jobs.lever.co`) and Gem (`jobs.gem.com`), each with a group of design role terms (product, brand and visual, game, design engineering and AI, research and service, industrial; `lib/discovery.ts`), two groups per host a week, rotating. Board slugs come only from the result URLs. A board not on the list is read with the detector and added only if Ping can read it AND it has a current role Ping would show: a design title in scope (remote, or on-site/hybrid in Europe) that the classification prompt confirms as design work. Boards whose design roles are open to Estonia or in Europe go first. Recruiters, job boards (Clera and Jobgether were caught in the first test) and gambling are skipped, and so are test boards (a slug with sandbox, test, demo or staging, like On's `onrunningsandbox`) and second boards of a company on the list (`zyngacareers` next to `zynga`). These companies are usually not in Estonia: they go on Jobs, and on Discover only if their board has a role located in Estonia. At most 5 added, 8 searches and 40 new boards read a week; a skipped board is not checked again for four weeks (recruiters, job boards and gambling never).
- **Gem** (added 2026-12-16): its boards are read through the public job board API behind jobs.gem.com (`api.gem.com/job_board/v0/<board>/job_posts/`, unauthenticated, the same shape as Greenhouse's, 404 for an unknown board).
- **Zynga** is not on the gambling list: it is a mobile game publisher (Take-Two) whose casino titles are social games without real money. The model flagged it as gambling in one test run and not in another; the rule follows `GAMBLING` in `lib/company.ts`, so add it there if that changes.
