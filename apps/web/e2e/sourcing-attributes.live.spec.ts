import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { expect, type Page, type TestInfo } from "@playwright/test";
import { Client } from "pg";

import { sourcingRunDefaultCreditCapMilli } from "@provena/contracts";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { createSourcingFixture } from "./sourcing-fixture";

/**
 * PRO-314 (T7). The live check of the people-and-company attribute work: real
 * sentences go through the real Sourcing chat worker and, for two Roles, the
 * real scan worker, and the Checklist card and Why chips are read back.
 *
 * It spends provider budget (OpenAI for every turn, Crustdata for each pool
 * estimate and scan), so it is excluded from every ordinary suite and runs
 * only through `playwright.live-sourcing.config.ts` against a workflows app on
 * 3001 and an Inngest Dev Server on 8288 started by hand. With either down it
 * skips; no environment variable is read. The web server keeps the
 * provider-free overrides because only the worker needs provider keys.
 *
 * PRO-319 (M4) adds Role D: the owner's funding-milestone sentence goes through
 * the same workers and one scan, and the stored evidence is read back to check
 * that every Match carries a Series C round dated inside the window. Role E is
 * the same request without a city, for when Role D finds no Match; select a
 * Role with `--grep "Role D"`, because running every Role spends up to four
 * scans of 250 credits each.
 *
 * The report it writes holds counts, captions, requirement ids, statuses,
 * stage tokens and round dates and stages only: no person or company name.
 */

const sourcing = englishMessages.Product.Role.sourcing;

const workflowsHealthUrl = "http://127.0.0.1:3001/api/health";
const inngestUrl = "http://127.0.0.1:8288";
const turnDeadlineMs = 240_000;
const scanDeadlineMs = 30 * 60_000;

type TurnRecord = Readonly<{
  answeredBundles: number;
  cardLines: readonly string[];
  seconds: number;
  sentence: string;
}>;

type RoundEvidenceRow = Readonly<{
  band: string;
  companyRoundOn: string | null;
  companyStage: string | null;
  inWindow: boolean | null;
  poolAsOfDate: string;
  status: string;
  windowStart: string;
}>;

type MilestoneRecord = Readonly<{
  decided: number;
  kept: number;
  notKnown: number;
  poolAsOfDate: string | null;
  rounds: readonly Pick<
    RoundEvidenceRow,
    "band" | "companyRoundOn" | "companyStage" | "inWindow" | "status"
  >[];
  windowStart: string | null;
}>;

type SpendRecord = Readonly<{
  companyFactsByHistoryStatus: readonly Readonly<{
    count: number;
    historyStatus: string;
  }>[];
  runs: readonly Readonly<{
    companyCreditsUsedMilli: number | null;
    creditsUsedMilli: number | null;
    pages: number;
    scannedCount: number | null;
    stopReason: string | null;
  }>[];
}>;

type ScanRecord = Readonly<{
  creditsLine: string | null;
  definitionPredicates?: readonly unknown[];
  milestone?: MilestoneRecord;
  roundCaptions: Readonly<{ match: string[]; nearMiss: string[] }>;
  spend?: SpendRecord;
  keptRequirementStatuses: readonly Readonly<{
    count: number;
    requirementId: string;
    status: string;
  }>[];
  matchCount: number | null;
  nearMissCount: number | null;
  runCardLine: string;
  stageCaptions: readonly string[];
  ageCaptions: readonly string[];
  genderCaptions: readonly string[];
  notKnownCount: number;
}>;

type RoleReport = {
  scan?: ScanRecord;
  turns: TurnRecord[];
};

const report: {
  companyFactRoundTypes: readonly Readonly<{
    count: number;
    lastRoundType: string;
  }>[];
  roles: Record<string, RoleReport>;
} = { companyFactRoundTypes: [], roles: {} };

/** The report lands beside the other Playwright output, under the config's
 * own directory: `test-results/live-sourcing/report.json`. */
function writeReport(): void {
  const reportDirectory = path.join(
    test.info().config.rootDir,
    "test-results/live-sourcing",
  );
  mkdirSync(reportDirectory, { recursive: true });
  writeFileSync(
    path.join(reportDirectory, "report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
}

async function reachable(url: string, requireOk: boolean): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return requireOk ? response.ok : true;
  } catch {
    return false;
  }
}

