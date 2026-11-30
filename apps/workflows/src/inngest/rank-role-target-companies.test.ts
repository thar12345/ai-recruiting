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

import { roleTargetRankingRequestedEventName } from "@provena/contracts";
import {
  companyAsOfSettingsFromPolicy,
  talentIntelligencePolicyDefaults,
  type TalentRoleBriefInputs,
} from "@provena/domain";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createRankRoleTargetCompanies,
  roleTargetRankingRequestedEvent,
} from "./rank-role-target-companies";

type Store = Parameters<typeof createRankRoleTargetCompanies>[1];

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = id(1);
const correlation = id(3);
const policyId = id(7);
const named = id(11);
const now = new Date("2026-11-30T10:25:00.000Z");

const briefInputs = (approved = true): TalentRoleBriefInputs => ({
  approved: approved
    ? {
        locationRules: [],
        mustHaves: [],
        seniorityBand: {
          levelMax: "lead",
          levelMin: "senior",
          yearsMax: 12,
          yearsMin: 5,
        },
        source: {
          approvedAt: new Date("2026-11-01T10:00:00.000Z"),
          kind: "role_brain",
          versionId: id(40),
          versionNumber: 3,
        },
        targetCompanies: [{ key: "target_company:0", text: "Named Works" }],
      }
    : null,
  clientStage: {
    fundingTotalUsd: null,
    growthBasisPoints: 3000,
    headcount: 200,
    latestRound: null,
    latestRoundOn: null,
    source: "member",
  },
  companyDomain: "client.example",
  companyId: id(4),
  companyName: "Client Co",
  functionCorrection: null,
  roleId,
  roleTitle: "Account Executive",
});

const event = (n: number) => ({
  data: {
    candidacyId: null,
    causationId: null,
    companyId: id(4),
    correlationId: correlation,
    outboxEventId: id(700 + n),
    recordId: id(800 + n),
    roleId,
    schemaVersion: 1,
  },
  name: roleTargetRankingRequestedEventName,
});

function store(
  options: {
    pending?: readonly string[];
    approved?: boolean;
    publish?: "stored" | "unchanged";
    followUp?: boolean;
    retriggersSeen?: number;
  } = {},
) {
  const pending = options.pending ?? [id(801), id(802), id(803)];
  const publish = vi.fn(
    async (command: { requestIds: readonly string[]; set: unknown }) =>
      command.set === null
        ? ({
            followUpRequested: options.followUp ?? false,
            outcome: "settled",
            settledCount: command.requestIds.length,
          } as const)
        : ({
            followUpRequested: options.followUp ?? false,
            outcome: options.publish ?? "stored",
            setId: id(60),
            setNumber: 1,
            settledCount: command.requestIds.length,
          } as const),
  );
  const database = {
    loadCompanyOutcomesForRole: vi.fn(async () => ({
      outcome: "role_not_found" as const,
    })),
    loadMarketCompanyAsOfHistories: vi.fn(
      async (command: { pairs: readonly { marketCompanyId: string }[] }) => ({
        histories: [
          ...new Set(command.pairs.map((pair) => pair.marketCompanyId)),
        ].map((marketCompanyId) => ({
          fundingStoredOn: "2026-11-01",
          functionMonths: [],
          headcountPoints: [
            {
              headcount: 100,
              observedOn: "2026-11-20",
              provider: "crust" as const,
            },
          ],
          listedOn: null,
          marketCompanyId,
          rounds: [],
          trackingStatus: "tracked" as const,
        })),
        outcome: "loaded" as const,
        policyVersion: 1,
        settings: companyAsOfSettingsFromPolicy(
          talentIntelligencePolicyDefaults,
        ),
      }),
    ),
    loadRoleTalentStudy: vi.fn(async () => ({
      active: null,
      outcome: "loaded" as const,
      study: null,
    })),
    loadRoleTargetRankingState: vi.fn(async () => ({
      current: null,
      outcome: "loaded" as const,
      pendingRequestIds: pending,
      retriggersSeen: options.retriggersSeen ?? 0,
      settings: {
        policyVersion: 1,
        policyVersionId: policyId,
        values: talentIntelligencePolicyDefaults,
      },
    })),
    publishRoleTargetRecommendations: publish,
    readMarketOpennessForFunction: vi.fn(async (ids: readonly string[]) => ({
      asOf: "2026-11-30",
      companies: ids.map((marketCompanyId) => ({
        marketCompanyId,
        state: "unscored" as const,
      })),
      outcome: "loaded" as const,
      rulesByPolicyVersion: new Map(),
    })),
    readMarketOpennessForPeople: vi.fn(),
    readRoleTargetCandidates: vi.fn(async () => ({
      candidates: {
        client: null,
        companies: [
          {
            exclusion: null,
            marketCompanyId: named,
            name: "Named Works",
            trackingStatus: "tracked" as const,
          },
        ],
        feeders: [],
        industry: [],
        industryKeys: [],
        industrySource: "none" as const,
        industryTruncated: false,
        named: [
          { marketCompanyId: named, ordinal: 1, resolution: "domain" as const },
        ],
      },
      outcome: "read" as const,
    })),
    readTalentRoleBriefInputs: vi.fn(async () => ({
      inputs: briefInputs(options.approved ?? true),
      outcome: "found" as const,
    })),
  };
  return { database: database as unknown as Store, doors: database, publish };
}

