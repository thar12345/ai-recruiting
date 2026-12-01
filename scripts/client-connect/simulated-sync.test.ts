import assert from "node:assert/strict";
import test from "node:test";

import {
  contextAskCatalogue,
  contextItemPartMaximumCharacters,
} from "@provena/domain";
import { clientContextSyncCorpus } from "@provena/testkit";

import {
  LocalOriginRefused,
  SimulatedSyncFailure,
  askCodeFor,
  finishOutcomes,
  planSync,
  requireLocalUrl,
  splitIntoParts,
  type OpenRequest,
} from "./simulated-sync.ts";

const corpus = clientContextSyncCorpus;

test("requireLocalUrl accepts the three loopback hosts with a port", () => {
  for (const address of [
    "http://127.0.0.1:3001/mcp",
    "http://localhost:3000/connect/mcp/token",
    "http://[::1]:3001",
    "http://LOCALHOST:8288",
  ])
    assert.ok(requireLocalUrl(address, "connector") instanceof URL, address);
});

test("requireLocalUrl refuses every other address without repeating it", () => {
  for (const address of [
    "https://127.0.0.1:3001/mcp",
    "http://example.com:3001/mcp",
    "http://0.0.0.0:3001/mcp",
    "http://127.0.0.1.example.com:3001/mcp",
    "http://localhost.example.com:3001/",
    "http://a@evil.example:3001/",
    "http://user:secret@127.0.0.1:3001/",
    "http://127.0.0.1/mcp",
    "http://127.0.0.1:80/mcp",
    "ftp://127.0.0.1:3001/",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "not a url",
    "",
    "http://10.0.0.5:3001/",
    "http://192.168.1.4:3001/",
  ]) {
    assert.throws(
      () => requireLocalUrl(address, "connector"),
      (caught: unknown) => {
        assert.ok(caught instanceof LocalOriginRefused, address);
        assert.equal(caught.purpose, "connector");
        assert.match(caught.message, /connector/u);
        for (const fragment of ["evil", "secret", "example", "etc/passwd"])
          assert.doesNotMatch(caught.message, new RegExp(fragment, "u"));
        return true;
      },
      address,
    );
  }
});

test("requireLocalUrl accepts a URL object and still checks it", () => {
  assert.ok(requireLocalUrl(new URL("http://127.0.0.1:3001"), "connector"));
  assert.throws(
    () => requireLocalUrl(new URL("http://example.com:3001"), "connector"),
    LocalOriginRefused,
  );
});

test("splitIntoParts round-trips every corpus item at several sizes", () => {
  for (const size of [200, 700, 1500, contextItemPartMaximumCharacters])
    for (const item of corpus.items) {
      const parts = splitIntoParts(item.content, size);
      assert.equal(parts.join(""), item.content, `${item.key} at ${size}`);
      for (const part of parts)
        assert.ok(Array.from(part).length <= size, `${item.key} at ${size}`);
    }
});

test("splitIntoParts cuts the long corpus items into several parts at the test size", () => {
  const long = new Set(["board_update", "platform_kickoff"]);
  for (const item of corpus.items)
    assert.equal(
      splitIntoParts(item.content, 1500).length > 1,
      long.has(item.key),
      item.key,
    );
});

test("splitIntoParts cuts at line ends when it can", () => {
  const parts = splitIntoParts("alpha\nbravo\ncharlie\ndelta\n", 14);
  assert.deepEqual(parts, ["alpha\nbravo\n", "charlie\ndelta\n"]);
});

test("splitIntoParts cuts a line longer than the limit by code points", () => {
  const long = "x".repeat(25);
  assert.deepEqual(splitIntoParts(long, 10), [
    "x".repeat(10),
    "x".repeat(10),
    "x".repeat(5),
  ]);
  assert.deepEqual(splitIntoParts(`${long}\nnext\n`, 10), [
    "x".repeat(10),
    "x".repeat(10),
    "xxxxx\n",
    "next\n",
  ]);
  assert.deepEqual(splitIntoParts(`${long}\nnext\n`, 11), [
    "x".repeat(11),
    "x".repeat(11),
    "xxx\nnext\n",
  ]);
});

test("splitIntoParts counts an astral character as one and never cuts inside it", () => {
  const text = "\u{1F600}".repeat(7);
  const parts = splitIntoParts(text, 3);
  assert.deepEqual(parts, [
    "\u{1F600}".repeat(3),
    "\u{1F600}".repeat(3),
    "\u{1F600}",
  ]);
  for (const part of parts) assert.ok(part.isWellFormed());
});

test("splitIntoParts keeps blank lines with the line before them", () => {
  const parts = splitIntoParts("one\n\n\ntwo\n\n\nthree", 8);
  assert.equal(parts.join(""), "one\n\n\ntwo\n\n\nthree");
  for (const part of parts) assert.match(part, /\S/u);
});

