import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseAutonomousSourcingTargetListConcurrencyArguments } from "./verify-autonomous-sourcing-target-list-concurrency.js";

test("target list race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingTargetListConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  for (const args of [
    [],
    ["--database-port=54322"],
    ["--confirm-disposable-local"],
    ["--database-port=54323", "--confirm-disposable-local"],
    ["--database-port=54322", "--database-port=54322"],
    ["--database-port=54322", "--confirm-disposable-local", "--extra"],
  ])
    assert.equal(
      parseAutonomousSourcingTargetListConcurrencyArguments(args),
      false,
    );
});

test("the lane races a pin against the persona plan that drops a low-approval company, in both orders", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(source.indexOf("async function main()"));
  assert.ok(
    lane.indexOf("await planningRace(") <
      lane.indexOf("await pinDuringPlanning("),
    "the pin race runs beside the planning race, after it",
  );
  const race = source.slice(
    source.indexOf("async function pinDuringPlanning("),
    source.indexOf("async function excludeAfterDispatch("),
  );
  // The plan holds the cycle first: the stale pin is refused and the company stays dropped.
  assert.match(
    race,
    /assert\.equal\(refused\.rows\[0\]\?\.outcome, "state_conflict"\)/u,
  );
  assert.match(race, /reason: "low_approval",\s+status: "dropped"/u);
  // The pin holds it first: the company is planned and never dropped.
  assert.match(race, /status: "queued"/u);
  assert.match(race, /assert\.equal\(keptAudit\.rows\[0\]\?\.rows, 0\)/u);
  // Both blocks are proven with pg_blocking_pids, never with a sleep.
  assert.equal(race.match(/await blocked\(owner,/gu)?.length, 2);
});

test("the lane races the market tables after the target list races, each proven by who it waits for", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(source.indexOf("async function main()"));
  const scenarios = [
    "twoRolesConfirmOneCompany",
    "oppositeOrderMerges",
    "reviveByTwoRoles",
    "passAgainstConfirmation",
    "twoReservationsAtTheCap",
    "reserveAgainstSettle",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the six market scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await deadLetterBeforeRecord(") < positions[0]!,
    "and after the last target list race",
  );
  for (const [index, name] of scenarios.entries()) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf(
        scenarios[index + 1] === undefined
          ? "async function backfillReset("
          : `async function ${scenarios[index + 1]}(`,
      ),
    );
    assert.ok(
      body.match(/await blockedBy\(/gu),
      `${name} proves its wait with pg_blocking_pids`,
    );
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
  }
  // Every wait names its holder: two companies' sessions, the pass, a reservation.
  const market = source.slice(
    source.indexOf("async function twoRolesConfirmOneCompany("),
    source.indexOf("async function backfillReset("),
  );
  assert.equal(market.match(/await blockedBy\(owner,/gu)?.length, 6);
});

test("the lane races the headcount backfill after the market tables, each proven by who it waits for", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(source.indexOf("async function main()"));
  const scenarios = [
    "twoConfirmsWithOneKey",
    "twoKeysWhileOneRequestIsActive",
    "twoAdmissionsFromOneClaim",
    "staleClaimAgainstFreshClaim",
    "admissionAgainstTheDormancyPass",
    "admissionAgainstAnotherPurposeAtTheCap",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the six backfill scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await reserveAgainstSettle(") < positions[0]!,
    "after the last market scenario, whose run row they share",
  );
  assert.ok(
    lane.indexOf("await backfillReset(owner)") <
      lane.indexOf("await twoMembers("),
    "and a run that failed in one of them is cleared before the lane starts",
  );
  for (const [index, name] of scenarios.entries()) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf(
        scenarios[index + 1] === undefined
          ? "async function main()"
          : `async function ${scenarios[index + 1]}(`,
      ),
    );
    assert.equal(
      body.match(/await blockedBy\(owner,/gu)?.length,
      1,
      `${name} proves its one wait with pg_blocking_pids`,
    );
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
  }
  // The two doors that race a market row are proven in both orders.
  const pass = source.slice(
    source.indexOf("async function admissionAgainstTheDormancyPass("),
    source.indexOf("async function seedCapEdge("),
  );
  assert.match(pass, /for \(const passFirst of \[true, false\]\)/u);
  const edge = source.slice(
    source.indexOf("async function admissionAgainstAnotherPurposeAtTheCap("),
    source.indexOf("async function main()"),
  );
  assert.match(edge, /for \(const newsFirst of \[true, false\]\)/u);
  // The answers are exact: the refusals that end the races.
  assert.match(source, /outcome: "active_request_exists"/u);
  assert.match(source, /outcome: "already_dispatched"/u);
  assert.match(source, /outcome: "stale"/u);
  assert.match(
    edge,
    /assert\.equal\(answered\.rows\[0\]\?\.outcome, "cap_reached"\)/u,
  );
});

