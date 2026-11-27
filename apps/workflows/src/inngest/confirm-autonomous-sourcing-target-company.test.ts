// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(
  () => [] as { fields: Record<string, unknown>; message: string }[],
);
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import {
  type AutonomousSourcingStageFactsPort,
  type AutonomousSourcingTargetConfirmationWorkerPort,
  type ClaimAutonomousSourcingTargetConfirmationPortResult,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupCompany,
} from "@provena/application";
import { assertNoPersonalData, FakeExaCompanySearch } from "@provena/testkit";

import { createConfirmAutonomousSourcingTargetCompany } from "./confirm-autonomous-sourcing-target-company";

const ids = {
  claim: "00000000-0000-4000-8000-000000000901",
  company: "00000000-0000-4000-8000-000000000902",
  correlation: "00000000-0000-4000-8000-000000000903",
  job: "00000000-0000-4000-8000-000000000904",
  lookup: "00000000-0000-4000-8000-000000000905",
  outbox: "00000000-0000-4000-8000-000000000906",
  role: "00000000-0000-4000-8000-000000000907",
  target: "00000000-0000-4000-8000-000000000908",
} as const;

const secretCompany = "Quillfeather Analytics";

type Store = AutonomousSourcingTargetConfirmationWorkerPort &
  AutonomousSourcingStageFactsPort &
  SourcingChatExaAdmission;

const claimed = (
  overrides: Partial<
    Extract<
      ClaimAutonomousSourcingTargetConfirmationPortResult,
      { outcome: "claimed" }
    >
  > = {},
): ClaimAutonomousSourcingTargetConfirmationPortResult => ({
  claimToken: ids.claim,
  leaseExpiresAt: "2026-11-21T12:11:00.000Z",
  name: secretCompany,
  outcome: "claimed",
  queryText: `${secretCompany} quillfeather.example`,
  requestedDomain: "quillfeather.example",
  roleId: ids.role,
  targetCompanyId: ids.target,
  targetStatus: "pending_lookup",
  targetStatusReason: null,
  ...overrides,
});

function database(overrides: Partial<Store> = {}): Store {
  return {
    admitExaCompanyLookup: vi
      .fn<Store["admitExaCompanyLookup"]>()
      .mockResolvedValue({ admissionId: ids.outbox, outcome: "admitted" }),
    beginAutonomousSourcingTargetConfirmation: vi
      .fn<Store["beginAutonomousSourcingTargetConfirmation"]>()
      .mockResolvedValue({ lookupId: ids.lookup, outcome: "admitted" }),
    claimAutonomousSourcingTargetConfirmation: vi
      .fn<Store["claimAutonomousSourcingTargetConfirmation"]>()
      .mockResolvedValue(claimed()),
    deadLetterAutonomousSourcingTargetConfirmation: vi
      .fn<Store["deadLetterAutonomousSourcingTargetConfirmation"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    recordAutonomousSourcingStageFacts: vi
      .fn<Store["recordAutonomousSourcingStageFacts"]>()
      .mockResolvedValue({ outcome: "recorded" }),
    recordExaCompanyLookupCooldown: vi
      .fn<Store["recordExaCompanyLookupCooldown"]>()
      .mockResolvedValue(undefined),
    settleAutonomousSourcingTargetConfirmation: vi
      .fn<Store["settleAutonomousSourcingTargetConfirmation"]>()
      .mockImplementation(async (command) => ({
        outcome: command.release ? "released" : "settled",
      })),
    ...overrides,
  };
}

function event() {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.job,
      roleId: ids.role,
      schemaVersion: 1,
    },
    name: "provena/autonomous-sourcing-target-company.confirm.requested.v1",
  };
}

const company = (
  name: string,
  providerCompanyId: string,
  website: string | null,
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name,
  providerCompanyId,
  website,
});

function workflow(
  db: Store,
  lookup: FakeExaCompanySearch,
  sleeps: readonly string[] = [],
) {
  const fn = createConfirmAutonomousSourcingTargetCompany(
    new Inngest({
      id: "confirm-autonomous-sourcing-target-company-test",
      isDev: true,
    }),
    db,
    lookup,
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches
  // is mocked as a step that completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((id) => ({ handler: () => undefined, id })),
  });
}