test("splitIntoParts refuses a size of 0, a size over the limit and a size that is not a whole number", () => {
  for (const size of [
    0,
    -1,
    1.5,
    Number.NaN,
    contextItemPartMaximumCharacters + 1,
  ])
    assert.throws(
      () => splitIntoParts("text", size),
      (caught: unknown) =>
        caught instanceof SimulatedSyncFailure &&
        caught.reason === "bad_part_size",
      String(size),
    );
});

test("splitIntoParts refuses text with nothing but whitespace, and a cut that would leave such a part", () => {
  for (const text of ["", "  \n\n \t"])
    assert.throws(
      () => splitIntoParts(text, 10),
      (caught: unknown) =>
        caught instanceof SimulatedSyncFailure &&
        caught.reason === "split_refused",
    );
  assert.throws(
    () => splitIntoParts(`ab${"\n".repeat(6)}`, 2),
    (caught: unknown) =>
      caught instanceof SimulatedSyncFailure &&
      caught.reason === "split_refused",
  );
});

test("splitIntoParts refuses an item that needs more than the most parts", () => {
  assert.throws(
    () => splitIntoParts("x".repeat(51), 1),
    (caught: unknown) =>
      caught instanceof SimulatedSyncFailure &&
      caught.reason === "split_refused",
  );
  assert.equal(splitIntoParts("x".repeat(50), 1).length, 50);
});

test("askCodeFor maps every catalogue text and refuses an unknown one", () => {
  for (const ask of contextAskCatalogue)
    assert.equal(askCodeFor(ask.text, ask.scope), ask.code);
  assert.throws(
    () => askCodeFor("Something Provena never asked.", "company"),
    (caught: unknown) =>
      caught instanceof SimulatedSyncFailure && caught.reason === "unknown_ask",
  );
  const roleAsk = contextAskCatalogue.find((ask) => ask.scope === "role");
  assert.ok(roleAsk);
  assert.throws(
    () => askCodeFor(roleAsk.text, "company"),
    SimulatedSyncFailure,
  );
});

function asksOf(scope: "company" | "role", prefix: string) {
  return contextAskCatalogue
    .filter((ask) => ask.scope === scope)
    .map((ask, index) => ({
      askId: `${prefix}-${String(index + 1)}`,
      askCode: ask.code,
    }));
}

function company(id = "company"): OpenRequest {
  return {
    requestId: `request-${id}`,
    scope: "company",
    roleTitle: null,
    roleReference: null,
    asks: asksOf("company", id),
  };
}

function role(title: string, reference: string): OpenRequest {
  return {
    requestId: `request-${reference}`,
    scope: "role",
    roleTitle: title,
    roleReference: reference,
    asks: asksOf("role", reference),
  };
}

const options = { partCharacters: 1500, runId: "run" } as const;

function keysOf(plan: ReturnType<typeof planSync>, index: number) {
  return plan[index]?.submissions.map((entry) => entry.fixtureKey);
}

test("planSync plans only what the primary connection sends, request by request", () => {
  const plan = planSync(
    [
      company(),
      role("Platform Engineer", "platform"),
      role("Graduate Account Executive", "graduate"),
    ],
    "primary",
    corpus,
    options,
  );
  assert.deepEqual(keysOf(plan, 0), [
    "company_overview",
    "org_chart",
    "org_chart_revised",
    "board_update",
    "planning_notes_instruction",
    "founder_background",
  ]);
  assert.deepEqual(keysOf(plan, 1), [
    "platform_job_description",
    "platform_kickoff",
    "platform_hiring_thread",
    "platform_email_thread",
  ]);
  assert.deepEqual(keysOf(plan, 2), ["graduate_job_description"]);
});

test("planSync plans what the second connection sends", () => {
  const plan = planSync(
    [
      company(),
      role("Platform Engineer", "platform"),
      role("Graduate Account Executive", "graduate"),
    ],
    "second",
    corpus,
    options,
  );
  assert.deepEqual(keysOf(plan, 0), ["company_one_pager_old"]);
  assert.deepEqual(keysOf(plan, 1), [
    "platform_kickoff",
    "platform_email_thread",
  ]);
  assert.deepEqual(keysOf(plan, 2), ["graduate_kickoff"]);
});

test("planSync names the ask, the Role reference and the parts of each item", () => {
  const plan = planSync(
    [company(), role("Platform Engineer", "platform")],
    "primary",
    corpus,
    options,
  );
  const overview = plan[0]?.submissions[0];
  assert.ok(overview);
  assert.equal(overview.askCode, "company_overview_product");
  assert.equal(overview.roleReference, null);
  assert.equal(overview.itemKey, null);
  assert.equal(overview.parts.length, 1);
  const kickoff = plan[1]?.submissions.find(
    (entry) => entry.fixtureKey === "platform_kickoff",
  );
  assert.ok(kickoff);
  assert.equal(kickoff.roleReference, "platform");
  assert.equal(kickoff.askCode, "role_intake_notes");
  assert.equal(kickoff.itemKey, "run:platform_kickoff");
  assert.ok(kickoff.parts.length > 1);
  assert.equal(
    kickoff.parts.join(""),
    corpus.items.find((entry) => entry.key === "platform_kickoff")?.content,
  );
  const askId = plan[1]?.asks.find(
    (ask) => ask.askCode === "role_intake_notes",
  )?.askId;
  assert.equal(kickoff.askId, askId);
});