function workflow(database: Store) {
  return new InngestTestEngine({
    function: createRankRoleTargetCompanies(
      new Inngest({ id: "rank-role-target-companies-test", isDev: true }),
      database,
      { now: () => now },
    ),
  });
}

beforeEach(() => {
  logged.length = 0;
});

describe("rank role target companies", () => {
  it("declares the event trigger, one run per Role, a two minute debounce per Role capped at ten, three retries and no failure handler", () => {
    const fn = createRankRoleTargetCompanies(
      new Inngest({ id: "rank-role-target-companies-test", isDev: true }),
      store().database,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          debounce: unknown;
          id: string;
          name: string;
          onFailure?: unknown;
          retries: number;
          triggers: { cron?: string; event?: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("rank-role-target-companies-v1");
    expect(options.name).toBe("Rank target companies for a role");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([
      { key: "event.data.roleId", limit: 1 },
    ]);
    expect(options.debounce).toEqual({
      key: "event.data.roleId",
      period: "2m",
      timeout: "10m",
    });
    expect(options.onFailure).toBeUndefined();
    expect(options.triggers).toHaveLength(1);
    expect(options.triggers[0]?.event).toBe(
      "provena/role-target-ranking.requested.v1",
    );
    expect(roleTargetRankingRequestedEvent.name).toBe(
      "provena/role-target-ranking.requested.v1",
    );
  });

  it("rebuilds once for three triggers and settles every pending request", async () => {
    const { database, doors, publish } = store();
    const result = await workflow(database).execute({ events: [event(1)] });
    expect(result.error).toBeUndefined();
    expect(publish).toHaveBeenCalledTimes(1);
    const command = publish.mock.calls[0]![0];
    expect(command).toMatchObject({
      correlationId: correlation,
      kind: "ranked",
      policyVersionId: policyId,
      requestIds: [id(801), id(802), id(803)],
      roleId,
    });
    expect(doors.readRoleTargetCandidates).toHaveBeenCalledTimes(1);
    expect(result.result).toMatchObject({
      counts: { candidates: 1, entries: 1 },
      outcome: "stored",
      setNumber: 1,
      settledCount: 3,
    });
  });

  it("hands the retriggers its state read saw to the publish and reports the follow-up the database wrote", async () => {
    const { database, publish } = store({ followUp: true, retriggersSeen: 2 });
    const result = await workflow(database).execute({ events: [event(1)] });
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ retriggersSeen: 2 }),
    );
    expect(result.result).toMatchObject({
      followUpRequested: true,
      outcome: "stored",
    });
    const log = logged.find(
      (entry) => entry.message === "role_target_ranking_step",
    );
    expect(log?.fields).toMatchObject({ follow_up_requested: true });
  });

  it("reads nothing and publishes nothing when no request is pending", async () => {
    const { database, doors, publish } = store({ pending: [] });
    const result = await workflow(database).execute({ events: [event(1)] });
    expect(result.result).toMatchObject({
      outcome: "nothing_pending",
      settledCount: 0,
    });
    expect(publish).not.toHaveBeenCalled();
    expect(doors.readRoleTargetCandidates).not.toHaveBeenCalled();
  });

  it("answers unchanged when the database finds the inputs unchanged", async () => {
    const { database } = store({ publish: "unchanged" });
    const result = await workflow(database).execute({ events: [event(1)] });
    expect(result.result).toMatchObject({
      outcome: "unchanged",
      setNumber: 1,
      settledCount: 3,
    });
  });

  it("settles the requests without a set when the brief is not ready", async () => {
    const { database, publish } = store({ approved: false });
    const result = await workflow(database).execute({ events: [event(1)] });
    expect(result.result).toMatchObject({
      outcome: "brief_not_ready",
      settledCount: 3,
    });
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "brief_not_ready", set: null }),
    );
  });

  it("leaves its requests pending when the publish is refused, so the run is retried", async () => {
    const { database, publish } = store();
    publish.mockResolvedValue({ outcome: "invalid_request" } as never);
    const result = await workflow(database).execute({ events: [event(1)] });
    expect(JSON.stringify(result.error)).toContain(
      "role_target_publish_refused",
    );
  });

  it("keeps companies, figures and people out of its step output and its log", async () => {
    const { database } = store();
    const result = await workflow(database).execute({ events: [event(1)] });
    expect(JSON.stringify({ logged, output: result.result })).not.toContain(
      "Named Works",
    );
    assertNoPersonalData("role target ranking result", result.result);
    assertNoPersonalData("role target ranking logs", logged);
    expect(logged.map((entry) => entry.message)).toEqual([
      "role_target_ranking_step",
    ]);
    expect(Object.keys(logged[0]!.fields).sort()).toEqual([
      "candidates",
      "entries",
      "excluded",
      "follow_up_requested",
      "outcome",
      "role_id",
      "set_number",
      "settled",
      "unavailable_for_all",
    ]);
  });
});