test("the lane races the daily Exa snapshots after the backfill, each proven by who it waits for", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(
    source.indexOf("async function main()"),
    source.indexOf("// The daily Exa snapshots"),
  );
  const scenarios = [
    "twoDailyDoorsAtOnce",
    "twoBeginsAtTheCap",
    "lateCompleteAgainstTheInterruptingClaim",
    "dailyDoorAgainstARecord",
    "beginAgainstTheDormancyPass",
    "beginAgainstABackfillAdmissionAtTheCapEdge",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the six snapshot scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await admissionAgainstAnotherPurposeAtTheCap(") <
      positions[0]!,
    "after the last backfill scenario, whose run row they share",
  );
  assert.ok(
    lane.indexOf("await snapshotCleanup(owner)") <
      lane.indexOf("await twoMembers("),
    "and a run that failed in one of them is cleared before the lane starts",
  );
  for (const [index, name] of scenarios.entries()) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf(
        scenarios[index + 1] === undefined
          ? "// The market signals: the apply door"
          : `async function ${scenarios[index + 1]}(`,
      ),
    );
    assert.equal(
      body.match(/await blockedBy\(owner,/gu)?.length,
      1,
      `${name} proves its one wait with pg_blocking_pids`,
    );
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
  }
  // The doors that race a row of the day are proven in both orders.
  for (const [name, variable] of [
    ["lateCompleteAgainstTheInterruptingClaim", "completeFirst"],
    ["dailyDoorAgainstARecord", "doorFirst"],
    ["beginAgainstTheDormancyPass", "passFirst"],
    ["beginAgainstABackfillAdmissionAtTheCapEdge", "beginFirst"],
  ] as const) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf("\n}\n", source.indexOf(`async function ${name}(`)),
    );
    assert.match(
      body,
      new RegExp(`for \\(const ${variable} of \\[true, false\\]\\)`, "u"),
    );
  }
  // The answers are exact: the refusals and the single settle that end the races.
  assert.match(source, /outcome: "already_enqueued"/u);
  assert.match(source, /outcome: "cap_reached",\s+snapshot_id: null/u);
  assert.match(source, /completeFirst \? "stale" : "interrupted"/u);
  assert.match(source, /completeFirst \? "claimed" : "unchanged"/u);
  assert.match(source, /snapshots: "uncertain"/u);
  assert.match(source, /snapshots: "observed"/u);
});