async function withOwnerClient<T>(
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: "provena_e2e_live_sourcing_report",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

const chatErrorPattern = new RegExp(
  Object.values(sourcing.chat.errors).map(escapeRegExp).join("|"),
  "u",
);

// The card's requirement and definition lines, matched by shape so the report
// never carries a free-text label (which could name a company).
const cardLinePatterns: readonly RegExp[] = [
  /(?:at most|at least) \d+ years old \(estimated\)/gu,
  /\d+–\d+ years old \(estimated\)/gu,
  /Up to \d+ years of experience, or none recorded/gu,
  /(?:at most|at least) \d+ years of experience/gu,
  /(?:at most|at least) \d+ years since graduating/gu,
  /inferred gender from the name: (?:male|female)/gu,
  /(?:Pre-seed|Seed|Series [A-H]|Growth|IPO)(?: or (?:Pre-seed|Seed|Series [A-H]|Growth|IPO))* stage/gu,
  /\d+–\d+ people/gu,
  /for at least \d+ (?:years?|months?)/gu,
  /raised [A-Za-z -]{1,60} in the last (?:month|\d+ months)/gu,
  /went public in the last (?:month|\d+ months)/gu,
];

async function cardLines(page: Page): Promise<readonly string[]> {
  // The card streams in after a reload; without this the text is read empty.
  await page
    .getByRole("heading", { name: sourcing.checklist.title })
    .waitFor({ state: "visible", timeout: 15_000 })
    .catch(() => undefined);
  const text = await page.locator("main").innerText();
  return cardLinePatterns
    .flatMap((pattern) => [...text.matchAll(pattern)])
    .map((match) => match[0]);
}

/** Case-insensitive: a requirement's rule sentence is printed under its label
 * only when it differs, so the same words can appear as the label itself,
 * capitalised. */
async function expectCardText(page: Page, pattern: RegExp): Promise<void> {
  const anyCase = new RegExp(pattern.source, `${pattern.flags}i`);
  await expect(page.getByText(anyCase).first()).toBeVisible();
}

async function sendMessage(page: Page, message: string): Promise<void> {
  const input = page.getByLabel(sourcing.chat.inputLabel, { exact: true });
  await input.fill(message);
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page
    .getByRole("button", { name: sourcing.chat.send, exact: true })
    .click();
  expect((await actionResponse).ok()).toBe(true);
}

/** Waits until the newest turn is answered: the input is free again, or a
 * question bundle is waiting. The page polls by itself; the periodic reload is
 * the safety net for a missed poll. */
async function waitForSettledTurn(page: Page): Promise<"questions" | "reply"> {
  const input = page.getByLabel(sourcing.chat.inputLabel, { exact: true });
  const answer = page.getByRole("button", {
    exact: true,
    name: sourcing.chat.questions.submit,
  });
  await expect(input).toBeDisabled({ timeout: 15_000 });
  const deadline = Date.now() + turnDeadlineMs;
  let lastReload = Date.now();
  while (Date.now() < deadline) {
    if (
      await page
        .getByText(chatErrorPattern)
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      throw new Error("The sourcing agent reported a failed turn.");
    }
    if (await answer.isVisible().catch(() => false)) return "questions";
    if (await input.isEnabled({ timeout: 2_000 }).catch(() => false)) {
      return "reply";
    }
    await page.waitForTimeout(2_000);
    if (Date.now() - lastReload >= 10_000) {
      await page.reload();
      lastReload = Date.now();
    }
  }
  throw new Error(`A turn did not settle within ${turnDeadlineMs / 1000}s.`);
}

async function answerBundle(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page
    .getByRole("button", { exact: true, name: sourcing.chat.questions.submit })
    .click();
  expect((await actionResponse).ok()).toBe(true);
}

/** Sends one sentence and answers any question bundle with its preselected
 * defaults. `expectedDefault`, when set, requires a bundle whose first round
 * has that option already checked. */
async function converse(
  page: Page,
  sentence: string,
  expectedDefault: RegExp | null = null,
): Promise<TurnRecord> {
  const started = Date.now();
  await sendMessage(page, sentence);
  let outcome = await waitForSettledTurn(page);
  let answeredBundles = 0;
  while (outcome === "questions") {
    if (answeredBundles >= 3) {
      throw new Error("The agent kept asking after three bundles.");
    }
    if (answeredBundles === 0 && expectedDefault !== null) {
      await expect(
        page.getByRole("radio", { name: expectedDefault }),
      ).toBeChecked();
    }
    await answerBundle(page);
    answeredBundles += 1;
    outcome = await waitForSettledTurn(page);
  }
  if (expectedDefault !== null) expect(answeredBundles).toBeGreaterThan(0);
  await page.reload();
  return {
    answeredBundles,
    cardLines: await cardLines(page),
    seconds: Math.round((Date.now() - started) / 1000),
    sentence,
  };
}

async function approveAndRun(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: sourcing.run.matchesToFindLabel })
    .click();
  await page.getByRole("option", { exact: true, name: "25" }).click();

  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
  const dialogTitle = page.getByText(sourcing.run.creditCapDialog.title, {
    exact: true,
  });
  if (await dialogTitle.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await page
      .getByRole("button", { name: sourcing.run.creditCapDialog.confirm })
      .click();
  }
  expect((await actionResponse).ok()).toBe(true);
}

