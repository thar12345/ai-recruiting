import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketCompanyConflictResolveOutcomes,
  marketCompanyIdentifierAttachOutcomes,
  marketCompanyIdentifierConflictLoadOutcomes,
  marketCompanyIdentifierConflictResolutions,
  marketCompanyIdentifierConflictSources,
  marketCompanyIdentifierConflictStatuses,
  marketCompanyIdentifierFindOutcomes,
  marketCompanyIdentifierKinds,
  marketCompanyIdentifierSources,
  marketCompanyPeerTrackingOutcomes,
  marketCompanyTrackingRequestLoadOutcomes,
  marketCompanyTrackingRequestOutcomes,
  marketCompanyUntrackOutcomes,
  marketTrackingBeginOutcomes,
  marketTrackingClaimOutcomes,
  marketTrackingDeadLetterOutcomes,
  marketTrackingFailOutcomes,
  marketTrackingFailResultCodes,
  marketTrackingMaximumRounds,
  marketTrackingRecordOutcomes,
  marketTrackingRequestEntryReasons,
  marketTrackingRequestNameMaximum,
  marketTrackingRequestResultCodes,
  marketTrackingRequestStatuses,
  marketTrackingRequestStatusResultCodes,
} from "@provena/domain";

/**
 * PRO-752. The company tracking vocabulary is written in the domain package and as literals in the
 * talent intelligence company tracking migration: the identifier kinds and sources, the conflict
 * statuses, the request statuses with the result codes each allows, and what every door answers.
 * Nothing generates one from the other, so this test reads the migration and fails when a literal
 * differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function migrationEndingWith(suffix: string): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith(suffix))
    .sort()
    .at(-1);
  assert.ok(name, `${suffix} exists`);
  return readFile(new URL(name, migrationsUrl), "utf8");
}

const trackingMigration = () =>
  migrationEndingWith("_talent_intelligence_company_tracking.sql");
const newsMigration = () => migrationEndingWith("_market_news_research.sql");

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create (?:or replace )?function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The text of one `create table`, up to the `);` that closes it. */
function tableBody(sql: string, name: string): string {
  const start = sql.indexOf(`create table app.${name} (`);
  assert.notEqual(start, -1, `${name} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
}

/** The words of the first `in ('a', 'b')` list after an anchor. */
function wordsAfter(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const open = text.indexOf("(", text.indexOf(" in ", at));
  const list = text.slice(open + 1, text.indexOf(")", open));
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

/** The words of the `Closed outcomes: ...` sentence of a function's comment. */
function closedOutcomes(sql: string, signature: string): string[] {
  const comment = sql.slice(sql.indexOf(`comment on function ${signature}`));
  const start = comment.indexOf("Closed outcomes: ") + 17;
  return comment.slice(start, comment.indexOf(".", start)).split(", ");
}

/** The outcomes a door answers: every `return query select 'x'::text`. */
function returnedWords(body: string): string[] {
  return Array.from(
    body.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
}

/** What a door that picks its answer with a case expression or a variable also answers. */
function chosenWords(body: string): string[] {
  return [
    ...Array.from(
      body.matchAll(/\(case when[\s\S]*?end\)::text/gu),
      (match) => match[0],
    ).flatMap((expression) =>
      Array.from(
        expression.matchAll(/(?:then|else) '([a-z_]+)'/gu),
        (word) => word[1]!,
      ),
    ),
    ...Array.from(
      body.matchAll(/done_outcome := '([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
  ];
}

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

test("an identifier is one of the domain's kinds, from one of its sources", async () => {
  const sql = await trackingMigration();
  const identifiers = tableBody(sql, "market_company_identifiers");
  assert.deepEqual(
    wordsAfter(identifiers, "market_company_identifiers_kind_check"),
    [...marketCompanyIdentifierKinds],
  );
  assert.deepEqual(
    wordsAfter(identifiers, "market_company_identifiers_source_check"),
    [...marketCompanyIdentifierSources],
  );
  const attach = functionBody(sql, "attach_market_company_identifier");
  assert.deepEqual(wordsAfter(attach, "or p_kind is null"), [
    ...marketCompanyIdentifierKinds,
  ]);
  assert.deepEqual(wordsAfter(attach, "or p_source is null"), [
    ...marketCompanyIdentifierSources,
  ]);
  assert.deepEqual(
    unique(
      Array.from(
        functionBody(sql, "market_company_identifier_value_is_valid").matchAll(
          /when '([a-z_]+)' then/gu,
        ),
        (match) => match[1]!,
      ),
    ),
    sorted(marketCompanyIdentifierKinds),
    "the value helper has a rule for each kind and no other",
  );
});

test("attaching an identifier answers exactly the domain's five outcomes", async () => {
  const attach = functionBody(
    await trackingMigration(),
    "attach_market_company_identifier",
  );
  assert.deepEqual(
    unique(
      Array.from(
        attach.matchAll(/return '([a-z_]+)';/gu),
        (match) => match[1]!,
      ),
    ),
    sorted(marketCompanyIdentifierAttachOutcomes),
  );
});

test("a conflict has the domain's statuses, resolutions and sources, and an Exa id never moves", async () => {
  const sql = await trackingMigration();
  const conflicts = tableBody(sql, "market_company_identifier_conflicts");
  assert.deepEqual(
    wordsAfter(conflicts, "market_company_identifier_conflicts_kind_check"),
    [...marketCompanyIdentifierKinds],
  );
  assert.deepEqual(
    wordsAfter(conflicts, "market_company_identifier_conflicts_source_check"),
    [...marketCompanyIdentifierConflictSources],
  );
  assert.deepEqual(
    wordsAfter(conflicts, "market_company_identifier_conflicts_status_check"),
    [...marketCompanyIdentifierConflictStatuses],
  );
  assert.deepEqual(
    wordsAfter(conflicts, "status = 'resolved' and resolution in"),
    [...marketCompanyIdentifierConflictResolutions],
  );
  assert.match(
    conflicts,
    /resolution is distinct from 'moved_to_claimant' or kind in \('crust_id', 'domain'\)/u,
  );
  const resolve = functionBody(
    sql,
    "resolve_market_company_identifier_conflict",
  );
  assert.deepEqual(wordsAfter(resolve, "or p_resolution is null"), [
    ...marketCompanyIdentifierConflictResolutions,
  ]);
  assert.match(
    resolve,
    /p_resolution = 'moved_to_claimant' and conflict_record\.kind = 'exa_id'/u,
  );
});

test("a request is from a Member or a peer, in one of the domain's statuses", async () => {
  const requests = tableBody(
    await trackingMigration(),
    "market_tracking_requests",
  );
  assert.deepEqual(
    wordsAfter(requests, "market_tracking_requests_entry_reason_check"),
    [...marketTrackingRequestEntryReasons],
  );
  assert.deepEqual(
    wordsAfter(requests, "market_tracking_requests_status_check"),
    [...marketTrackingRequestStatuses],
  );
  assert.match(
    requests,
    new RegExp(
      `lookup_attempts between 0 and ${marketTrackingMaximumRounds}\\)`,
      "u",
    ),
  );
  assert.match(
    requests,
    new RegExp(
      `char_length\\(name\\) between 1 and ${marketTrackingRequestNameMaximum}\\)`,
      "u",
    ),
  );
});

test("a request's status allows exactly the result codes the domain gives it", async () => {
  const requests = tableBody(
    await trackingMigration(),
    "market_tracking_requests",
  );
  const check = requests.slice(
    requests.indexOf("market_tracking_requests_result_check"),
    requests.indexOf("market_tracking_requests_tracked_check"),
  );
  const open = /\(status in \(([^)]*)\) and result_code is null/u.exec(check);
  assert.ok(open, "the open statuses carry no result code");
  assert.deepEqual(
    Array.from(open[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    ["pending", "dispatching"],
  );
  const literal = new Map<string, string[]>();
  for (const match of check.matchAll(
    /\(status = '([a-z_]+)' and result_code (?:in \(([^)]*)\)|= '([a-z_]+)')/gu,
  )) {
    literal.set(
      match[1]!,
      match[2] === undefined
        ? [match[3]!]
        : Array.from(match[2].matchAll(/'([a-z_]+)'/gu), (word) => word[1]!),
    );
  }
  for (const [status, codes] of Object.entries(
    marketTrackingRequestStatusResultCodes,
  )) {
    if (codes.length === 0) {
      assert.equal(literal.has(status), false, `${status} carries no code`);
    } else {
      assert.deepEqual(literal.get(status), [...codes], status);
    }
  }
  assert.deepEqual(
    unique(literal.values().flatMap((codes) => codes)),
    sorted(marketTrackingRequestResultCodes),
  );
});

test("a job ends with the code its request implies, and the fail door takes only codes that sent nothing", async () => {
  const sql = await trackingMigration();
  const end = functionBody(sql, "end_market_tracking_job");
  const succeeds = Array.from(
    /when p_result_code in \(([^)]*)\)/u
      .exec(end)![1]!
      .matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    succeeds,
    [
      ...marketTrackingRequestStatusResultCodes.tracked,
      ...marketTrackingRequestStatusResultCodes.not_confirmed,
      ...marketTrackingRequestStatusResultCodes.conflict,
    ],
    "the answers that settle a request succeed",
  );
  assert.match(
    end,
    /when p_result_code = 'retries_exhausted' then 'dead_lettered'/u,
  );
  const fail = functionBody(sql, "fail_market_tracking_request");
  assert.deepEqual(wordsAfter(fail, "p_result_code not in"), [
    ...marketTrackingFailResultCodes,
  ]);
  for (const code of marketTrackingFailResultCodes) {
    assert.ok(
      (
        marketTrackingRequestStatusResultCodes.not_sent as readonly string[]
      ).includes(code),
      `${code} is a not_sent code`,
    );
  }
});

test("the begin door counts the domain's rounds and the record door takes the news door's provider codes", async () => {
  const sql = await trackingMigration();
  assert.match(
    functionBody(sql, "begin_market_tracking_lookup"),
    new RegExp(`next_attempt > ${marketTrackingMaximumRounds} then`, "u"),
  );
  const providerCodes = (body: string) =>
    wordsAfter(body, "p_error_code not in");
  const record = functionBody(sql, "record_market_tracking_lookup");
  const news = functionBody(
    await newsMigration(),
    "settle_market_news_company_lookup",
  );
  assert.deepEqual(providerCodes(record), providerCodes(news));
  assert.equal(providerCodes(record).length, 11);
});

const doors: ReadonlyArray<
  Readonly<{
    name: string;
    signature: string;
    outcomes: readonly string[];
    chosen?: boolean;
  }>
> = [
  {
    chosen: true,
    name: "request_market_company_tracking",
    outcomes: marketCompanyTrackingRequestOutcomes,
    signature:
      "private.request_market_company_tracking(uuid, uuid, text, text, uuid, uuid)",
  },
  {
    chosen: true,
    name: "untrack_market_company_by_member",
    outcomes: marketCompanyUntrackOutcomes,
    signature:
      "private.untrack_market_company_by_member(uuid, uuid, uuid, bigint, uuid, uuid)",
  },
  {
    name: "load_market_tracking_request",
    outcomes: marketCompanyTrackingRequestLoadOutcomes,
    signature: "private.load_market_tracking_request(uuid, uuid, uuid)",
  },
  {
    name: "load_market_company_identifier_conflicts",
    outcomes: marketCompanyIdentifierConflictLoadOutcomes,
    signature: "private.load_market_company_identifier_conflicts(uuid, uuid)",
  },
  {
    name: "resolve_market_company_identifier_conflict",
    outcomes: marketCompanyConflictResolveOutcomes,
    signature:
      "private.resolve_market_company_identifier_conflict(uuid, uuid, uuid, text, bigint, uuid)",
  },
  {
    chosen: true,
    name: "request_market_company_peer_tracking",
    outcomes: marketCompanyPeerTrackingOutcomes,
    signature:
      "private.request_market_company_peer_tracking(text, text, text, text, uuid)",
  },
  {
    name: "find_market_company_by_identifier",
    outcomes: marketCompanyIdentifierFindOutcomes,
    signature: "private.find_market_company_by_identifier(text, text)",
  },
  {
    name: "claim_market_tracking_request",
    outcomes: marketTrackingClaimOutcomes,
    signature: "private.claim_market_tracking_request(uuid)",
  },
  {
    name: "begin_market_tracking_lookup",
    outcomes: marketTrackingBeginOutcomes,
    signature: "private.begin_market_tracking_lookup(uuid, uuid, text)",
  },
  {
    name: "record_market_tracking_lookup",
    outcomes: marketTrackingRecordOutcomes,
    signature:
      "private.record_market_tracking_lookup(uuid, uuid, text, text, text, text, bigint, boolean, text, boolean)",
  },
  {
    name: "fail_market_tracking_request",
    outcomes: marketTrackingFailOutcomes,
    signature:
      "private.fail_market_tracking_request(uuid, uuid, text, boolean)",
  },
  {
    name: "dead_letter_market_tracking_request",
    outcomes: marketTrackingDeadLetterOutcomes,
    signature: "private.dead_letter_market_tracking_request(uuid)",
  },
];

for (const door of doors) {
  test(`${door.name} answers exactly the domain's outcomes, and its comment says so`, async () => {
    const sql = await trackingMigration();
    const body = functionBody(sql, door.name);
    const answered = [
      ...returnedWords(body),
      ...(door.chosen === true ? chosenWords(body) : []),
    ];
    assert.deepEqual(unique(answered), sorted(door.outcomes));
    assert.deepEqual(closedOutcomes(sql, door.signature), [...door.outcomes]);
  });
}