test("the lane races the market signals after the daily snapshots, each proven by who it waits for", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(
    source.indexOf("async function main()"),
    source.indexOf("// The daily Exa snapshots"),
  );
  const scenarios = [
    "twoAppliesFromOneRead",
    "applyAgainstTheDormancyPass",
    "applyAgainstARecordedAnswer",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the three signal scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await beginAgainstABackfillAdmissionAtTheCapEdge(") <
      positions[0]!,
    "after the last snapshot scenario, whose company and run row they share",
  );
  for (const [index, name] of scenarios.entries()) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf(
        scenarios[index + 1] === undefined
          ? "// The market news research"
          : `async function ${scenarios[index + 1]}(`,
      ),
    );
    assert.equal(
      body.match(/await blockedBy\(owner,/gu)?.length,
      1,
      `${name} proves its one wait with pg_blocking_pids`,
    );
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
  }
  // Each scenario that races another door runs both orders, and the waiting door's answer is
  // awaited, so a deadlock (40P01) rejects it and fails the lane.
  for (const [name, variable] of [
    ["applyAgainstTheDormancyPass", "passFirst"],
    ["applyAgainstARecordedAnswer", "recordFirst"],
  ] as const) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf("\n}\n", source.indexOf(`async function ${name}(`)),
    );
    assert.match(
      body,
      new RegExp(`for \\(const ${variable} of \\[true, false\\]\\)`, "u"),
    );
    assert.match(body, /const answered = await waiting;/u);
  }
  // The answers and the final rows are exact.
  assert.match(source, /outcome: "stale"/u);
  assert.match(source, /changes: "gained\/rule_true"/u);
  assert.match(source, /passFirst \? "stale" : "settled"/u);
  assert.match(source, /recordFirst \? "stale" : "recorded"/u);
  // The cleanup lifts the change log's guard for its own transaction and deletes the child
  // rows before the companies.
  const cleanup = source.slice(
    source.indexOf("async function snapshotCleanup("),
    source.indexOf("async function snapshotCompany("),
  );
  assert.ok(
    cleanup.indexOf("delete from app.market_signal_changes") <
      cleanup.indexOf("delete from app.market_signals ") &&
      cleanup.indexOf("delete from app.market_signals ") <
        cleanup.indexOf("delete from app.market_companies"),
  );
  assert.ok(
    cleanup.indexOf("disable trigger market_signal_changes_immutable") <
      cleanup.indexOf("delete from app.market_signal_changes") &&
      cleanup.indexOf("delete from app.market_signal_changes") <
        cleanup.indexOf("enable trigger market_signal_changes_immutable"),
  );
});

test("the lane races the market news research after the market signals, each proven by who it waits for", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(
    source.indexOf("async function main()"),
    source.indexOf("// The daily Exa snapshots"),
  );
  const scenarios = [
    "twoNewsEnqueues",
    "twoAnswersWithOneEvent",
    "newsAnswerAgainstAnApply",
    "newsConfirmationAgainstARoleConfirmation",
    "newsAnswerAgainstTheDormancyPass",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the five news scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await applyAgainstARecordedAnswer(") < positions[0]!,
    "after the last signals scenario, whose company and run row they share",
  );
  for (const [index, name] of scenarios.entries()) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf(
        scenarios[index + 1] === undefined
          ? "// The market group of a Role's target list"
          : `async function ${scenarios[index + 1]}(`,
      ),
    );
    assert.equal(
      body.match(/await blockedBy\(owner,/gu)?.length,
      1,
      `${name} proves its one wait with pg_blocking_pids`,
    );
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
    assert.match(body, /const answered = await waiting;/u);
  }
  // The scenarios that race another door run both orders.
  for (const [name, variable] of [
    ["newsAnswerAgainstAnApply", "recordFirst"],
    ["newsConfirmationAgainstARoleConfirmation", "newsFirst"],
    ["newsAnswerAgainstTheDormancyPass", "passFirst"],
  ] as const) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf("\n}\n", source.indexOf(`async function ${name}(`)),
    );
    assert.match(
      body,
      new RegExp(`for \\(const ${variable} of \\[true, false\\]\\)`, "u"),
    );
  }
  // The answers and the final rows are exact.
  assert.match(source, /outcome: "already_enqueued"/u);
  assert.match(
    source,
    /tasks: "company\/recorded\/1\/0,industry\/recorded\/0\/1"/u,
  );
  assert.match(source, /recordFirst \? "stale" : "recorded"/u);
  assert.match(source, /newsFirst \? "news_event" : "role_target"/u);
  assert.match(source, /passFirst \? "settled" : "recorded"/u);
  // The cleanup runs first, deletes the candidates before their tasks and the tasks, signals
  // and reservations before the companies and the run row, and puts the prompt back to active,
  // as the activation migration left it.
  const snapshots = source.slice(
    source.indexOf("async function snapshotCleanup("),
    source.indexOf("async function snapshotCompany("),
  );
  assert.ok(
    snapshots.indexOf("await newsCleanup(owner)") <
      snapshots.indexOf('await owner.query("begin")'),
  );
  const cleanup = source.slice(
    source.indexOf("async function newsCleanup("),
    source.indexOf("async function activateNewsPrompt("),
  );
  const order = [
    "delete from app.market_news_company_candidates",
    "delete from app.market_news_tasks",
    "delete from app.market_signal_changes",
    "delete from app.market_signals ",
    "delete from app.market_refresh_spend_reservations where market_company_id",
    "delete from app.market_companies",
    "delete from app.job_runs where job_type='research-market-news-v1'",
    "delete from app.ai_runs where capability='market_news_research'",
    "update app.ai_prompt_versions set activated_at=",
  ].map((statement) => cleanup.indexOf(statement));
  assert.ok(order.every((position) => position > -1));
  assert.deepEqual(
    order,
    [...order].sort((left, right) => left - right),
  );
  // The prompt goes back to the stamp the activation migration gave it, so the pgTAP suite that
  // runs after this lane still finds the database as migrated.
  assert.match(
    cleanup,
    /select applied_at from app\.schema_revisions where revision='20261129142623'/u,
  );
  assert.ok(
    cleanup.indexOf("disable trigger market_signal_changes_immutable") <
      cleanup.indexOf("delete from app.market_signal_changes") &&
      cleanup.indexOf("delete from app.market_signal_changes") <
        cleanup.indexOf("enable trigger market_signal_changes_immutable"),
  );
});

