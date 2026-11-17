import { describe, expect, it, vi } from "vitest";

import { agentCompanyLookupResponseSchema } from "@provena/contracts";

import {
  runAgentCompanyLookup,
  type AgentCompanyLookupDependencies,
  type BeginAgentCompanyLookupOutcome,
  type SourcingChatExaAdmissionResult,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupOutcome,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  correlationId: id(3),
  numResults: 5,
  query: "payments infrastructure startups",
  toolCallId: id(2),
  turnId: id(1),
};

const row = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: "Builds payments tools for finance teams.",
  foundedYear: 2018,
  fundingTotalUsd: 4_000_000,
  headcount: 120,
  headquarters: {
    address: "1 Synthetic Way",
    city: "Austin",
    country: "United States",
    postalCode: "00000",
  },
  latestRound: { amountUsd: 1_000_000, date: "2025-03", name: "Series B" },
  logoUrl: "https://example.test/logo.png",
  name: "Northwind Synthetic",
  providerCompanyId: "northwind",
  website: "https://www.northwind-synthetic.example.test/about",
  ...overrides,
});

const accepted = (
  rows: readonly SourcingCompanyLookupCompany[],
  costMicroUsd: number | null = 7_000,
): SourcingCompanyLookupOutcome => ({
  dispatched: true,
  metadata: { costMicroUsd, requestId: null, retryAfterMs: null },
  outcome: "accepted",
  value: rows,
});

type Setup = Readonly<{
  admissions?: readonly SourcingChatExaAdmissionResult[];
  begin?: BeginAgentCompanyLookupOutcome["outcome"];
  costThrows?: boolean;
  outcome?: SourcingCompanyLookupOutcome;
}>;

function setup(options: Setup = {}) {
  const queue = [
    ...(options.admissions ?? [
      { admissionId: id(9), outcome: "admitted" as const },
    ]),
  ];
  const calls: string[] = [];
  const admitExaCompanyLookup = vi.fn(async () => {
    calls.push("gate");
    return queue.shift() ?? { outcome: "unavailable" as const };
  });
  const recordExaCompanyLookupCooldown = vi.fn(async () => {
    calls.push("cooldown");
  });
  const beginAgentCompanyLookup = vi.fn(async () => {
    calls.push("begin");
    return { outcome: options.begin ?? ("admitted" as const) };
  });
  const recordAgentCompanyLookupCost = vi.fn(async () => {
    calls.push("cost");
    if (options.costThrows === true) throw new Error("database down");
    return { outcome: "recorded" as const };
  });
  const lookup = vi.fn(async () => {
    calls.push("lookup");
    return options.outcome ?? accepted([row()]);
  });
  const sleeps: number[] = [];
  const dependencies: AgentCompanyLookupDependencies = {
    admission: { admitExaCompanyLookup, recordExaCompanyLookupCooldown },
    doors: { beginAgentCompanyLookup, recordAgentCompanyLookupCost },
    lookup: { lookup, provider: "exa" },
    now: () => new Date("2026-11-14T12:00:00.000Z"),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  };
  return {
    beginAgentCompanyLookup,
    calls,
    dependencies,
    lookup,
    recordAgentCompanyLookupCost,
    recordExaCompanyLookupCooldown,
    sleeps,
  };
}

