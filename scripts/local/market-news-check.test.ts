import assert from "node:assert/strict";
import test from "node:test";

import { marketNewsResearchJsonSchema } from "@provena/contracts";

import {
  formatMarketNewsCheckPreview,
  formatMarketNewsCheckReport,
  MarketNewsCheckInputError,
  marketNewsCheckLimits,
  parseMarketNewsCheckArguments,
  parseMarketNewsCheckSubjects,
  reviewedMarketNewsCheckPrompt,
  runMarketNewsCheck,
  type MarketNewsCheckPrompt,
  type MarketNewsCheckPromptRow,
  type MarketNewsCheckSender,
} from "./market-news-check-core.js";
import {
  runMarketNewsCheckCli,
  type MarketNewsCheckDependencies,
} from "./market-news-check.js";

const subject = (overrides: Record<string, unknown> = {}) => ({
  domain: "northwind-robotics.example",
  expected: [
    {
      detail: "arrival_function_head",
      function: "sales",
      kind: "leadership_arrival",
      occurredOn: "2026-11-10",
    },
  ],
  from: "2026-09-01",
  name: "Northwind Robotics",
  scope: "company",
  to: "2026-11-20",
  ...overrides,
});
const file = (...subjects: readonly unknown[]) => JSON.stringify({ subjects });

const refusal = (text: string) => {
  try {
    parseMarketNewsCheckSubjects(text);
  } catch (error) {
    assert.ok(error instanceof MarketNewsCheckInputError);
    return error.code;
  }
  return "accepted";
};

test("a subjects file of up to five companies is accepted", () => {
  const parsed = parseMarketNewsCheckSubjects(
    file(...Array.from({ length: 5 }, () => subject())),
  );
  assert.equal(parsed.length, 5);
  assert.deepEqual(parsed[0]!.expected[0], {
    detail: "arrival_function_head",
    function: "sales",
    kind: "leadership_arrival",
    occurredOn: "2026-11-10",
  });
});

test("a subjects file is refused, by code, for more than five companies", () => {
  assert.equal(
    refusal(file(...Array.from({ length: 6 }, () => subject()))),
    "too_many_subjects",
  );
});

test("a subjects file is refused for an industry or any scope but a company", () => {
  assert.equal(
    refusal(file(subject({ scope: "industry" }))),
    "scope_not_company",
  );
  assert.equal(
    refusal(file(subject({ scope: undefined }))),
    "scope_not_company",
  );
});

test("a subjects file is refused for a window that is not a real range inside 90 days", () => {
  assert.equal(
    refusal(file(subject({ from: "2026-01-01", to: "2026-11-20" }))),
    "window_too_long",
  );
  assert.equal(
    refusal(file(subject({ from: "2026-11-20", to: "2026-11-19" }))),
    "window_invalid",
  );
  assert.equal(
    refusal(file(subject({ from: "2026-02-30", to: "2026-11-19" }))),
    "window_invalid",
  );
  assert.equal(refusal(file(subject({ from: "soon" }))), "window_invalid");
  assert.equal(
    refusal(file(subject({ from: "2026-08-22", to: "2026-11-20" }))),
    "accepted",
    "a window of exactly 90 days is allowed",
  );
});

test("a subjects file is refused for an expected event outside the vocabulary", () => {
  for (const expected of [
    {
      detail: "arrival_ceo",
      function: null,
      kind: "other",
      occurredOn: "2026-11-10",
    },
    {
      detail: "made_up",
      function: null,
      kind: "tender_offer",
      occurredOn: "2026-11-10",
    },
    {
      detail: "arrival_function_head",
      function: "other",
      kind: "leadership_arrival",
      occurredOn: "2026-11-10",
    },
    {
      detail: "arrival_ceo",
      function: null,
      kind: "leadership_arrival",
      occurredOn: "yesterday",
    },
    {
      detail: "arrival_ceo",
      kind: "leadership_arrival",
      occurredOn: "2026-11-10",
    },
  ]) {
    assert.equal(
      refusal(file(subject({ expected: [expected] }))),
      "expected_event_invalid",
    );
  }
});

test("a subjects file that is not JSON or not the shape is refused", () => {
  assert.equal(refusal("not json"), "file_unreadable");
  assert.equal(refusal("[]"), "file_shape_invalid");
  assert.equal(refusal(file()), "file_shape_invalid");
  assert.equal(refusal(file(subject({ extra: "key" }))), "file_shape_invalid");
  assert.equal(refusal(file(subject({ name: "" }))), "file_shape_invalid");
});