test("planSync matches Roles by title first, and the rest in request order", () => {
  const swapped = planSync(
    [
      role("Graduate Account Executive", "first"),
      role("Platform Engineer", "second"),
    ],
    "primary",
    corpus,
    options,
  );
  assert.deepEqual(keysOf(swapped, 0), ["graduate_job_description"]);
  assert.equal(keysOf(swapped, 1)?.[0], "platform_job_description");

  const renamed = planSync(
    [role("Staff Engineer", "first"), role("Account Executive", "second")],
    "primary",
    corpus,
    options,
  );
  assert.equal(keysOf(renamed, 0)?.[0], "platform_job_description");
  assert.deepEqual(keysOf(renamed, 1), ["graduate_job_description"]);

  const mixed = planSync(
    [role("Account Executive", "first"), role("Platform Engineer", "second")],
    "primary",
    corpus,
    options,
  );
  assert.equal(keysOf(mixed, 1)?.[0], "platform_job_description");
  assert.deepEqual(keysOf(mixed, 0), ["graduate_job_description"]);
});

test("planSync plans nothing for a Role no corpus Role is left for, and keeps its asks", () => {
  const plan = planSync(
    [
      role("Platform Engineer", "one"),
      role("Graduate Account Executive", "two"),
      role("Third Role", "three"),
    ],
    "primary",
    corpus,
    options,
  );
  assert.deepEqual(keysOf(plan, 2), []);
  assert.equal(plan[2]?.asks.length, 9);
  assert.equal(plan[2]?.requestId, "request-three");
});

test("planSync skips asks that are not open and fixtures a request already took", () => {
  const withoutOverview: OpenRequest = {
    ...company(),
    asks: company().asks.filter(
      (ask) => ask.askCode !== "company_overview_product",
    ),
  };
  const plan = planSync(
    [withoutOverview, company("again")],
    "primary",
    corpus,
    options,
  );
  assert.ok(!keysOf(plan, 0)?.includes("company_overview"));
  assert.deepEqual(keysOf(plan, 1), ["company_overview"]);

  const sent = planSync([company()], "primary", corpus, {
    ...options,
    alreadySent: new Set(["company_overview", "org_chart"]),
  });
  assert.ok(!keysOf(sent, 0)?.includes("company_overview"));
  assert.ok(!keysOf(sent, 0)?.includes("org_chart"));
  assert.ok(keysOf(sent, 0)?.includes("org_chart_revised"));
});

test("planSync gives parts and an item key only to items that need several parts", () => {
  const plan = planSync([company()], "primary", corpus, {
    partCharacters: 100,
    runId: "r1",
  });
  for (const entry of plan[0]?.submissions ?? [])
    assert.equal(
      entry.itemKey === null,
      entry.parts.length === 1,
      entry.fixtureKey,
    );
});

test("finishOutcomes reports found, duplicate as found, unavailable and nothing found", () => {
  const asks = [
    { askId: "a1", askCode: "x" },
    { askId: "a2", askCode: "x" },
    { askId: "a3", askCode: "x" },
    { askId: "a4", askCode: "x" },
    { askId: "a5", askCode: "x" },
  ];
  assert.deepEqual(
    finishOutcomes(asks, [
      { askId: "a1", outcome: "accepted" },
      { askId: "a2", outcome: "duplicate" },
      { askId: "a3", outcome: "source_not_allowed" },
      { askId: "a4", outcome: "ask_closed" },
    ]),
    [
      { askId: "a1", outcome: "found" },
      { askId: "a2", outcome: "found" },
      { askId: "a3", outcome: "source_unavailable" },
      { askId: "a4", outcome: "found" },
      { askId: "a5", outcome: "nothing_found" },
    ],
  );
});

test("finishOutcomes counts an ask found when one item was stored and another refused for its source", () => {
  assert.deepEqual(
    finishOutcomes(
      [{ askId: "a1", askCode: "x" }],
      [
        { askId: "a1", outcome: "source_not_allowed" },
        { askId: "a1", outcome: "accepted" },
      ],
    ),
    [{ askId: "a1", outcome: "found" }],
  );
});

test("finishOutcomes fails the run on any other answer", () => {
  for (const outcome of [
    "received",
    "too_large",
    "limit_reached",
    "not_found",
    "part_conflict",
    "idempotency_conflict",
    "invalid_request",
  ] as const)
    assert.throws(
      () =>
        finishOutcomes(
          [{ askId: "a1", askCode: "x" }],
          [{ askId: "a1", outcome }],
        ),
      (caught: unknown) =>
        caught instanceof SimulatedSyncFailure &&
        caught.reason === "unexpected_outcome",
      outcome,
    );
});