const runCardTerminalPattern =
  /Scanned \d+.*(?:stopped: |before the search failed)/u;

async function waitForScanLine(
  page: Page,
  deadlineMs: number = scanDeadlineMs,
): Promise<string> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(10_000);
    await page.reload();
    const line = page.getByText(runCardTerminalPattern).first();
    if (await line.isVisible().catch(() => false)) {
      const text = (await line.innerText()).trim();
      if (text.includes("before the search failed")) {
        throw new Error(`The scan failed: ${text}`);
      }
      return text;
    }
  }
  throw new Error(
    `The scan did not finish within ${deadlineMs / 60_000} minutes.`,
  );
}

function parseRunLine(line: string): {
  creditsLine: string | null;
  credits: number | null;
} {
  const match = /· ([\d.,]+) credits/u.exec(line);
  const credits =
    match === null ? null : Number.parseFloat(match[1]!.replaceAll(",", ""));
  return {
    credits: credits === null || Number.isNaN(credits) ? null : credits,
    creditsLine: match === null ? null : match[0],
  };
}

async function tabCount(page: Page, prefix: RegExp): Promise<number | null> {
  const tab = page.getByRole("tab", { name: prefix }).first();
  if (!(await tab.isVisible().catch(() => false))) return null;
  const match = /\((\d+)\)/u.exec(await tab.innerText());
  return match === null ? null : Number.parseInt(match[1]!, 10);
}

// "Raised Series C · Mar 2026", "Raised Mar 2026", "Went public · Mar 2026" on a
// passing requirement, "Last raised ..." on a failing one.
const roundCaptionPattern =
  /(?:Last raised|Raised|Went public)(?: (?:Pre-seed|Seed|Series [A-H]|Growth))?(?: ·)? [A-Z][a-z]{2,3} \d{4}/gu;