test("the arguments are a file, an optional execute and an optional limit up to fifty dollars", () => {
  assert.deepEqual(parseMarketNewsCheckArguments(["--", "set.json"]), {
    execute: false,
    file: "set.json",
    maximumUsd: marketNewsCheckLimits.defaultMaximumUsd,
  });
  assert.deepEqual(
    parseMarketNewsCheckArguments([
      "set.json",
      "--execute",
      "--max-usd",
      "1.25",
    ]),
    { execute: true, file: "set.json", maximumUsd: 1.25 },
  );
  for (const bad of [
    [],
    ["--execute"],
    ["a.json", "b.json"],
    ["a.json", "--max-usd"],
    ["a.json", "--max-usd", "0"],
    ["a.json", "--max-usd", "51"],
    ["a.json", "--max-usd", "1.234"],
    ["a.json", "--max-usd", "1", "--max-usd", "2"],
    ["a.json", "--execute", "--execute"],
    ["a.json", "--unknown"],
  ]) {
    assert.equal(parseMarketNewsCheckArguments(bad), null, bad.join(" "));
  }
});

const pin = {
  id: "aa000000-0000-4000-8000-000000000002",
  model: "gpt-6-sol",
  schemaHash: "s".repeat(64),
  templateHash: "t".repeat(64),
  version: 2,
};
const row: MarketNewsCheckPromptRow = {
  id: pin.id,
  jsonSchema: marketNewsResearchJsonSchema,
  model: pin.model,
  promptTemplate: "Follow the stored instructions.",
  reasoningEffort: "medium",
  schemaHash: pin.schemaHash,
  templateHash: pin.templateHash,
  version: 2,
};

test("the check runs only against the reviewed version 2 row", () => {
  assert.ok(reviewedMarketNewsCheckPrompt(row, pin));
  assert.equal(reviewedMarketNewsCheckPrompt(null, pin), null);
  for (const changed of [
    { version: 1 },
    { id: "aa000000-0000-4000-8000-000000000001" },
    { model: "gpt-5.6-luna" },
    { templateHash: "u".repeat(64) },
    { schemaHash: "u".repeat(64) },
  ]) {
    assert.equal(
      reviewedMarketNewsCheckPrompt({ ...row, ...changed }, pin),
      null,
    );
  }
  assert.equal(
    reviewedMarketNewsCheckPrompt(
      { ...row, version: 1 },
      { ...pin, version: 1 },
    ),
    null,
    "and not against a pin that is not version 2",
  );
});

const prompt = reviewedMarketNewsCheckPrompt(row, pin) as MarketNewsCheckPrompt;
const usage = (inputTokens: number) => ({
  cachedInputTokens: 0,
  inputTokens,
  outputTokens: 20_000,
  reasoningTokens: 0,
  webSearchCalls: 4,
});
const page = "https://news.example/stories/northwind-hires-sales-head";
const answer = (events: readonly object[]) => ({
  events: events.map((event) => ({
    company: {
      domain: "northwind-robotics.example",
      name: "Northwind Robotics",
    },
    function: null,
    sourceUrl: page,
    ...event,
  })),
});

test("a preview calls nothing and spends nothing, in the command and in the plan", async () => {
  let calls = 0;
  const lines: string[] = [];
  const dependencies: MarketNewsCheckDependencies = {
    apiKey: async () => "sk-synthetic",
    createSender: async () => {
      calls += 1;
      return async () => {
        calls += 1;
        throw new Error("called");
      };
    },
    error: (line) => lines.push(line),
    loadPromptRow: async () => {
      calls += 1;
      return row;
    },
    log: (line) => lines.push(line),
    now: () => new Date("2026-11-29T00:00:00Z"),
    pin: () => pin,
    readSubjects: async () => file(subject(), subject()),
  };
  assert.equal(await runMarketNewsCheckCli(["set.json"], dependencies), 0);
  assert.equal(calls, 0);
  assert.match(lines[0]!, /^Preview\. No call is made and nothing is spent/u);
  assert.ok(
    lines.some((line) =>
      line.includes("The limit gates each call and does not cap one"),
    ),
  );
  assert.deepEqual(
    formatMarketNewsCheckPreview(
      parseMarketNewsCheckSubjects(file(subject())),
      0.5,
    ).filter((line) => line.includes("A call starts only while")),
    [
      "A call starts only while what is spent plus $0.50 stays within the limit of $0.50. The limit gates each call and does not cap one: a call dearer than $0.50 can take the total past it by the excess, and then no further call starts.",
    ],
  );
});

