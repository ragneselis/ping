/**
 * The refresh workflow's first step (.github/workflows/refresh.yml): should this trigger run the refresh?
 * Reads data/run.json and RUN_TRIGGER, asks shouldRun() in lib/schedule.ts (the same rule the Vercel cron
 * route uses), logs the reason and writes skip=true|false to GITHUB_OUTPUT.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { shouldRun, type RunLog } from "../lib/schedule";

const trigger = process.env.RUN_TRIGGER ?? "manual";
const log: RunLog = existsSync("data/run.json") ? JSON.parse(readFileSync("data/run.json", "utf8")) : {};
const { run, reason } = shouldRun(trigger, new Date(), log);
console.log(reason);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `skip=${run ? "false" : "true"}\n`);