async function readCaptions(page: Page): Promise<{
  age: string[];
  gender: string[];
  notKnown: number;
  round: { match: string[]; nearMiss: string[] };
  stage: string[];
}> {
  const age: string[] = [];
  const gender: string[] = [];
  const stage: string[] = [];
  const round: { match: string[]; nearMiss: string[] } = {
    match: [],
    nearMiss: [],
  };
  let notKnown = 0;
  // Each band is loaded by address, not by clicking its tab: a click swaps the
  // rows in a transition, and reading straight after it finds the page empty
  // or still showing the other band. The address also names the Review step,
  // which is the only step that renders the rows, and the Cards view, which
  // shows every candidate's evidence at once where Focus shows one.
  const bands = [
    { band: "match", tabName: /^Matches \(/u },
    { band: "near_miss", tabName: /^Near misses \(/u },
  ] as const;
  for (const { band, tabName } of bands) {
    const address = new URL(page.url());
    address.searchParams.set("step", "review");
    address.searchParams.set("resultsBand", band);
    address.searchParams.set("resultsPageSize", "100");
    address.searchParams.set("resultsView", "cards");
    await page.goto(address.toString());
    const tab = page.getByRole("tab", { name: tabName }).first();
    await tab.waitFor({ state: "visible", timeout: 30_000 });
    const listed = /\((\d+)\)/u.exec(await tab.innerText());
    if (listed === null || Number.parseInt(listed[1]!, 10) === 0) continue;
    // At least one person.
    await expect
      .poll(async () => page.getByRole("article").count(), { timeout: 30_000 })
      .toBeGreaterThan(0);
    const text = (await page.getByRole("article").allInnerTexts()).join("\n");
    age.push(
      ...[
        ...text.matchAll(
          /(?:about|at least) \d+ · from (?:degree dates|high school dates|first job)/gu,
        ),
      ].map((match) => match[0]),
    );
    gender.push(
      ...[...text.matchAll(/Likely (?:male|female) · from first name/gu)].map(
        (match) => match[0],
      ),
    );
    stage.push(
      ...[
        ...text.matchAll(
          /(?:Pre-seed|Seed|Series [A-H]|Growth|IPO) (?:while there|today)/gu,
        ),
      ].map((match) => match[0]),
    );
    round[band === "match" ? "match" : "nearMiss"].push(
      ...[...text.matchAll(roundCaptionPattern)].map((match) => match[0]),
    );
    notKnown += [...text.matchAll(/· Not known/gu)].length;
  }
  return { age, gender, notKnown, round, stage };
}

async function readKeptRequirementStatuses(
  roleId: string,
): Promise<ScanRecord["keptRequirementStatuses"]> {
  return withOwnerClient(async (owner) => {
    const found = await owner.query<{
      count: string;
      requirementId: string;
      status: string;
    }>(
      `select requirement->>'id' as "requirementId",
              requirement->>'status' as status,
              count(*)::text as count
       from app.sourcing_run_results as result_row
       join app.sourcing_runs as run_row on run_row.id = result_row.sourcing_run_id
       join app.candidate_evaluations as evaluation
         on evaluation.sourcing_run_result_id = result_row.id
       cross join lateral jsonb_array_elements(
         evaluation.checklist_evidence_json -> 'requirements'
       ) as requirement
       where run_row.role_id = $1::uuid
         and result_row.eligibility <> 'filtered'
         and evaluation.checklist_evidence_json is not null
       group by 1, 2
       order by 1, 2`,
      [roleId],
    );
    return found.rows.map((row) => ({
      count: Number.parseInt(row.count, 10),
      requirementId: row.requirementId,
      status: row.status,
    }));
  });
}

/** The predicates of the Role's current strategy version, without the
 * definitions' names (a name could carry a company). */
async function readStoredDefinitionPredicates(
  roleId: string,
): Promise<readonly unknown[]> {
  return withOwnerClient(async (owner) => {
    const found = await owner.query<{ predicates: readonly unknown[] | null }>(
      `select jsonb_path_query_array(version_row.filters_json, '$.definitions[*].predicate') as predicates
       from app.strategies as strategy_row
       join app.strategy_versions as version_row on version_row.id = strategy_row.current_version_id
       where strategy_row.role_id = $1::uuid`,
      [roleId],
    );
    return found.rows[0]?.predicates ?? [];
  });
}

/** One row per kept person and definition requirement, with the window
 * computed in SQL: Postgres clamps a month subtraction to the month's last
 * day, as the evaluator's calendar-day arithmetic does. */
async function readRoundEvidence(
  roleId: string,
  months: number,
): Promise<readonly RoundEvidenceRow[]> {
  return withOwnerClient(async (owner) => {
    const found = await owner.query<RoundEvidenceRow>(
      `select result_row.band,
              requirement->>'status' as status,
              requirement->'evidence'->>'companyStage' as "companyStage",
              requirement->'evidence'->>'companyRoundOn' as "companyRoundOn",
              run_row.pool_as_of_date::text as "poolAsOfDate",
              (run_row.pool_as_of_date - make_interval(months => $2::int))::date::text as "windowStart",
              (requirement->'evidence'->>'companyRoundOn')::date
                >= (run_row.pool_as_of_date - make_interval(months => $2::int))::date as "inWindow"
       from app.sourcing_run_results as result_row
       join app.sourcing_runs as run_row on run_row.id = result_row.sourcing_run_id
       join app.candidate_evaluations as evaluation
         on evaluation.sourcing_run_result_id = result_row.id
       cross join lateral jsonb_array_elements(
         evaluation.checklist_evidence_json -> 'requirements'
       ) as requirement
       where run_row.role_id = $1::uuid
         and result_row.eligibility <> 'filtered'
         and evaluation.checklist_evidence_json is not null
         and requirement->'evidence'->>'definitionId' is not null`,
      [roleId, months],
    );
    return found.rows;
  });
}

async function readRunSpend(roleId: string): Promise<SpendRecord> {
  return withOwnerClient(async (owner) => {
    const runs = await owner.query<{
      companyCreditsUsedMilli: string | null;
      creditsUsedMilli: string | null;
      pages: string;
      scannedCount: number | null;
      stopReason: string | null;
    }>(
      `select run_row.stop_reason as "stopReason",
              run_row.scanned_count as "scannedCount",
              run_row.credits_used_milli::text as "creditsUsedMilli",
              run_row.company_credits_used_milli::text as "companyCreditsUsedMilli",
              (select count(*) from app.sourcing_run_pages as page_row
                where page_row.sourcing_run_id = run_row.id)::text as pages
       from app.sourcing_runs as run_row
       where run_row.role_id = $1::uuid
       order by run_row.created_at, run_row.id`,
      [roleId],
    );
    const facts = await owner.query<{ count: string; historyStatus: string }>(
      `select history_status as "historyStatus", count(*)::text as count
       from app.company_facts
       group by 1
       order by 1`,
    );
    const number = (value: string | null): number | null =>
      value === null ? null : Number.parseInt(value, 10);
    return {
      companyFactsByHistoryStatus: facts.rows.map((row) => ({
        count: Number.parseInt(row.count, 10),
        historyStatus: row.historyStatus,
      })),
      runs: runs.rows.map((row) => ({
        companyCreditsUsedMilli: number(row.companyCreditsUsedMilli),
        creditsUsedMilli: number(row.creditsUsedMilli),
        pages: Number.parseInt(row.pages, 10),
        scannedCount: row.scannedCount,
        stopReason: row.stopReason,
      })),
    };
  });
}

function summarizeMilestone(
  rows: readonly RoundEvidenceRow[],
): MilestoneRecord {
  return {
    decided: rows.filter((row) => ["near", "pass"].includes(row.status)).length,
    kept: rows.length,
    notKnown: rows.filter((row) => row.status === "unverified").length,
    poolAsOfDate: rows[0]?.poolAsOfDate ?? null,
    rounds: rows
      .filter((row) => row.companyRoundOn !== null)
      .map((row) => ({
        band: row.band,
        companyRoundOn: row.companyRoundOn,
        companyStage: row.companyStage,
        inWindow: row.inWindow,
        status: row.status,
      })),
    windowStart: rows[0]?.windowStart ?? null,
  };
}

async function runScan(
  page: Page,
  roleId: string,
  label: string,
  deadlineMs?: number,
): Promise<ScanRecord> {
  await approveAndRun(page);
  const runCardLine = await waitForScanLine(page, deadlineMs);
  const { credits, creditsLine } = parseRunLine(runCardLine);
  if (credits !== null) {
    expect(credits).toBeLessThanOrEqual(
      sourcingRunDefaultCreditCapMilli / 1000,
    );
  }
  const captions = await readCaptions(page);
  const scan: ScanRecord = {
    ageCaptions: captions.age,
    creditsLine,
    genderCaptions: captions.gender,
    keptRequirementStatuses: await readKeptRequirementStatuses(roleId),
    matchCount: await tabCount(page, /^Matches \(/u),
    nearMissCount: await tabCount(page, /^Near misses \(/u),
    notKnownCount: captions.notKnown,
    roundCaptions: captions.round,
    runCardLine,
    stageCaptions: captions.stage,
  };
  report.roles[label]!.scan = scan;
  return scan;
}

test.describe.configure({ mode: "serial" });

const milestoneWindowMonths = 12;
const milestoneScanDeadlineMs = 60 * 60_000;
const ownerSentence =
  "find me an sdr in NYC thar are working at companies that have raised serias C in the past year";
const fallbackSentence =
  "find me sdrs that are working at companies that have raised series C in the past year";

/** Sends one funding-milestone sentence, checks the Checklist card and the
 * stored definition, runs one scan inside the run cap and checks the stored
 * round evidence of every Match. Near-miss rounds are reported, not asserted:
 * a Near-miss can have its round inside the window (a stint or growth bar that
 * is only near). */
async function milestoneRole(
  page: Page,
  memberId: string,
  testInfo: TestInfo,
  label: "D" | "E",
  sentence: string,
): Promise<void> {
  test.setTimeout(75 * 60_000);
  const fixture = await createSourcingFixture(memberId);
  report.roles[label] = { turns: [] };
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  report.roles[label].turns.push(await converse(page, sentence));
  await expectCardText(page, /raised Series C in the last 12 months/u);
  // The note renders only when the window is set, so the sentence above is the
  // definition's own and not a label the model wrote.
  await expect(
    page.getByText(sourcing.checklist.definitions.raisedWithinNote, {
      exact: true,
    }),
  ).toBeVisible();

  const predicates = (await readStoredDefinitionPredicates(
    fixture.roleId,
  )) as readonly Readonly<{
    fundingStages: readonly string[] | null;
    raisedWithinMonths: number | null;
  }>[];
  const windowed = predicates.filter(
    (predicate) => predicate.raisedWithinMonths !== null,
  );
  expect(windowed).toHaveLength(1);
  expect(windowed[0]!.raisedWithinMonths).toBe(milestoneWindowMonths);
  expect(windowed[0]!.fundingStages).toEqual(["series_c"]);

  const scan = await runScan(
    page,
    fixture.roleId,
    label,
    milestoneScanDeadlineMs,
  );
  expect(scan.runCardLine).toMatch(/stopped: /u);

  const evidence = await readRoundEvidence(
    fixture.roleId,
    milestoneWindowMonths,
  );
  const milestone = summarizeMilestone(evidence);
  const matches = evidence.filter((row) => row.band === "match");
  expect(matches.length).toBeGreaterThan(0);
  for (const row of matches) {
    expect(row.status).toBe("pass");
    expect(row.companyStage).toBe("series_c");
    expect(row.companyRoundOn).not.toBeNull();
    expect(row.inWindow).toBe(true);
  }
  for (const row of evidence.filter((entry) => entry.status === "unverified")) {
    expect(row.companyRoundOn).toBeNull();
  }

  expect(scan.roundCaptions.match.length).toBeGreaterThan(0);
  for (const caption of scan.roundCaptions.match) {
    expect(caption).toMatch(/^Raised Series C · [A-Z][a-z]{2,3} \d{4}$/u);
  }
  for (const caption of [
    ...scan.roundCaptions.match,
    ...scan.roundCaptions.nearMiss,
  ]) {
    expect(caption.startsWith("Last raised")).toBe(false);
  }

  report.roles[label].scan = {
    ...scan,
    definitionPredicates: predicates,
    milestone,
    spend: await readRunSpend(fixture.roleId),
  };
  writeReport();
  await testInfo.attach("report.json", {
    body: JSON.stringify(report.roles[label], null, 2),
    contentType: "application/json",
  });
}

test.describe("attribute and funding-milestone requirements through the real workers (PRO-314, PRO-319)", () => {
  test.setTimeout(45 * 60_000);

  test.beforeAll(async () => {
    const up =
      (await reachable(workflowsHealthUrl, true)) &&
      (await reachable(inngestUrl, false));
    test.skip(
      !up,
      "The workflows app (3001) and the Inngest Dev Server (8288) must both be running.",
    );
  });

  test.afterAll(async () => {
    report.companyFactRoundTypes = await withOwnerClient(async (owner) => {
      const found = await owner.query<{ count: string; lastRoundType: string }>(
        `select last_round_type as "lastRoundType", count(*)::text as count
         from app.company_facts
         where last_round_type is not null
         group by 1
         order by 2 desc, 1`,
      );
      return found.rows.map((row) => ({
        count: Number.parseInt(row.count, 10),
        lastRoundType: row.lastRoundType,
      }));
    }).catch(() => []);
    writeReport();
  });

  test("Role A: each sentence produces the expected Checklist card text", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    report.roles.A = { turns: [] };
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    const turns = report.roles.A.turns;

    turns.push(await converse(page, "SDRs in New York"));

    turns.push(await converse(page, "they should be young", /Under 30/u));
    await expectCardText(page, /at most 29 years old \(estimated\)/u);
    await expect(
      page.getByText("Estimated", { exact: true }).first(),
    ).toBeVisible();
    await expectCardText(
      page,
      /Up to 17 years of experience, or none recorded/u,
    );

    turns.push(await converse(page, "actually make it under 22"));
    await expectCardText(page, /at most 21 years old \(estimated\)/u);
    await expectCardText(page, /Up to 9 years of experience/u);

    turns.push(await converse(page, "make that 21 to 25"));
    await expectCardText(page, /21–25 years old \(estimated\)/u);
    await expectCardText(page, /Up to 13 years of experience/u);

    turns.push(
      await converse(page, "they should have worked for at least 3 years"),
    );
    await expectCardText(page, /at least 3 years of experience/u);

    turns.push(
      await converse(page, "they should have graduated in the last 5 years"),
    );
    await expectCardText(page, /at most 5 years since graduating/u);

    turns.push(await converse(page, "they should be female"));
    await expectCardText(page, /inferred gender from the name: female/u);
    await expect(
      page.getByText("Inferred from first name", { exact: true }).first(),
    ).toBeVisible();

    turns.push(
      await converse(page, "they should be working at a Series C startup"),
    );
    await expectCardText(page, /Series C stage/u);

    turns.push(await converse(page, "at a company with 50 to 200 employees"));
    await expectCardText(page, /50–200 people/u);

    writeReport();
    await testInfo.attach("report.json", {
      body: JSON.stringify(report.roles.A, null, 2),
      contentType: "application/json",
    });
  });

  test("Role B: Series C for three years, female, then a scan inside the run cap", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    report.roles.B = { turns: [] };
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    report.roles.B.turns.push(
      await converse(
        page,
        "SDRs who have worked at Series C startups for the last 3 years and they should be female",
      ),
    );
    await expectCardText(page, /Series C stage/u);
    await expectCardText(page, /for at least 3 years/u);
    await expectCardText(page, /inferred gender from the name: female/u);

    const scan = await runScan(page, fixture.roleId, "B");
    expect(scan.runCardLine).toMatch(/stopped: /u);
    expect(scan.genderCaptions.length).toBeGreaterThan(0);
    expect(
      scan.genderCaptions.every((caption) => /Likely female/u.test(caption)),
    ).toBe(true);
    for (const caption of scan.stageCaptions) {
      expect(caption).toMatch(/^Series C (?:while there|today)$/u);
    }

    writeReport();
    await testInfo.attach("report.json", {
      body: JSON.stringify(report.roles.B, null, 2),
      contentType: "application/json",
    });
  });

  test("Role C: under 25 and male, then a scan inside the run cap", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    report.roles.C = { turns: [] };
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    report.roles.C.turns.push(
      await converse(page, "SDRs in New York who are under 25 and male"),
    );
    await expectCardText(page, /at most 24 years old \(estimated\)/u);
    await expectCardText(page, /inferred gender from the name: male/u);
    await expectCardText(
      page,
      /Up to 12 years of experience, or none recorded/u,
    );

    const scan = await runScan(page, fixture.roleId, "C");
    expect(scan.runCardLine).toMatch(/stopped: /u);
    expect(scan.ageCaptions.length).toBeGreaterThan(0);
    expect(scan.genderCaptions.length).toBeGreaterThan(0);
    expect(
      scan.genderCaptions.every((caption) => /Likely male/u.test(caption)),
    ).toBe(true);

    writeReport();
    await testInfo.attach("report.json", {
      body: JSON.stringify(report.roles.C, null, 2),
      contentType: "application/json",
    });
  });

  test("Role D: the owner's sentence drafts a Series C round in the last 12 months, then a scan inside the run cap", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await milestoneRole(
      page,
      syntheticSession.ids.memberId,
      testInfo,
      "D",
      ownerSentence,
    );
  });

  test("Role E: the same request without a city (fallback; run only when the city run finds no Match)", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await milestoneRole(
      page,
      syntheticSession.ids.memberId,
      testInfo,
      "E",
      fallbackSentence,
    );
  });
});