test("a refused file, a missing key and a prompt that is not the reviewed one end the command before any call", async () => {
  let sent = 0;
  const lines: string[] = [];
  const base: MarketNewsCheckDependencies = {
    apiKey: async () => "sk-synthetic",
    createSender: async () => async () => {
      sent += 1;
      return { errorCode: "provider_unavailable", outcome: "failed" };
    },
    error: (line) => lines.push(line),
    loadPromptRow: async () => row,
    log: (line) => lines.push(line),
    now: () => new Date("2026-11-29T00:00:00Z"),
    pin: () => pin,
    readSubjects: async () => file(subject()),
  };
  assert.equal(
    await runMarketNewsCheckCli(["set.json", "--execute"], {
      ...base,
      readSubjects: async () =>
        file(...Array.from({ length: 6 }, () => subject())),
    }),
    2,
  );
  assert.match(lines.at(-1)!, /too_many_subjects/u);
  assert.equal(
    await runMarketNewsCheckCli(["set.json", "--execute"], {
      ...base,
      apiKey: async () => null,
    }),
    1,
  );
  assert.match(lines.at(-1)!, /holds no usable OpenAI key/u);
  assert.equal(
    await runMarketNewsCheckCli(["set.json", "--execute"], {
      ...base,
      loadPromptRow: async () => ({ ...row, version: 1 }),
    }),
    1,
  );
  assert.match(lines.at(-1)!, /version 2/u);
  assert.equal(
    await runMarketNewsCheckCli(["set.json", "--execute"], {
      ...base,
      loadPromptRow: async () => null,
    }),
    1,
  );
  assert.equal(sent, 0);
  assert.ok(lines.every((line) => !line.includes("sk-synthetic")));
});

test("the run stops before a call that could pass the limit, and does not send it", async () => {
  const sent: string[] = [];
  const send: MarketNewsCheckSender = async (request) => {
    assert.equal(request.input.subject.scope, "company");
    sent.push(
      request.input.subject.scope === "company"
        ? request.input.subject.company.name
        : "",
    );
    return {
      outcome: "succeeded",
      output: answer([]),
      returnedSourceUrls: [page],
      usage: usage(200_000),
    };
  };
  const subjects = parseMarketNewsCheckSubjects(
    file(
      subject({ name: "One" }),
      subject({ name: "Two" }),
      subject({ name: "Three" }),
    ),
  );
  // One call prices at $0.64, so $0.64 + the $0.50 reserve of a second call passes a $1.00 limit.
  const report = await runMarketNewsCheck({
    maximumUsd: 1,
    now: () => new Date("2026-11-29T00:00:00Z"),
    prompt,
    send,
    subjects,
  });
  assert.deepEqual(sent, ["One"]);
  assert.equal(report.spentMicroUsd, 640_000);
  assert.deepEqual(
    report.results.map((result) => result.outcome),
    ["checked", "not_run", "not_run"],
  );
  assert.ok(
    formatMarketNewsCheckReport(report, subjects).some((line) =>
      line.includes("not run: the spend limit would have been passed"),
    ),
  );
});

test("the limit gates a call and does not cap it: one call dearer than its reserve passes the limit, and nothing starts after it", async () => {
  let sent = 0;
  const subjects = parseMarketNewsCheckSubjects(
    file(subject(), subject(), subject()),
  );
  // The gate admits the first call ($0.00 spent + $0.50 reserve is within $0.60), the call prices at
  // $0.64, and the total is $0.04 past the limit. That is the whole overshoot: the second call is gated.
  const report = await runMarketNewsCheck({
    maximumUsd: 0.6,
    now: () => new Date("2026-11-29T00:00:00Z"),
    prompt,
    send: async () => {
      sent += 1;
      return {
        outcome: "succeeded",
        output: answer([]),
        returnedSourceUrls: [page],
        usage: usage(200_000),
      };
    },
    subjects,
  });
  assert.equal(sent, 1);
  assert.equal(report.spentMicroUsd, 640_000);
  assert.ok(report.spentMicroUsd > report.maximumMicroUsd);
  assert.deepEqual(
    report.results.map((result) => result.outcome),
    ["checked", "not_run", "not_run"],
  );
});