describe("runAgentCompanyLookup", () => {
  it("admits, records the dispatch, calls the provider once, records the cost and returns the companies", async () => {
    const fixture = setup();
    const result = await runAgentCompanyLookup(fixture.dependencies, command);
    expect(fixture.calls).toEqual(["gate", "begin", "lookup", "cost"]);
    expect(fixture.beginAgentCompanyLookup).toHaveBeenCalledWith({
      toolCallId: id(2),
      turnId: id(1),
    });
    expect(fixture.recordAgentCompanyLookupCost).toHaveBeenCalledWith({
      costMicroUsd: 7_000,
      toolCallId: id(2),
    });
    expect(fixture.lookup).toHaveBeenCalledWith(
      { numResults: 5, query: "payments infrastructure startups" },
      {
        correlationId: id(3),
        deadline: new Date("2026-11-14T12:00:20.000Z"),
      },
    );
    expect(result).toEqual({
      companies: [
        {
          description: "Builds payments tools for finance teams.",
          domain: "northwind-synthetic.example.test",
          foundedYear: 2018,
          fundingTotalUsd: 4_000_000,
          headcount: 120,
          headquarters: { city: "Austin", country: "United States" },
          latestRound: {
            amountUsd: 1_000_000,
            date: "2025-03",
            name: "Series B",
          },
          name: "Northwind Synthetic",
          providerCompanyId: "northwind",
        },
      ],
      costRecorded: true,
      droppedCount: 0,
      ok: true,
    });
  });

  it.each([
    ["https://www.warp-synthetic.test/about", "warp-synthetic.test"],
    ["HTTP://Shop.Warp-Synthetic.test/", "shop.warp-synthetic.test"],
    ["warp-synthetic.test/careers", "warp-synthetic.test"],
    ["https://www.linkedin.com/company/warp-synthetic", null],
    ["https://uk.linkedin.com/company/warp-synthetic", null],
    ["https://en.wikipedia.org/wiki/Warp", null],
    ["https://www.crunchbase.com/organization/warp", null],
    ["https://notlinkedin.com/", "notlinkedin.com"],
    ["https://bit.ly/warp", null],
    [`https://${"a".repeat(60)}.${"b".repeat(60)}.test/`, null],
    ["https://127.0.0.1/", null],
    ["https://localhost/", null],
    ["not a url", null],
    [null, null],
  ])(
    "reports the company's own domain from the result address %j as %j",
    async (website, expected) => {
      const result = await runAgentCompanyLookup(
        setup({ outcome: accepted([row({ website })]) }).dependencies,
        command,
      );
      expect(result.ok && result.companies[0]?.domain).toBe(expected);
      expect(
        agentCompanyLookupResponseSchema.safeParse({
          companies: result.ok ? result.companies : [],
          droppedCount: 0,
          outcome: "found",
        }).success,
      ).toBe(true);
    },
  );

  it("refuses a query that asks for an age or a gender before anything else runs", async () => {
    const fixture = setup();
    const result = await runAgentCompanyLookup(fixture.dependencies, {
      ...command,
      query: "founders under 30",
    });
    expect(result).toMatchObject({
      code: "query_protected_attribute",
      ok: false,
    });
    expect(fixture.calls).toEqual([]);
  });

  it("waits for the gate a short while and then gives up without dispatching", async () => {
    const waits = setup({
      admissions: [
        { outcome: "waiting", retryAfterMs: 500 },
        { admissionId: id(9), outcome: "admitted" },
      ],
    });
    expect(
      await runAgentCompanyLookup(waits.dependencies, command),
    ).toMatchObject({ ok: true });
    expect(waits.sleeps).toEqual([500]);

    const tooLong = setup({
      admissions: [{ outcome: "waiting", retryAfterMs: 2_001 }],
    });
    expect(await runAgentCompanyLookup(tooLong.dependencies, command)).toEqual({
      code: "unavailable",
      costRecorded: false,
      ok: false,
    });
    expect(tooLong.calls).toEqual(["gate"]);

    // Five lookups that start together wake together; the last one loses
    // four rounds before the gate admits it, and is still sent.
    const crowded = setup({
      admissions: [
        ...Array.from({ length: 4 }, () => ({
          outcome: "waiting" as const,
          retryAfterMs: 100,
        })),
        { admissionId: id(9), outcome: "admitted" },
      ],
    });
    expect(
      await runAgentCompanyLookup(crowded.dependencies, command),
    ).toMatchObject({ ok: true });
    expect(crowded.sleeps).toEqual([100, 100, 100, 100]);

    // It tries once more than a turn can have lookups, then gives up unsent.
    const forever = setup({
      admissions: [
        ...Array.from({ length: 11 }, () => ({
          outcome: "waiting" as const,
          retryAfterMs: 100,
        })),
        { admissionId: id(9), outcome: "admitted" },
      ],
    });
    expect(
      await runAgentCompanyLookup(forever.dependencies, command),
    ).toMatchObject({
      code: "unavailable",
    });
    expect(forever.calls).toEqual(Array.from({ length: 11 }, () => "gate"));

    const closed = setup({ admissions: [{ outcome: "unavailable" }] });
    expect(
      await runAgentCompanyLookup(closed.dependencies, command),
    ).toMatchObject({
      code: "unavailable",
    });
    expect(closed.calls).toEqual(["gate"]);
  });

  it("does not dispatch a call the gate admitted and the door refused", async () => {
    for (const [begin, code] of [
      ["cap_reached", "cap_reached"],
      ["stale", "stale"],
      ["not_found", "stale"],
      ["invalid_request", "stale"],
      ["already_dispatched", "unavailable"],
    ] as const) {
      const fixture = setup({ begin });
      expect(
        await runAgentCompanyLookup(fixture.dependencies, command),
      ).toEqual({
        code,
        costRecorded: false,
        ok: false,
      });
      expect(fixture.calls, begin).toEqual(["gate", "begin"]);
    }
  });

  it("records the cooldown on a rate limit, from Retry-After or the default, and keeps the cost", async () => {
    const limited = (
      retryAfterMs: number | null,
    ): SourcingCompanyLookupOutcome => ({
      dispatched: true,
      errorCode: "provider_rate_limited",
      metadata: { costMicroUsd: 3_000, requestId: null, retryAfterMs },
      outcome: "failed",
      retryable: true,
    });
    for (const [retryAfter, recorded] of [
      [12_000, 12_000],
      [null, 5_000],
      [-5, 0],
      [9_000_000, 3_600_000],
    ] as const) {
      const fixture = setup({ outcome: limited(retryAfter) });
      expect(
        await runAgentCompanyLookup(fixture.dependencies, command),
      ).toEqual({
        code: "provider_rate_limited",
        costRecorded: true,
        ok: false,
      });
      expect(fixture.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
        admissionId: id(9),
        retryAfterMs: recorded,
      });
      expect(fixture.lookup).toHaveBeenCalledTimes(1);
    }
  });

  it("makes one call and reports any other failure or an ambiguous answer as unavailable", async () => {
    const failure: SourcingCompanyLookupOutcome = {
      dispatched: true,
      errorCode: "provider_unavailable",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
      outcome: "failed",
      retryable: true,
    };
    const ambiguous: SourcingCompanyLookupOutcome = {
      dispatched: true,
      errorCode: "provider_timeout",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
      outcome: "ambiguous",
    };
    for (const outcome of [failure, ambiguous]) {
      const fixture = setup({ outcome });
      expect(
        await runAgentCompanyLookup(fixture.dependencies, command),
      ).toEqual({
        code: "unavailable",
        costRecorded: true,
        ok: false,
      });
      expect(fixture.lookup).toHaveBeenCalledTimes(1);
      expect(fixture.recordExaCompanyLookupCooldown).not.toHaveBeenCalled();
      expect(fixture.recordAgentCompanyLookupCost).not.toHaveBeenCalled();
    }
  });

  it("records no cost for a free or unreported call, and survives a failed cost write", async () => {
    for (const cost of [0, null]) {
      const fixture = setup({ outcome: accepted([row()], cost) });
      expect(
        await runAgentCompanyLookup(fixture.dependencies, command),
      ).toMatchObject({ ok: true });
      expect(fixture.recordAgentCompanyLookupCost).not.toHaveBeenCalled();
    }
    const broken = setup({ costThrows: true });
    expect(
      await runAgentCompanyLookup(broken.dependencies, command),
    ).toMatchObject({
      costRecorded: false,
      ok: true,
    });
    const huge = setup({ outcome: accepted([row()], 9_000_000_000) });
    await runAgentCompanyLookup(huge.dependencies, command);
    expect(huge.recordAgentCompanyLookupCost).toHaveBeenCalledWith({
      costMicroUsd: 1_000_000_000,
      toolCallId: id(2),
    });
  });

  it("stops waiting for the gate once a provider call would no longer fit the budget", async () => {
    let elapsed = 0;
    const base = new Date("2026-11-14T12:00:00.000Z").getTime();
    const fixture = setup({
      admissions: [
        ...Array.from({ length: 10 }, () => ({
          outcome: "waiting" as const,
          retryAfterMs: 2_000,
        })),
        { admissionId: id(9), outcome: "admitted" },
      ],
    });
    const result = await runAgentCompanyLookup(
      {
        ...fixture.dependencies,
        now: () => new Date(base + elapsed),
        sleep: async (ms) => {
          elapsed += ms;
        },
      },
      command,
    );
    expect(result).toMatchObject({ code: "unavailable", ok: false });
    // Twenty seconds less the five a provider call needs leaves seven waits.
    expect(elapsed).toBe(14_000);
    expect(fixture.lookup).not.toHaveBeenCalled();
  });

  it("counts the provider deadline from the start, so gate waits do not extend the call", async () => {
    let elapsed = 0;
    const base = new Date("2026-11-14T12:00:00.000Z").getTime();
    const fixture = setup({
      admissions: [
        { outcome: "waiting", retryAfterMs: 2_000 },
        { outcome: "waiting", retryAfterMs: 2_000 },
        { admissionId: id(9), outcome: "admitted" },
      ],
    });
    const result = await runAgentCompanyLookup(
      {
        ...fixture.dependencies,
        now: () => new Date(base + elapsed),
        sleep: async (ms) => {
          elapsed += ms;
        },
      },
      command,
    );
    expect(result).toMatchObject({ ok: true });
    expect(elapsed).toBe(4_000);
    const [, options] = fixture.lookup.mock.calls[0] as unknown as [
      unknown,
      { deadline: Date },
    ];
    expect(options.deadline.getTime()).toBe(base + 20_000);
  });

  it("does not pay for a call the gate wait left too little time for", async () => {
    let elapsed = 0;
    const base = new Date("2026-11-14T12:00:00.000Z").getTime();
    const fixture = setup();
    const admitted = fixture.dependencies.admission.admitExaCompanyLookup;
    const result = await runAgentCompanyLookup(
      {
        ...fixture.dependencies,
        admission: {
          ...fixture.dependencies.admission,
          admitExaCompanyLookup: async () => {
            elapsed += 16_000;
            return admitted();
          },
        },
        now: () => new Date(base + elapsed),
      },
      command,
    );
    expect(result).toEqual({
      code: "unavailable",
      costRecorded: false,
      ok: false,
    });
    expect(fixture.beginAgentCompanyLookup).not.toHaveBeenCalled();
    expect(fixture.lookup).not.toHaveBeenCalled();
  });

  it("drops a row with no id, a long id, a name that is not a plain label, a repeat or beyond ten", async () => {
    const rows = [
      row({ providerCompanyId: "kept" }),
      row({ providerCompanyId: null, name: "No id" }),
      row({ providerCompanyId: "x".repeat(65), name: "Long id" }),
      row({ name: null, providerCompanyId: "no-name" }),
      row({ name: " padded ", providerCompanyId: "padded" }),
      row({ name: "Pipe|Name", providerCompanyId: "pipe" }),
      row({ name: "Repeat", providerCompanyId: "kept" }),
    ];
    const result = await runAgentCompanyLookup(
      setup({ outcome: accepted(rows) }).dependencies,
      command,
    );
    expect(result).toMatchObject({ droppedCount: 6, ok: true });
    expect(
      result.ok && result.companies.map((company) => company.providerCompanyId),
    ).toEqual(["kept"]);

    const many = Array.from({ length: 12 }, (_, index) =>
      row({
        name: `Company ${String(index)}`,
        providerCompanyId: `id-${String(index)}`,
      }),
    );
    const capped = await runAgentCompanyLookup(
      setup({ outcome: accepted(many) }).dependencies,
      command,
    );
    expect(capped.ok && capped.companies).toHaveLength(10);
    expect(capped).toMatchObject({ droppedCount: 2 });
  });

  it("counts results the adapter dropped as unreadable with its own drops", async () => {
    const result = await runAgentCompanyLookup(
      setup({
        outcome: {
          dispatched: true,
          droppedCount: 2,
          metadata: {
            costMicroUsd: 7_000,
            requestId: null,
            retryAfterMs: null,
          },
          outcome: "accepted",
          value: [row(), row({ providerCompanyId: null })],
        },
      }).dependencies,
      command,
    );
    expect(result).toMatchObject({ droppedCount: 3, ok: true });
    expect(result.ok && result.companies).toHaveLength(1);
  });

  it("normalises numbers and text it cannot trust to null or a bound", async () => {
    const odd = row({
      description: `${"d".repeat(400)}`,
      foundedYear: 12,
      fundingTotalUsd: -5,
      headcount: 12.5,
      headquarters: {
        address: null,
        city: "  ",
        country: "C".repeat(150),
        postalCode: null,
      },
      latestRound: { amountUsd: Number.NaN, date: null, name: "R" },
    });
    const result = await runAgentCompanyLookup(
      setup({ outcome: accepted([odd]) }).dependencies,
      command,
    );
    expect(result.ok && result.companies[0]).toEqual({
      description: "d".repeat(300),
      domain: "northwind-synthetic.example.test",
      foundedYear: null,
      fundingTotalUsd: null,
      headcount: null,
      headquarters: { city: null, country: "C".repeat(100) },
      latestRound: { amountUsd: null, date: null, name: "R" },
      name: "Northwind Synthetic",
      providerCompanyId: "northwind",
    });
  });

  it("returns rows the response schema accepts: UTF-16 limits, a long date and out-of-range numbers", async () => {
    const star = "\u{1F680}";
    const odd = row({
      // 200 astral characters are 400 UTF-16 units; the cut keeps 150 whole pairs.
      description: star.repeat(200),
      fundingTotalUsd: 5e13,
      headcount: 50_000_000,
      headquarters: {
        address: null,
        city: star.repeat(80),
        country: `${"c".repeat(99)}${star}`,
        postalCode: null,
      },
      latestRound: {
        amountUsd: 1e14,
        date: "2025-03-01T00:00:00.000Z and a long trailing note",
        name: star.repeat(60),
      },
    });
    const result = await runAgentCompanyLookup(
      setup({ outcome: accepted([odd]) }).dependencies,
      command,
    );
    if (!result.ok) throw new Error("expected a found answer");
    const company = result.companies[0]!;
    expect(
      agentCompanyLookupResponseSchema.safeParse({
        companies: result.companies,
        droppedCount: result.droppedCount,
        outcome: "found",
      }).success,
    ).toBe(true);
    expect(company.description).toBe(star.repeat(150));
    expect(company.headquarters?.city).toBe(star.repeat(50));
    expect(company.headquarters?.country).toBe("c".repeat(99));
    expect(company.latestRound?.date).toHaveLength(40);
    expect(company.latestRound?.name).toBe(star.repeat(50));
    expect(company.fundingTotalUsd).toBeNull();
    expect(company.headcount).toBeNull();
    expect(company.latestRound?.amountUsd).toBeNull();
    for (const text of [
      company.description,
      company.headquarters?.city,
      company.headquarters?.country,
      company.latestRound?.name,
    ]) {
      expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
    }
  });

  it("treats a malformed command as unavailable without touching a port", async () => {
    for (const bad of [
      { ...command, query: "" },
      { ...command, numResults: 11 },
      { ...command, turnId: "x" },
      { ...command, correlationId: "x" },
    ]) {
      const fixture = setup();
      expect(
        await runAgentCompanyLookup(fixture.dependencies, bad),
      ).toMatchObject({
        code: "unavailable",
        ok: false,
      });
      expect(fixture.calls).toEqual([]);
    }
  });
});