const confirmingLookup = () =>
  new FakeExaCompanySearch({
    kind: "ok",
    rows: [
      company(
        `${secretCompany}, Inc.`,
        "exa-quillfeather",
        "https://quillfeather.example",
      ),
    ],
  });

let db: Store;

beforeEach(() => {
  db = database();
  logged.length = 0;
});

describe("confirm autonomous sourcing target company workflow", () => {
  it("declares one check per Role, three crash retries and the confirm event", () => {
    const fn = createConfirmAutonomousSourcingTargetCompany(
      new Inngest({
        id: "confirm-autonomous-sourcing-target-company-test",
        isDev: true,
      }),
      db,
      confirmingLookup(),
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { event: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("confirm-autonomous-sourcing-target-company-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([
      { limit: 2 },
      { key: "event.data.roleId", limit: 1 },
    ]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/autonomous-sourcing-target-company.confirm.requested.v1",
    ]);
  });

  it("confirms a company with one lookup and settles the job as confirmed", async () => {
    const lookup = confirmingLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "settled",
      resultCode: "confirmed",
    });
    expect(lookup.requests).toHaveLength(1);
    expect(lookup.requests[0]!.request).toEqual({
      numResults: 5,
      query: `${secretCompany} quillfeather.example`,
    });
    expect(db.claimAutonomousSourcingTargetConfirmation).toHaveBeenCalledWith(
      ids.job,
    );
    expect(db.beginAutonomousSourcingTargetConfirmation).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobRunId: ids.job,
      skipReason: null,
    });
    expect(db.settleAutonomousSourcingTargetConfirmation).toHaveBeenCalledTimes(
      1,
    );
    expect(
      vi.mocked(db.settleAutonomousSourcingTargetConfirmation).mock
        .calls[0]![0],
    ).toMatchObject({
      lookup: {
        costMicroUsd: 7_000,
        domain: "quillfeather.example",
        lookupId: ids.lookup,
        name: `${secretCompany}, Inc.`,
        outcome: "resolved",
        providerCompanyId: "exa-quillfeather",
      },
      release: false,
      resultCode: "confirmed",
    });
  });

  it("keeps the size and funding a confirmed company's answer carried", async () => {
    const lookup = new FakeExaCompanySearch({
      kind: "ok",
      rows: [
        {
          ...company(
            `${secretCompany}, Inc.`,
            "exa-quillfeather",
            "https://quillfeather.example",
          ),
          fundingTotalUsd: 5_000_000,
          headcount: 40,
          latestRound: {
            amountUsd: null,
            date: "2026-01-02",
            name: "Series A",
          },
        },
      ],
    });

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.result).toMatchObject({ resultCode: "confirmed" });
    expect(
      db.recordAutonomousSourcingStageFacts,
    ).toHaveBeenCalledExactlyOnceWith({
      fundingTotalUsd: 5_000_000,
      headcount: 40,
      latestRound: "series_a",
      latestRoundOn: "2026-01-02",
      providerCompanyId: "exa-quillfeather",
    });
  });

  it("keeps nothing for a company the provider does not know", async () => {
    const lookup = new FakeExaCompanySearch({
      kind: "ok",
      rows: [company("Northwind Synthetic", "exa-northwind", null)],
    });

    await workflow(db, lookup).execute({ events: [event()] });

    expect(db.recordAutonomousSourcingStageFacts).not.toHaveBeenCalled();
  });

  it("settles a company the provider does not know as not confirmed", async () => {
    const lookup = new FakeExaCompanySearch({
      kind: "ok",
      rows: [company("Northwind Synthetic", "exa-northwind", null)],
    });

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.result).toMatchObject({
      outcome: "settled",
      resultCode: "not_confirmed",
    });
    expect(lookup.requests).toHaveLength(1);
  });

  it("settles a lost answer as uncertain and never looks the company up again", async () => {
    const lookup = new FakeExaCompanySearch("ambiguous");

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.result).toMatchObject({
      outcome: "settled",
      resultCode: "uncertain",
    });
    expect(lookup.requests).toHaveLength(1);
    expect(
      vi.mocked(db.settleAutonomousSourcingTargetConfirmation).mock.calls[0]![0]
        .lookup,
    ).toMatchObject({
      costMicroUsd: 7_000,
      costReported: false,
      outcome: "ambiguous",
    });
  });

  it("settles a company a crashed attempt left interrupted without calling the provider", async () => {
    vi.mocked(db.claimAutonomousSourcingTargetConfirmation).mockResolvedValue(
      claimed({
        targetStatus: "not_found",
        targetStatusReason: "lookup_interrupted",
      }),
    );
    const lookup = confirmingLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.result).toMatchObject({
      outcome: "settled",
      resultCode: "uncertain",
    });
    expect(lookup.requests).toHaveLength(0);
    expect(db.beginAutonomousSourcingTargetConfirmation).not.toHaveBeenCalled();
  });

  it("hands the job back on a 429, sleeps through the cooldown and checks again", async () => {
    const lookup = new FakeExaCompanySearch("rate_limited");

    const result = await workflow(db, lookup, [
      "wait-for-target-confirmation-0",
      "wait-for-target-confirmation-1",
    ]).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    // Two rounds are handed back and the third, the last, ends the job.
    expect(result.result).toMatchObject({
      outcome: "settled",
      resultCode: "provider_rate_limited",
    });
    expect(lookup.requests).toHaveLength(3);
    const settles = vi
      .mocked(db.settleAutonomousSourcingTargetConfirmation)
      .mock.calls.map(([command]) => ({
        release: command.release,
        resultCode: command.resultCode,
      }));
    expect(settles).toEqual([
      { release: true, resultCode: null },
      { release: true, resultCode: null },
      { release: false, resultCode: "provider_rate_limited" },
    ]);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledTimes(3);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: ids.outbox,
      retryAfterMs: 7_000,
    });
  });

  it("fails the job with a named reason when no Exa key is configured", async () => {
    const lookup = new FakeExaCompanySearch("unavailable");

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.result).toMatchObject({
      outcome: "settled",
      resultCode: "provider_not_configured",
    });
    expect(
      vi.mocked(db.settleAutonomousSourcingTargetConfirmation).mock.calls[0]![0]
        .lookup,
    ).toMatchObject({
      costMicroUsd: 0,
      errorCode: "provider_not_configured",
      outcome: "not_sent",
    });
  });

  it("sends nothing when the begin door refuses the company", async () => {
    vi.mocked(db.beginAutonomousSourcingTargetConfirmation).mockResolvedValue({
      outcome: "monthly_cap_reached",
    });
    const lookup = confirmingLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.result).toMatchObject({
      outcome: "settled",
      resultCode: "monthly_cap_reached",
    });
    expect(lookup.requests).toHaveLength(0);
  });

  it("retries a busy claim after the lease without reaching the provider", async () => {
    vi.mocked(db.claimAutonomousSourcingTargetConfirmation).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-21T12:11:00.000Z",
    });
    const lookup = confirmingLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "autonomous_sourcing_target_confirmation_busy",
      name: "RetryAfterError",
    });
    expect(lookup.requests).toHaveLength(0);
    expect(db.beginAutonomousSourcingTargetConfirmation).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns a %s claim without reaching the provider",
    async (outcome) => {
      vi.mocked(db.claimAutonomousSourcingTargetConfirmation).mockResolvedValue(
        { outcome },
      );
      const lookup = confirmingLookup();

      const result = await workflow(db, lookup).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome,
        resultCode: null,
      });
      expect(lookup.requests).toHaveLength(0);
    },
  );

  it("fails the run, without a second lookup, when the settle throws", async () => {
    vi.mocked(db.settleAutonomousSourcingTargetConfirmation).mockRejectedValue(
      new Error("database unavailable"),
    );
    const lookup = confirmingLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toMatchObject({ message: "database unavailable" });
    expect(lookup.requests).toHaveLength(1);
  });

  it("carries only identifiers, codes and counts in its output and its log", async () => {
    const result = await workflow(db, confirmingLookup()).execute({
      events: [event()],
    });

    const serialised = JSON.stringify({ logged, result: result.result });
    expect(serialised).not.toContain(secretCompany);
    expect(serialised).not.toContain("quillfeather");
    assertNoPersonalData("company check result", result.result);
    assertNoPersonalData("company check log records", logged);
    expect(logged).toEqual([
      {
        fields: {
          job_run_id: ids.job,
          lookup_sent: true,
          outcome: "settled",
          result_code: "confirmed",
          retry_after_ms: null,
          round: 0,
        },
        message: "autonomous_sourcing_target_confirmation_step",
      },
    ]);
  });

  describe("when retries are spent", () => {
    type FailureHandler = (context: {
      event: { data: { event: { data: unknown } } };
      step: {
        run: (id: string, handler: () => unknown) => Promise<unknown>;
        sleepUntil: (id: string, date: Date) => Promise<void>;
      };
    }) => Promise<unknown>;

    function failure(store: Store) {
      const fn = createConfirmAutonomousSourcingTargetCompany(
        new Inngest({
          id: "confirm-autonomous-sourcing-target-company-test",
          isDev: true,
        }),
        store,
        confirmingLookup(),
      );
      const onFailure = (
        fn as unknown as { opts: { onFailure: FailureHandler } }
      ).opts.onFailure;
      const steps: string[] = [];
      const wakeTimes: Date[] = [];
      const sleepUntil = vi.fn(async (id: string, date: Date) => {
        steps.push(id);
        wakeTimes.push(date);
      });
      return {
        run: () =>
          onFailure({
            event: { data: { event: event() } },
            step: {
              run: async (id, handler) => {
                steps.push(id);
                return handler();
              },
              sleepUntil,
            },
          }),
        sleepUntil,
        steps,
        wakeTimes,
      };
    }

    it("dead-letters the job the original event named", async () => {
      const handler = failure(db);
      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(
        db.deadLetterAutonomousSourcingTargetConfirmation,
      ).toHaveBeenCalledWith(ids.job);
      expect(handler.steps).toEqual([
        "dead-letter-autonomous-sourcing-target-confirmation",
      ]);
      expect(handler.sleepUntil).not.toHaveBeenCalled();
    });

    it("waits through each live lease before dead-lettering", async () => {
      vi.mocked(db.deadLetterAutonomousSourcingTargetConfirmation)
        .mockResolvedValueOnce({
          outcome: "busy",
          retryAt: "2026-11-21T12:11:00.000Z",
        })
        .mockResolvedValueOnce({ outcome: "dead_lettered" });
      const handler = failure(db);

      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(handler.steps).toEqual([
        "dead-letter-autonomous-sourcing-target-confirmation",
        "wait-for-autonomous-sourcing-target-confirmation-lease",
        "dead-letter-autonomous-sourcing-target-confirmation-after-lease-1",
      ]);
      expect(handler.wakeTimes).toEqual([new Date("2026-11-21T12:11:01.000Z")]);
    });

    it("touches no job when the envelope no longer parses", async () => {
      const fn = createConfirmAutonomousSourcingTargetCompany(
        new Inngest({
          id: "confirm-autonomous-sourcing-target-company-test",
          isDev: true,
        }),
        db,
        confirmingLookup(),
      );
      const onFailure = (
        fn as unknown as { opts: { onFailure: FailureHandler } }
      ).opts.onFailure;
      await expect(
        onFailure({
          event: { data: { event: { data: { recordId: "x" } } } },
          step: {
            run: async (_id, handler) => handler(),
            sleepUntil: vi.fn(),
          },
        }),
      ).resolves.toStrictEqual({ outcome: "not_found" });
      expect(
        db.deadLetterAutonomousSourcingTargetConfirmation,
      ).not.toHaveBeenCalled();
    });
  });
});