test("the lane races the market group after the market news research, each proven by who it waits for or that it waits for nobody", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(
    source.indexOf("async function main()"),
    source.indexOf("// The daily Exa snapshots"),
  );
  const scenarios = [
    "claimAgainstABuildMerge",
    "claimAgainstAMergeInOppositeOrder",
    "claimAgainstAMarketDoor",
    "applyMarkerAgainstADispatch",
    "claimAgainstARemoval",
    "twoClaimsSelectOneCompany",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the six market group scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await newsAnswerAgainstTheDormancyPass(") < positions[0]!,
    "after the last news scenario, whose companies and run row they share",
  );
  const bodyOf = (name: string, index: number) =>
    source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf(
        scenarios[index + 1] === undefined
          ? "\nif (\n  process.argv[1]"
          : `async function ${scenarios[index + 1]}(`,
      ),
    );
  for (const [index, name] of scenarios.entries()) {
    assert.doesNotMatch(
      bodyOf(name, index),
      /setTimeout/u,
      `${name} never sleeps`,
    );
  }
  // The two races on a shared lock prove their one wait by who holds it, in both orders.
  for (const [name, variable] of [
    ["claimAgainstABuildMerge", "claimFirst"],
    ["claimAgainstARemoval", "claimFirst"],
  ] as const) {
    const body = bodyOf(name, scenarios.indexOf(name));
    assert.equal(
      body.match(/await blockedBy\(owner,/gu)?.length,
      1,
      `${name} proves its one wait with pg_blocking_pids`,
    );
    assert.match(
      body,
      new RegExp(`for \\(const ${variable} of \\[true, false\\]\\)`, "u"),
    );
    assert.match(body, /const answered = await waiting;/u);
  }
  // Two doors that list the same companies in opposite order share the Role row, so the second
  // waits for the first, which waits only for the session that stops it between two inserts. The
  // scenario records both waits, then lets the stopper go and requires that neither door ends in a
  // deadlock, and that the rows are exact in both orders.
  const opposite = bodyOf(
    "claimAgainstAMergeInOppositeOrder",
    scenarios.indexOf("claimAgainstAMergeInOppositeOrder"),
  );
  assert.match(opposite, /for \(const claimFirst of \[true, false\]\)/u);
  assert.ok(
    /^async function blockers\(owner: Client, pid: number\) \{\n {2}const state = await owner\.query<\{ pids: number\[\] \}>\(\n {4}"select pg_blocking_pids/u.test(
      source.slice(source.indexOf("async function blockers(")),
    ),
    "the waits are read with pg_blocking_pids",
  );
  assert.match(
    opposite,
    /holderOnGate: \(await blockers\(owner, holderPid\)\)/u,
  );
  assert.match(
    opposite,
    /waiterOnHolder: \(await blockers\(owner, waiterPid\)\)/u,
  );
  assert.match(opposite, /claim: undefined, merge: undefined/u);
  assert.match(
    opposite,
    /assert\.deepEqual\(waits, \{ holderOnGate: true, waiterOnHolder: true \}\)/u,
  );
  assert.match(
    opposite,
    /groups: claimFirst \? "market,recommended" : "recommended"/u,
  );
  assert.match(
    opposite,
    /\[1, c, "Lane Opposite C"\],\s*\[2, b, "Lane Opposite B"\],\s*\[3, a, "Lane Opposite A"\]/u,
  );
  assert.doesNotMatch(opposite, /await blockedBy\(/u);
  // The claim takes no market row lock, so against every door that writes a market row, and
  // against another Role's claim, nobody waits: the second door answers while the first holds
  // its transaction, and neither a deadlock nor a unique violation is raised.
  for (const name of [
    "claimAgainstAMarketDoor",
    "applyMarkerAgainstADispatch",
    "twoClaimsSelectOneCompany",
  ]) {
    const body = bodyOf(name, scenarios.indexOf(name));
    assert.doesNotMatch(body, /blockedBy\(/u, `${name} waits for nobody`);
    assert.match(body, /\[0, 0\]/u);
    assert.match(body, /code: undefined/u);
  }
  const doors = bodyOf(
    "claimAgainstAMarketDoor",
    scenarios.indexOf("claimAgainstAMarketDoor"),
  );
  assert.match(
    doors,
    /for \(const door of \["apply", "complete", "pass", "news"\] as const\)/u,
  );
  assert.match(doors, /for \(const doorFirst of \[true, false\]\)/u);
  const marker = bodyOf(
    "applyMarkerAgainstADispatch",
    scenarios.indexOf("applyMarkerAgainstADispatch"),
  );
  assert.match(marker, /for \(const applyFirst of \[true, false\]\)/u);
  assert.match(marker, /armed_after_dispatch: !applyFirst/u);
  assert.match(marker, /kinds: "\{\}"/u);
  // The answers and the final rows are exact.
  assert.match(
    source,
    /groups: claimFirst \? "market,recommended" : "recommended"/u,
  );
  assert.match(
    source,
    /assert\.equal\(proposal\.rows\[0\]\?\.merge, claimFirst \? "merged" : "added"\)/u,
  );
  // The cleanup of the scenarios' companies clears the stamp that names a signal before it deletes
  // the change rows, the signals and the companies, children before parents, and so do the two
  // cleanups of the scenarios before them.
  for (const [start, end] of [
    [
      "async function marketGroupCleanup(",
      "async function marketGroupCompany(",
    ],
    ["async function newsCleanup(", "async function activateNewsPrompt("],
    ["async function snapshotCleanup(", "async function snapshotCompany("],
  ] as const) {
    const cleanup = source.slice(source.indexOf(start), source.indexOf(end));
    const order = [
      "set queue_first_signal_at=null, queue_first_signal_id=null",
      "delete from app.market_signal_changes",
      "delete from app.market_signals ",
      "delete from app.market_companies",
    ].map((statement) => cleanup.indexOf(statement));
    assert.ok(
      order.every((position) => position > -1),
      start,
    );
    assert.deepEqual(
      order,
      [...order].sort((left, right) => left - right),
      start,
    );
  }
  const snapshots = source.slice(
    source.indexOf("async function snapshotCleanup("),
    source.indexOf("async function snapshotCompany("),
  );
  assert.ok(
    snapshots.indexOf("await marketGroupCleanup(owner)") <
      snapshots.indexOf("await newsCleanup(owner)"),
  );
});

test("the lane races a Member's listing day after the market group, each wait proven by who holds the company's row", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(
    source.indexOf("async function main()"),
    source.indexOf("// The daily Exa snapshots"),
  );
  const scenarios = [
    "memberSetAgainstAnApply",
    "memberSetAgainstTheDormancyPass",
    "memberSetAgainstARecordedAnswer",
    "memberSetAgainstANewsListing",
    "twoMemberSetsWithOneLockVersion",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the five listing scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await twoClaimsSelectOneCompany(") < positions[0]!,
    "after the last market group scenario, whose companies they do not share",
  );
  // They follow the invocation of main(), so no earlier scenario's body takes them in.
  const section = source.slice(
    source.indexOf("// A Member's listing day of a market company."),
    source.indexOf("// The company stage: a stage row is the last lock"),
  );
  assert.ok(
    source.indexOf("process.argv[1]") <
      source.indexOf("// A Member's listing day of a market company."),
  );
  const bodyOf = (name: string, index: number) =>
    section.slice(
      section.indexOf(`async function ${name}(`),
      scenarios[index + 1] === undefined
        ? undefined
        : section.indexOf(`async function ${scenarios[index + 1]}(`),
    );
  for (const [index, name] of scenarios.entries()) {
    const body = bodyOf(name, index);
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
    assert.equal(
      body.match(/await blockedBy\(owner,/gu)?.length,
      1,
      `${name} proves its one wait with pg_blocking_pids`,
    );
    assert.match(body, /const answered = await waiting;/u);
    assert.match(body, /await first\.query\("rollback"\);/u);
    assert.match(body, /listingState\(owner,/u);
  }
  // Four races in both orders, each answered with the exact outcome of the door that waited.
  for (const [name, order] of [
    ["memberSetAgainstAnApply", "memberFirst"],
    ["memberSetAgainstTheDormancyPass", "memberFirst"],
    ["memberSetAgainstARecordedAnswer", "memberFirst"],
    ["memberSetAgainstANewsListing", "recordFirst"],
  ] as const) {
    const body = bodyOf(name, scenarios.indexOf(name));
    assert.match(
      body,
      new RegExp(`for \\(const ${order} of \\[true, false\\]\\)`, "u"),
    );
    assert.match(body, /outcome: "conflict"/u);
  }
  assert.match(
    bodyOf("memberSetAgainstAnApply", 0),
    /answered\.rows\[0\]\?\.outcome, "stale"/u,
  );
  assert.match(
    bodyOf("memberSetAgainstANewsListing", 3),
    /listed_recorded: 0,/u,
    "a Member's decision is never written over by news",
  );
  // The two Members who read one lock version, and a replay of the first one's own request.
  const two = bodyOf("twoMemberSetsWithOneLockVersion", 4);
  assert.match(two, /for \(const replay of \[false, true\]\)/u);
  assert.match(two, /was_replayed: true/u);
  // Every answer and every final row is exact, with the audit keys.
  assert.equal(
    section.match(/after_keys: "listedOn,marketCompanyId"/gu)?.length,
    5,
  );
  assert.match(section, /malformed_audits: 0/u);
  // The cleanup leaves the append-only audit rows and removes the door's idempotency records.
  assert.match(
    section,
    /delete from app\.idempotency_records where scope like 'market_company\.listed_on:%'/u,
  );
});

test("the lane races an operator's settings change last, each wait proven by who holds the lock", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(
    source.indexOf("async function main()"),
    source.indexOf("// The daily Exa snapshots"),
  );
  const scenarios = [
    "twoPolicySets",
    "policySetAgainstTheActorRow",
    "cycleOpenAgainstAPolicySet",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the three settings scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await twoMemberSetsWithOneLockVersion(") < positions[0]!,
    "after the last listing scenario",
  );
  // They follow the invocation of main() and precede the listing scenarios, whose last body ends
  // the file, so no earlier test's slice takes them in.
  const start = source.indexOf(
    "// An operator's change to the autonomous sourcing settings.",
  );
  const end = source.indexOf("// A Member's listing day of a market company.");
  assert.ok(source.indexOf("process.argv[1]") < start);
  assert.ok(start < end);
  const section = source.slice(start, end);
  const bodyOf = (name: string, index: number) =>
    section.slice(
      section.indexOf(`async function ${name}(`),
      scenarios[index + 1] === undefined
        ? undefined
        : section.indexOf(`async function ${scenarios[index + 1]}(`),
    );
  const two = bodyOf("twoPolicySets", 0);
  assert.equal(two.match(/await blockedBy\(owner,/gu)?.length, 1);
  assert.match(two, /await waitsOnTheAdvisoryLock\(owner, waiterPid\);/u);
  assert.match(
    two,
    /\[20, 30, "version_conflict"\],\n\s+\[30, 20, "version_conflict"\],\n\s+\[20, 20, "unchanged"\],/u,
    "both orders conflict and identical values are unchanged",
  );
  assert.match(
    two,
    /audits: 1,\n\s+changes: 1,\n\s+current: `2:\$\{firstValue\}`/u,
  );
  const actor = bodyOf("policySetAgainstTheActorRow", 1);
  assert.equal(actor.match(/await blockedBy\(owner,/gu)?.length, 1);
  assert.match(actor, /for \(const setFirst of \[true, false\]\)/u);
  const opener = bodyOf("cycleOpenAgainstAPolicySet", 2);
  assert.doesNotMatch(opener, /await blockedBy\(owner,/u, "nobody waits");
  assert.match(opener, /for \(const setFirst of \[true, false\]\)/u);
  assert.match(
    opener,
    /waits\.rows\.map\(\(row\) => row\.blockers\),\n\s+\[0, 0\],/u,
    "neither the opener nor the set waits for the other",
  );
  assert.match(
    opener,
    /assert\.equal\(await pinnedBy\(second, cycleId\), seededPolicyVersion\);/u,
  );
  assert.match(
    opener,
    /assert\.equal\(await pinnedBy\(second, laterCycle\), changeId\);/u,
  );
  assert.match(
    opener,
    /await second\.query\("rollback"\);/u,
    "the cycle that pins a change is rolled back",
  );
  for (const [index, name] of scenarios.entries()) {
    const body = bodyOf(name, index);
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
    assert.match(body, /await policyCleanup\(owner\);/u);
  }
  // The lane leaves the one seeded version, and the immutability and mirror triggers come back.
  const cleanup = source.slice(
    source.indexOf("async function policyCleanup("),
    source.indexOf("async function policyState("),
  );
  assert.equal(cleanup.match(/ disable trigger /gu)?.length, 2);
  assert.equal(cleanup.match(/ enable trigger /gu)?.length, 2);
  for (const trigger of [
    "autonomous_sourcing_policy_changes_immutable",
    "autonomous_sourcing_policy_changes_materialize",
    "autonomous_sourcing_policy_versions_immutable",
  ]) {
    assert.equal(
      cleanup.split(trigger).length - 1,
      2,
      `${trigger} is disabled and enabled again`,
    );
  }
  assert.ok(
    cleanup.indexOf("delete from app.autonomous_sourcing_policy_versions") <
      cleanup.indexOf("delete from app.autonomous_sourcing_policy_changes"),
  );
});

test("the lane meets the stage row last, with the doors before it and with itself", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(
    source.indexOf("async function main()"),
    source.indexOf("// The daily Exa snapshots"),
  );
  assert.ok(
    lane.indexOf("await cycleOpenAgainstAPolicySet(") <
      lane.indexOf("await stageRowIsTheLastLock("),
    "after the last settings scenario",
  );
  const start = source.indexOf(
    "// The company stage: a stage row is the last lock",
  );
  assert.ok(source.indexOf("process.argv[1]") < start);
  const body = source.slice(
    source.indexOf("async function stageRowIsTheLastLock("),
    source.indexOf("// Direct and peer company tracking"),
  );
  assert.doesNotMatch(body, /setTimeout/u, "it never sleeps");
  assert.equal(
    body.match(/await blockedBy\(owner,/gu)?.length,
    1,
    "the two readings of one company prove their one wait with pg_blocking_pids",
  );
  assert.equal(
    body.match(/cardinality\(pg_blocking_pids/gu)?.length,
    2,
    "the persona claim and the facts door beside a pin wait for nobody",
  );
  assert.match(body, /await first\.query\("rollback"\);/u);
  assert.match(body, /stageHeadcount\(owner,/u);
});

test("the lane races direct and peer company tracking last, each proven by who it waits for", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(source.indexOf("async function main()"));
  const scenarios = [
    "twoRecordsTrackOneCompany",
    "memberRecordAgainstRoleRecord",
    "twoPeersAtTheDailyLimit",
    "twoCompaniesClaimOneDomain",
    "passAgainstMemberTracking",
    "peerConflictAgainstThePass",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the six tracking scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await stageRowIsTheLastLock(") < positions[0]!,
    "after the last earlier scenario",
  );
  assert.ok(
    positions[5]! <
      lane.indexOf('console.log("Autonomous sourcing target list'),
    "and before the lane reports",
  );
  const marker = source.indexOf("// Direct and peer company tracking");
  assert.ok(marker > source.indexOf("async function stageRowIsTheLastLock("));
  for (const [index, name] of scenarios.entries()) {
    const start = source.indexOf(`async function ${name}(`);
    assert.ok(start > marker, `${name} follows the tracking section marker`);
    const body = source.slice(
      start,
      scenarios[index + 1] === undefined
        ? source.indexOf("// Market refresh runs")
        : source.indexOf(`async function ${scenarios[index + 1]}(`),
    );
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
    if (name === "twoCompaniesClaimOneDomain") {
      assert.doesNotMatch(
        body,
        /await blockedBy\(/u,
        "the second company waits for nobody",
      );
      assert.match(body, /cardinality\(pg_blocking_pids/u);
      assert.match(body, /blockers, 0/u);
    } else {
      assert.ok(
        body.match(/await blockedBy\(owner,/gu),
        `${name} proves its wait with pg_blocking_pids`,
      );
    }
  }
  // The peer scenario puts the limit back, whatever happens.
  const peers = source.slice(
    source.indexOf("async function twoPeersAtTheDailyLimit("),
    source.indexOf("async function twoCompaniesClaimOneDomain("),
  );
  assert.match(peers, /finally \{\s+await setPeerLimit\(owner, world, 25\);/u);
  // Every scenario starts from a clean tracking state and leaves one: two calls each.
  const tracking = source.slice(
    marker,
    source.indexOf("// Market refresh runs"),
  );
  assert.equal(
    tracking.match(/await trackingCleanup\(owner\);/gu)?.length,
    scenarios.length * 2,
  );
});

test("the lane races market refresh runs last, each proven by who it waits for", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(source.indexOf("async function main()"));
  const scenarios = [
    "manualRequestAgainstScheduledOpen",
    "twoManualRequests",
    "manualQueueAgainstDailyQueue",
    "expiryAgainstSettle",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the four refresh scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await passAgainstMemberTracking(") < positions[0]!,
    "after the last tracking scenario",
  );
  assert.ok(
    positions[3]! <
      lane.indexOf('console.log("Autonomous sourcing target list'),
    "and before the lane reports",
  );
  const marker = source.indexOf("// Market refresh runs");
  assert.ok(
    marker > source.indexOf("async function passAgainstMemberTracking("),
  );
  const section = source.slice(marker);
  assert.doesNotMatch(section, /setTimeout/u, "the section never sleeps");
  for (const [index, name] of scenarios.entries()) {
    const start = source.indexOf(`async function ${name}(`);
    assert.ok(start > marker, `${name} follows the refresh section marker`);
    const body = source.slice(
      start,
      scenarios[index + 1] === undefined
        ? undefined
        : source.indexOf(`async function ${scenarios[index + 1]}(`),
    );
    assert.ok(
      body.match(/await blockedBy\(owner,/gu),
      `${name} proves its wait with pg_blocking_pids`,
    );
    assert.match(body, /await refreshCleanup\(owner\);/u);
  }
  // Both orders of the three scenarios that have an order wait for the other holder once each. The open
  // against a request has a third wait: after 03:37 UTC a request is refused until the day is opened,
  // so with the request held first the lane proves that the open waits for it and then opens.
  const orders = [
    "manualRequestAgainstScheduledOpen",
    "manualQueueAgainstDailyQueue",
    "expiryAgainstSettle",
  ];
  for (const name of orders) {
    const start = source.indexOf(`async function ${name}(`);
    const next = source.indexOf("\nasync function ", start + 1);
    const body = source.slice(start, next === -1 ? undefined : next);
    assert.equal(
      body.match(/await blockedBy\(owner,/gu)?.length,
      name === "manualRequestAgainstScheduledOpen" ? 3 : 2,
      name,
    );
    assert.match(
      body,
      /for \(const \w+ of \[true, false\]\)/u,
      `${name} runs both orders`,
    );
  }
  // A manual request is refused from 03:37 UTC until the day has a scheduled run, so every scenario whose
  // request must be admitted opens the day first.
  for (const name of [
    "twoManualRequests",
    "manualQueueAgainstDailyQueue",
    "expiryAgainstSettle",
  ]) {
    const start = source.indexOf(`async function ${name}(`);
    const next = source.indexOf("\nasync function ", start + 1);
    assert.match(
      source.slice(start, next === -1 ? undefined : next),
      /await refreshDayOpened\(owner\);/u,
      `${name} opens the day before it asks`,
    );
  }
  // Every cleanup that deletes the jobs of a day starts by deleting the runs that link them.
  assert.match(
    source,
    /async function snapshotCleanup\(owner: Client\) \{\s+await refreshRunCleanup\(owner\);/u,
  );
  assert.match(
    source,
    /async function newsCleanup\(owner: Client\) \{\s+await refreshRunCleanup\(owner\);/u,
  );
});