test("a call with no usable usage counts at its reserve, and a failed call too", async () => {
  const outcomes: Awaited<ReturnType<MarketNewsCheckSender>>[] = [
    {
      outcome: "succeeded",
      output: answer([]),
      returnedSourceUrls: [page],
      usage: null,
    },
    { errorCode: "provider_rate_limited", outcome: "failed" },
  ];
  const report = await runMarketNewsCheck({
    maximumUsd: 5,
    now: () => new Date("2026-11-29T00:00:00Z"),
    prompt,
    send: async () => outcomes.shift()!,
    subjects: parseMarketNewsCheckSubjects(file(subject(), subject())),
  });
  assert.equal(report.spentMicroUsd, 1_000_000);
  assert.deepEqual(report.results[1], {
    code: "provider_rate_limited",
    costMicroUsd: null,
    outcome: "failed",
  });
});

test("an answer is grounded like the daily task's: a found event, a missed one, an invented one and a dropped one", async () => {
  const subjects = parseMarketNewsCheckSubjects(
    file(
      subject({
        expected: [
          {
            detail: "arrival_function_head",
            function: "sales",
            kind: "leadership_arrival",
            occurredOn: "2026-11-10",
          },
          {
            detail: "tender_completed",
            function: null,
            kind: "tender_offer",
            occurredOn: "2026-10-20",
          },
        ],
      }),
    ),
  );
  const report = await runMarketNewsCheck({
    maximumUsd: 2.5,
    now: () => new Date("2026-11-29T00:00:00Z"),
    prompt,
    send: async () => ({
      outcome: "succeeded",
      output: answer([
        {
          detail: "arrival_function_head",
          function: "sales",
          kind: "leadership_arrival",
          occurredOn: "2026-11-10",
        },
        {
          detail: "arrival_ceo",
          kind: "leadership_arrival",
          occurredOn: "2026-11-12",
        },
        {
          detail: "arrival_function_head",
          function: null,
          kind: "leadership_arrival",
          occurredOn: "2026-11-14",
        },
        {
          detail: "tender_announced",
          kind: "tender_offer",
          occurredOn: "2026-11-01",
          sourceUrl: "https://news.example/stories/never-returned",
        },
      ]),
      returnedSourceUrls: [page],
      usage: usage(100_000),
    }),
    subjects,
  });
  const result = report.results[0]!;
  assert.equal(result.outcome, "checked");
  if (result.outcome !== "checked") return;
  assert.equal(result.eventsReturned, 4);
  assert.deepEqual(
    result.kept.map((event) => [event.kind, event.detail, event.function]),
    [
      ["leadership_arrival", "arrival_function_head", "sales"],
      ["leadership_arrival", "arrival_ceo", null],
    ],
  );
  assert.equal(result.drops.detail_mismatch, 1);
  assert.equal(result.drops.source_not_returned, 1);
  assert.deepEqual(
    result.found.map((event) => event.detail),
    ["arrival_function_head"],
  );
  assert.deepEqual(
    result.missed.map((event) => event.detail),
    ["tender_completed"],
  );
  assert.deepEqual(
    result.unexpected.map((event) => event.detail),
    ["arrival_ceo"],
  );
  const lines = formatMarketNewsCheckReport(report, subjects).join("\n");
  assert.match(
    lines,
    /found 1 of 2 expected; missed 1; kept events nobody expected 1/u,
  );
  assert.match(lines, /dropped detail_mismatch=1 source_not_returned=1/u);
  assert.ok(
    !lines.includes("Northwind"),
    "no company or model text is printed",
  );
  assert.ok(lines.includes(page), "the returned address is printed");
});

test("an answer that is not the contract's shape is reported as invalid output", async () => {
  const report = await runMarketNewsCheck({
    maximumUsd: 2.5,
    now: () => new Date("2026-11-29T00:00:00Z"),
    prompt,
    send: async () => ({
      outcome: "succeeded",
      output: { events: [{ kind: "layoffs" }] },
      returnedSourceUrls: [page],
      usage: usage(100_000),
    }),
    subjects: parseMarketNewsCheckSubjects(file(subject())),
  });
  assert.deepEqual(report.results[0], {
    code: "market_news_output_invalid",
    costMicroUsd: 440_000,
    outcome: "failed",
  });
});
