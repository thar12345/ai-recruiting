// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it } from "vitest";

import type {
  ContextBrainBuildPort,
  ContextBrainComposerPort,
} from "@provena/application";
import {
  contextBrainBuildClaimAttemptsMaximum,
  contextBrainResearchSectionMap,
} from "@provena/domain";
import {
  companyBrainCorpus,
  companyBrainCorpusAnswer,
  compositionAnswer,
  FakeContextBrainBuildRouter,
  FakeContextBrainBuildStore,
  FakeContextBrainComposer,
  FakeClientContextFollowUpStore,
  findPersonalDataLeaks,
  roleBrainCorpus,
  roleBrainCorpusAnswer,
  roleCorpusBuildInputs,
  syntheticPersonalData,
  syntheticPersonalDataValues,
  type ContextBrainComposerScript,
  type FakeBuildInputs,
  type FakeFollowUpScopeInput,
} from "@provena/testkit";

import { inngestCheckpoints } from "../test/inngest-checkpoints";
import {
  createBuildContextBrain,
  deadLetterContextBrainBuildAfterRetries,
} from "./build-context-brain";

const ids = {
  company: "00000000-0000-4000-8000-000000000401",
  correlation: "00000000-0000-4000-8000-000000000801",
  extraction: "00000000-0000-4000-8000-000000000501",
  outbox: "00000000-0000-4000-8000-000000000804",
  secondOutbox: "00000000-0000-4000-8000-000000000805",
  item: "00000000-0000-4000-8000-000000000601",
  role: "00000000-0000-4000-8000-000000000301",
} as const;

function uuid(prefix: number, index: number): string {
  return `${prefix.toString(16).padStart(8, "0")}-0000-4000-8000-${index.toString().padStart(12, "0")}`;
}

function corpusInputs(): FakeBuildInputs {
  const facts: FakeBuildInputs["facts"][number][] = [];
  const segments: {
    contextItemId: string;
    segmentPosition: number;
    text: string;
  }[] = [];
  companyBrainCorpus.documents.forEach((document, documentIndex) => {
    const itemId = uuid(0x100, documentIndex + 1);
    document.segments.forEach((text, index) =>
      segments.push({
        contextItemId: itemId,
        segmentPosition: index + 1,
        text,
      }),
    );
    for (const fact of document.facts)
      facts.push({
        id: uuid(0x200, facts.length + 1),
        sectionKey: fact.section,
        subject: "organisation",
        statement: fact.statement,
        itemId,
        itemKind: "document",
        sourceGroup: "member_upload",
        datedOn: document.datedOn,
        quotes: [{ segmentPosition: fact.segment, quote: fact.quote }],
      });
  });
  return {
    facts,
    webItems: companyBrainCorpus.research.map((item, index) => ({
      id: uuid(0x300, index + 1),
      sectionKey: contextBrainResearchSectionMap[item.storedSection],
      text: item.text,
      publishedOn: item.source.publishedOn,
      sources: [
        {
          url: item.source.url,
          title: item.source.title,
          publisher: item.source.publisher,
        },
      ],
    })),
    segments,
    previousVersion: null,
    lockVersion: 0,
  };
}

const answerFromCorpus = (
  request: Parameters<ContextBrainComposerPort["compose"]>[0],
) =>
  compositionAnswer(
    request.input.scope === "role"
      ? roleBrainCorpusAnswer(request.input)
      : companyBrainCorpusAnswer(request.input),
  );

function event(
  name = "provena/context-brain.build.requested.v1",
  overrides: Record<string, unknown> = {},
) {
  return {
    name,
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.extraction,
      roleId: null,
      schemaVersion: 1,
      ...overrides,
    },
  };
}

const waitSteps = Array.from(
  { length: contextBrainBuildClaimAttemptsMaximum },
  (_, index) => `wait-context-brain-build-${index + 1}`,
);
/** Each sleep a test reaches is mocked as a step that completes at once; the engine keeps state on the mocks, so each run gets its own. */
const sleepSteps = () =>
  ["debounce-context-brain-build", ...waitSteps].map((id) => ({
    id,
    handler: () => undefined,
  }));

/**
 * The build doors of a fake store with the two follow-up doors of a follow-up fake. The follow-up
 * fake finds the builds the store settled, as the database holds them in one table.
 */
function databaseOf(
  builds: ContextBrainBuildPort,
  followUps: FakeClientContextFollowUpStore,
) {
  return {
    queueContextBrainBuildForTrigger: (
      ...args: Parameters<
        ContextBrainBuildPort["queueContextBrainBuildForTrigger"]
      >
    ) => builds.queueContextBrainBuildForTrigger(...args),
    claimContextBrainBuild: (
      ...args: Parameters<ContextBrainBuildPort["claimContextBrainBuild"]>
    ) => builds.claimContextBrainBuild(...args),
    beginContextBrainComposition: (
      ...args: Parameters<ContextBrainBuildPort["beginContextBrainComposition"]>
    ) => builds.beginContextBrainComposition(...args),
    settleContextBrainBuild: (
      ...args: Parameters<ContextBrainBuildPort["settleContextBrainBuild"]>
    ) => builds.settleContextBrainBuild(...args),
    deadLetterContextBrainBuild: (
      ...args: Parameters<ContextBrainBuildPort["deadLetterContextBrainBuild"]>
    ) => builds.deadLetterContextBrainBuild(...args),
    loadContextFollowUpPlan: (
      ...args: Parameters<
        FakeClientContextFollowUpStore["loadContextFollowUpPlan"]
      >
    ) => followUps.loadContextFollowUpPlan(...args),
    requestContextFollowUp: (
      ...args: Parameters<
        FakeClientContextFollowUpStore["requestContextFollowUp"]
      >
    ) => followUps.requestContextFollowUp(...args),
  };
}

function followUpsOf(store: FakeContextBrainBuildStore, roleId: string | null) {
  return new FakeClientContextFollowUpStore((buildId) => {
    const build = store.builds.get(buildId);
    return build === undefined
      ? null
      : {
          buildId,
          companyId: ids.company,
          roleId,
          status: build.status,
          settledAt: "2026-12-01T12:00:00.000Z",
        };
  });
}

function setup(
  script: readonly ContextBrainComposerScript[],
  options: {
    enabled?: boolean;
    inputs?: FakeBuildInputs;
    /** Builds the Brain of this Role instead of the Company Brain. */
    role?: string;
    /** What the follow-up plan finds in the Brain's scope; every section empty by default. */
    scope?: Omit<FakeFollowUpScopeInput, "companyId" | "roleId">;
  } = {},
) {
  const store = new FakeContextBrainBuildStore(
    ids.company,
    options.inputs ??
      (options.role === undefined
        ? corpusInputs()
        : roleCorpusBuildInputs("platform_engineer")),
    options.role ?? null,
  );
  const composer = new FakeContextBrainComposer(script);
  const followUps = followUpsOf(
    store,
    options.role === undefined ? null : ids.role,
  );
  followUps.setScope({
    ...options.scope,
    companyId: ids.company,
    roleId: options.role === undefined ? null : ids.role,
  });
  const fn = createBuildContextBrain(
    new Inngest({ id: "build-context-brain-test", isDev: true }),
    databaseOf(store, followUps),
    composer,
    options.enabled ?? true,
  );
  return {
    store,
    followUps,
    composer,
    fn,
    /** Every step's output, in order, as Inngest would keep it in run history. */
    outputs: async (given = event()) => {
      const checkpoints = inngestCheckpoints({
        function: fn,
        events: [given],
        steps: sleepSteps(),
        transformCtx: (ctx) => ({ ...ctx, runId: "test-run-1" }),
      });
      const outputs: unknown[] = [];
      for (let count = 0; count < 100; count += 1) {
        const found = await checkpoints.discover();
        if (found.kind !== "planned") return { outputs, final: found };
        const stepped = await checkpoints.execute(found.steps[0]!.id);
        if (stepped.kind !== "step") throw new Error("A step did not run.");
        outputs.push(stepped.data);
      }
      throw new Error("The function did not finish.");
    },
    run: (given = event(), runId = "test-run-1") =>
      // The engine makes a new run id each time it re-enters the function, which a real run does
      // not, so the id the fence checks is pinned.
      new InngestTestEngine({
        function: fn,
        steps: sleepSteps(),
        transformCtx: (ctx) => ({ ...ctx, runId }),
      }).execute({ events: [given] }),
  };
}

describe("the build-context-brain function", () => {
  it("declares its id, retries, concurrency and three triggers", () => {
    const { fn } = setup([]);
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
    expect(options.id).toBe("build-context-brain-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([
      { limit: 4 },
      { key: "event.data.companyId", limit: 1 },
    ]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/context-brain.build.requested.v1",
      "provena/context-item.removed.v1",
      "provena/context-brain.compose.requested.v1",
    ]);
  });

  it("builds from client facts and web research, with the client winning the clash", async () => {
    const test = setup([answerFromCorpus]);
    const result = await test.run();

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "published",
      versionNumber: 1,
      path: "single",
      callCount: 1,
      factCount: 4,
      webItemCount: 5,
      keptItemCount: 6,
      droppedItemCount: 2,
      conflictCount: 1,
      scope: "company",
      seniorityBandProposed: null,
    });
    expect(test.store.calls.map((call) => call.door)).toEqual([
      "queue",
      "claim",
      "begin",
      "settle",
    ]);
    expect(
      test.store.calls.every(
        (call) => call.door === "queue" || call.runId === "test-run-1",
      ),
    ).toBe(true);
    const texts = test.store.published[0]!.items.map((item) => item.text);
    expect(texts).toContain("Northwind closed a Series C in March 2026.");
    expect(texts).not.toContain("Northwind raised a Series B in 2025.");
    expect(test.composer.requests).toHaveLength(1);
  });

  it("builds from research alone when there are no client facts", async () => {
    const test = setup([answerFromCorpus], {
      inputs: { ...corpusInputs(), facts: [], segments: [] },
    });
    const result = await test.run();
    expect(result.result).toMatchObject({
      outcome: "published",
      factCount: 0,
      keptItemCount: 5,
    });
  });

  it("ends with nothing to build and writes nothing when there is nothing to read", async () => {
    const test = setup([], {
      inputs: {
        facts: [],
        webItems: [],
        segments: [],
        previousVersion: null,
        lockVersion: 0,
      },
    });
    const result = await test.run();
    expect(result.result).toMatchObject({ outcome: "nothing_to_build" });
    expect(test.composer.requests).toEqual([]);
    expect(test.store.published).toEqual([]);
  });

  it("drops an item with a reference nobody gave and fails the build when nothing is left", async () => {
    const test = setup([
      compositionAnswer({
        sections: [
          {
            section: "what_they_do",
            coverage: "covered",
            items: [
              {
                text: "A fabricated claim.",
                factRefs: ["f99"],
                webRefs: [],
                previousRef: null,
                contradictsPrevious: false,
              },
            ],
          },
        ],
        conflicts: [],
      }),
    ]);
    const result = await test.run();
    expect(result.result).toMatchObject({
      outcome: "failed",
      errorCode: "no_grounded_items",
      droppedItemCount: 1,
    });
    expect(test.store.published).toEqual([]);
  });

  it("ends superseded when a newer build is queued meanwhile", async () => {
    const test = setup([
      (request) => {
        test.store.queueNewerBuild();
        return answerFromCorpus(request);
      },
    ]);
    const result = await test.run();
    expect(result.result).toMatchObject({ outcome: "superseded" });
    expect(test.store.published).toEqual([]);
    expect(
      [...test.store.builds.values()].map((build) => build.status).sort(),
    ).toEqual(["queued", "superseded"]);
  });

  it("waits while an extraction runs, then claims", async () => {
    const test = setup([answerFromCorpus]);
    test.store.waitingClaims = 2;
    const result = await test.run();
    expect(result.result).toMatchObject({ outcome: "published" });
    expect(test.store.calls.map((call) => call.door)).toEqual([
      "queue",
      "claim",
      "claim",
      "claim",
      "begin",
      "settle",
    ]);
  });

  it("waits while another build holds the Brain, then claims", async () => {
    const test = setup([answerFromCorpus]);
    test.store.busyClaims = 1;
    const result = await test.run();
    expect(result.result).toMatchObject({ outcome: "published" });
    expect(
      test.store.calls.filter((call) => call.door === "claim"),
    ).toHaveLength(2);
  });

  it("gives up after twenty checks without claiming", async () => {
    const test = setup([]);
    test.store.waitingClaims = 1_000;
    const result = await test.run();
    expect(result.error).toBeDefined();
    expect(String((result.error as Error).message)).toContain(
      "context_brain_build_wait_exhausted",
    );
    expect(
      test.store.calls.filter((call) => call.door === "claim"),
    ).toHaveLength(20);
    expect(test.store.calls.some((call) => call.door === "begin")).toBe(false);
  });

  it("returns at once when the trigger joined a queued build or the build already ended", async () => {
    const test = setup([answerFromCorpus]);
    await test.run();
    const joined = setup([]);
    joined.store.queueNewerBuild();
    const result = await joined.run(
      event("provena/context-brain.build.requested.v1", {
        outboxEventId: ids.secondOutbox,
      }),
    );
    expect(result.result).toMatchObject({ outcome: "coalesced" });
    expect(joined.store.calls.map((call) => call.door)).toEqual(["queue"]);
  });

  it("is started by a removal and by a compose request as well", async () => {
    const removal = setup([answerFromCorpus]);
    await expect(
      removal.run(
        event("provena/context-item.removed.v1", { recordId: ids.item }),
      ),
    ).resolves.toMatchObject({ result: { outcome: "published" } });
    expect([...removal.store.builds.values()][0]!.reason).toBe("item_removed");

    const compose = setup([answerFromCorpus]);
    const queuedId = compose.store.queueNewerBuild("member_request");
    const driver = compose.store.builds.get(queuedId)!.driverEventId;
    await expect(
      compose.run(
        event("provena/context-brain.compose.requested.v1", {
          recordId: queuedId,
          outboxEventId: driver,
        }),
      ),
    ).resolves.toMatchObject({
      result: { outcome: "published", buildId: queuedId },
    });
  });

  it("does nothing at all with MCP Connect off", async () => {
    const test = setup([], { enabled: false });
    const result = await test.run();
    expect(result.result).toMatchObject({ outcome: "disabled" });
    expect(test.store.calls).toEqual([]);
    expect(test.composer.requests).toEqual([]);
  });

  it("retries a failure the model can recover from and dead-letters the build when the retries are used", async () => {
    const test = setup([
      { outcome: "failed", errorCode: "provider_timeout", retryable: true },
    ]);
    const result = await test.run();
    expect(result.error).toBeDefined();
    expect(String((result.error as Error).message)).toContain(
      "context_brain_build_retryable",
    );
    const build = [...test.store.builds.values()][0]!;
    expect(build.status).toBe("composing");

    const dead = await deadLetterContextBrainBuildAfterRetries(
      test.store,
      event().data,
      "test-run-1",
    );
    expect(dead).toEqual({ outcome: "dead_lettered", buildId: build.buildId });
    expect(test.store.statusOf(build.buildId)).toBe(
      "failed:automatic_retries_exhausted",
    );
    await expect(
      deadLetterContextBrainBuildAfterRetries(
        test.store,
        event().data,
        "test-run-1",
      ),
    ).resolves.toEqual({ outcome: "replayed", buildId: build.buildId });
    await expect(
      deadLetterContextBrainBuildAfterRetries(
        test.store,
        { companyId: "x" },
        "test-run-1",
      ),
    ).resolves.toEqual({ outcome: "not_eligible" });
  });

  it("returns a failure the model cannot recover from, with the build ended", async () => {
    const test = setup([
      { outcome: "failed", errorCode: "provider_refused", retryable: false },
    ]);
    const result = await test.run();
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "failed",
      errorCode: "provider_refused",
    });
    expect(test.store.published).toEqual([]);
  });

  it("returns only outcome names, ids and counts", async () => {
    const test = setup([answerFromCorpus]);
    const result = await test.run();
    expect(Object.keys(result.result as object).sort()).toEqual([
      "buildId",
      "callCount",
      "conflictCount",
      "droppedItemCount",
      "errorCode",
      "factCount",
      "followUpAskCount",
      "followUpOutcome",
      "keptItemCount",
      "outcome",
      "path",
      "refusedItemCount",
      "scope",
      "seniorityBandProposed",
      "versionNumber",
      "webItemCount",
    ]);
    const serialized = JSON.stringify(result.result);
    for (const text of [
      "Northwind",
      "freight",
      "Series",
      "https://",
      ...companyBrainCorpus.documents.flatMap((document) => document.segments),
    ])
      expect(serialized).not.toContain(text);
    expect(findPersonalDataLeaks(result.result)).toEqual([]);
  });

  it("keeps every step output to outcome names, ids and counts", async () => {
    const test = setup([answerFromCorpus]);
    const { outputs, final } = await test.outputs();
    expect(final.kind).toBe("resolved");
    expect(
      outputs.map((output) => Object.keys(output as object).sort()),
    ).toEqual([
      ["buildId", "outcome"],
      ["buildId", "outcome"],
      [
        "callCount",
        "conflictCount",
        "droppedItemCount",
        "errorCode",
        "factCount",
        "keptItemCount",
        "outcome",
        "path",
        "refusedItemCount",
        "scope",
        "seniorityBandProposed",
        "versionNumber",
        "webItemCount",
      ],
      [
        "askCount",
        "gapAskCodes",
        "gapSectionCount",
        "outcome",
        "requestId",
        "suppressedCount",
      ],
    ]);
    for (const text of ["Northwind", "freight", "Series", "https://"])
      expect(JSON.stringify(outputs)).not.toContain(text);
  });

  it("carries no personal data in any step output, return value or thrown error", async () => {
    const leaky = `Reach the founder at ${syntheticPersonalData.emailAddress}.`;
    const inputs: FakeBuildInputs = {
      facts: [
        {
          id: uuid(0x200, 1),
          sectionKey: "what_they_do",
          subject: "organisation",
          statement: leaky,
          itemId: uuid(0x100, 1),
          itemKind: "note",
          sourceGroup: "member_paste",
          datedOn: null,
          quotes: [{ segmentPosition: 1, quote: leaky }],
        },
      ],
      webItems: [
        {
          id: uuid(0x300, 1),
          sectionKey: "what_they_do",
          text: syntheticPersonalData.messageBody,
          publishedOn: null,
          sources: [
            {
              url: "https://example.com/a",
              title: syntheticPersonalData.messageBody,
              publisher: "example.com",
            },
          ],
        },
      ],
      segments: [
        { contextItemId: uuid(0x100, 1), segmentPosition: 1, text: leaky },
      ],
      previousVersion: null,
      lockVersion: 0,
    };
    const failing = setup(
      [
        new Error(
          `upstream closed for ${syntheticPersonalData.emailAddress}: ${syntheticPersonalData.messageBody}`,
        ),
      ],
      { inputs },
    );
    const failed = await failing.run();
    expect(failed.error).toBeDefined();
    expect(
      findPersonalDataLeaks({ message: (failed.error as Error).message }),
    ).toEqual([]);
    for (const value of syntheticPersonalDataValues)
      expect(JSON.stringify(failed.error)).not.toContain(value);

    const ok = setup([answerFromCorpus], { inputs });
    const { outputs } = await ok.outputs();
    expect(findPersonalDataLeaks(outputs)).toEqual([]);
    for (const value of syntheticPersonalDataValues)
      expect(JSON.stringify(outputs)).not.toContain(value);
  });
});

const roleEvent = (
  name = "provena/context-brain.build.requested.v1",
  overrides: Record<string, unknown> = {},
) => event(name, { roleId: ids.role, ...overrides });

const roleOptions = (inputs?: FakeBuildInputs) =>
  inputs === undefined ? { role: ids.role } : { role: ids.role, inputs };

describe("the build-context-brain function for a Role", () => {
  it("builds the Role Brain from a transcript and a job description and settles the band", async () => {
    const test = setup([answerFromCorpus], roleOptions());
    const result = await test.run(roleEvent());

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "published",
      scope: "role",
      versionNumber: 1,
      path: "single",
      callCount: 1,
      factCount: 7,
      webItemCount: 0,
      keptItemCount: 6,
      droppedItemCount: 2,
      refusedItemCount: 0,
      conflictCount: 0,
      seniorityBandProposed: true,
    });
    expect(test.store.calls.map((call) => call.door)).toEqual([
      "queue",
      "claim",
      "begin",
      "settle",
    ]);
    const published = test.store.published[0]!;
    expect(published.seniorityBand).toEqual({
      levelMin: "senior",
      levelMax: "lead",
      yearsMin: 4,
      yearsMax: 10,
    });
    const placed = published.items.map((item) => [item.sectionKey, item.text]);
    expect(placed).toContainEqual([
      "must_have",
      "Four or more years of experience is enough.",
    ]);
    expect(placed).not.toContainEqual([
      "must_have",
      "Six or more years of experience building platforms are required.",
    ]);
    expect(placed).toContainEqual([
      "nice_to_have",
      "Kubernetes experience is expected.",
    ]);
    expect(JSON.stringify(placed)).not.toContain(
      roleBrainCorpus.companySellingPoint,
    );
    expect(test.composer.requests[0]!.input.scope).toBe("role");
    expect([...test.store.builds.values()][0]!.seniorityBandOutcome).toBe(
      "proposed",
    );
  });

  it("builds from a job description alone, with no band, and refuses the age", async () => {
    const test = setup(
      [answerFromCorpus],
      roleOptions(roleCorpusBuildInputs("graduate_account_executive")),
    );
    const result = await test.run(roleEvent());
    expect(result.result).toMatchObject({
      outcome: "published",
      scope: "role",
      factCount: 2,
      keptItemCount: 2,
      refusedItemCount: 1,
      seniorityBandProposed: false,
    });
    const published = test.store.published[0]!;
    expect(published.seniorityBand).toBeNull();
    expect(JSON.stringify(published.items)).not.toContain(
      roleBrainCorpus.ageItem,
    );
    expect([...test.store.builds.values()][0]!.seniorityBandOutcome).toBe(
      "unsupported",
    );
  });

  it("counts a conflict the rules cannot settle when the job description is newer than the transcript", async () => {
    const test = setup(
      [answerFromCorpus],
      roleOptions(
        roleCorpusBuildInputs("platform_engineer", {
          datedOn: { platform_job_description: "2026-11-20" },
        }),
      ),
    );
    const result = await test.run(roleEvent());
    expect(result.result).toMatchObject({
      outcome: "published",
      conflictCount: 1,
    });
    expect(test.store.published[0]!.items.map((item) => item.text)).toContain(
      "Four or more years of experience is enough.",
    );
  });

  it("drops an item with a reference nobody gave and fails the build when nothing is left", async () => {
    const test = setup(
      [
        compositionAnswer({
          sections: [
            {
              section: "must_have",
              coverage: "covered",
              items: [
                {
                  text: "A fabricated requirement.",
                  factRefs: ["f99"],
                  previousRef: null,
                  contradictsPrevious: false,
                },
              ],
            },
          ],
          conflicts: [],
          seniorityBand: null,
        }),
      ],
      roleOptions(),
    );
    const result = await test.run(roleEvent());
    expect(result.result).toMatchObject({
      outcome: "failed",
      errorCode: "no_grounded_items",
      droppedItemCount: 1,
      scope: "role",
    });
    expect(test.store.published).toEqual([]);
  });

  it("publishes without a band and reports the gap when the band cites a fact that does not exist", async () => {
    const test = setup(
      [
        (request) => {
          const answer = roleBrainCorpusAnswer(
            request.input as Parameters<typeof roleBrainCorpusAnswer>[0],
          );
          return compositionAnswer({
            ...answer,
            seniorityBand: {
              levelMin: "senior",
              levelMax: "lead",
              yearsMin: 4,
              yearsMax: 10,
              factRefs: ["f99"],
            },
          });
        },
      ],
      roleOptions(),
    );
    const result = await test.run(roleEvent());
    expect(result.result).toMatchObject({
      outcome: "published",
      seniorityBandProposed: false,
    });
    expect(test.store.published[0]!.seniorityBand).toBeNull();
    expect(
      test.store.published[0]!.items.some(
        (item) => item.sectionKey === "seniority",
      ),
    ).toBe(false);
  });

  it("ends the build as nothing to build for a Role with no fact", async () => {
    const test = setup(
      [],
      roleOptions({
        ...roleCorpusBuildInputs("platform_engineer"),
        facts: [],
      }),
    );
    const result = await test.run(roleEvent());
    expect(result.result).toMatchObject({
      outcome: "nothing_to_build",
      scope: "role",
    });
    expect(test.composer.requests).toEqual([]);
  });

  it("rebuilds that Role when a Role item is removed", async () => {
    const test = setup([answerFromCorpus], roleOptions());
    const result = await test.run(
      roleEvent("provena/context-item.removed.v1", { recordId: ids.item }),
    );
    expect(result.result).toMatchObject({
      outcome: "published",
      scope: "role",
    });
    expect([...test.store.builds.values()][0]!.reason).toBe("item_removed");
  });

  it("builds a Company Brain and a Role Brain of one Company, each in its own build", async () => {
    const companyStore = new FakeContextBrainBuildStore(
      ids.company,
      corpusInputs(),
    );
    const roleStore = new FakeContextBrainBuildStore(
      ids.company,
      roleCorpusBuildInputs("platform_engineer"),
      ids.role,
      1000,
    );
    const composer = new FakeContextBrainComposer([
      answerFromCorpus,
      answerFromCorpus,
    ]);
    const router = new FakeContextBrainBuildRouter([companyStore, roleStore]);
    const followUps = new FakeClientContextFollowUpStore((buildId) => {
      const owner = companyStore.owns(buildId) ? companyStore : roleStore;
      const build = owner.builds.get(buildId);
      return build === undefined
        ? null
        : {
            buildId,
            companyId: ids.company,
            roleId: owner === roleStore ? ids.role : null,
            status: build.status,
            settledAt: "2026-12-01T12:00:00.000Z",
          };
    });
    const fn = createBuildContextBrain(
      new Inngest({ id: "build-context-brain-test", isDev: true }),
      databaseOf(router, followUps),
      composer,
      true,
    );
    const engine = () =>
      new InngestTestEngine({
        function: fn,
        steps: sleepSteps(),
        transformCtx: (ctx) => ({ ...ctx, runId: "test-run-1" }),
      });
    const first = await engine().execute({ events: [event()] });
    const second = await engine().execute({
      events: [roleEvent(undefined, { outboxEventId: ids.secondOutbox })],
    });
    expect(first.result).toMatchObject({
      outcome: "published",
      scope: "company",
    });
    expect(second.result).toMatchObject({
      outcome: "published",
      scope: "role",
    });
    expect(companyStore.published).toHaveLength(1);
    expect(roleStore.published).toHaveLength(1);
    expect(composer.requests.map((request) => request.input.scope)).toEqual([
      "company",
      "role",
    ]);
  });

  it("ends superseded when a newer build of the Role is queued meanwhile", async () => {
    const test = setup(
      [
        (request) => {
          test.store.queueNewerBuild();
          return answerFromCorpus(request);
        },
      ],
      roleOptions(),
    );
    const result = await test.run(roleEvent());
    expect(result.result).toMatchObject({
      outcome: "superseded",
      scope: "role",
    });
    expect(test.store.published).toEqual([]);
  });

  it("retries a recoverable failure and dead-letters the Role build when the retries are used", async () => {
    const test = setup(
      [{ outcome: "failed", errorCode: "provider_timeout", retryable: true }],
      roleOptions(),
    );
    const result = await test.run(roleEvent());
    expect(String((result.error as Error).message)).toContain(
      "context_brain_build_retryable",
    );
    const build = [...test.store.builds.values()][0]!;
    await expect(
      deadLetterContextBrainBuildAfterRetries(
        test.store,
        roleEvent().data,
        "test-run-1",
      ),
    ).resolves.toEqual({ outcome: "dead_lettered", buildId: build.buildId });
    expect(test.store.statusOf(build.buildId)).toBe(
      "failed:automatic_retries_exhausted",
    );
  });

  it("answers an archived Role without building anything", async () => {
    const queued = setup([], roleOptions());
    queued.store.roleArchived = true;
    const refused = await queued.run(roleEvent());
    expect(refused.result).toMatchObject({
      outcome: "role_archived",
      scope: "role",
    });
    expect(queued.store.calls.map((call) => call.door)).toEqual(["queue"]);

    const claimed = setup([], roleOptions());
    const queuedId = claimed.store.queueNewerBuild("extraction_finished");
    const driver = claimed.store.builds.get(queuedId)!.driverEventId;
    claimed.store.roleArchived = true;
    const result = await claimed.run(
      roleEvent("provena/context-brain.compose.requested.v1", {
        recordId: queuedId,
        outboxEventId: driver,
      }),
    );
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "role_unavailable",
      errorCode: "role_unavailable",
      scope: "role",
    });
    expect(claimed.composer.requests).toEqual([]);
  });

  it("does nothing at all with MCP Connect off", async () => {
    const test = setup([], { ...roleOptions(), enabled: false });
    const result = await test.run(roleEvent());
    expect(result.result).toMatchObject({ outcome: "disabled", scope: "role" });
    expect(test.store.calls).toEqual([]);
  });

  it("returns only outcome names, ids and counts, in every step output too", async () => {
    const test = setup([answerFromCorpus], roleOptions());
    const { outputs, final } = await test.outputs(roleEvent());
    expect(final.kind).toBe("resolved");
    const everything = JSON.stringify([outputs, test.store.calls]);
    for (const text of [
      roleBrainCorpus.companySellingPoint,
      roleBrainCorpus.ageItem,
      ...roleBrainCorpus.roles.flatMap((role) =>
        role.documents.flatMap((document) => document.segments),
      ),
      "£95,000",
      "Platform Engineer",
    ])
      expect(everything).not.toContain(text);
    expect(findPersonalDataLeaks(outputs)).toEqual([]);
    const result = await setup([answerFromCorpus], roleOptions()).run(
      roleEvent(),
    );
    expect(Object.keys(result.result as object).sort()).toEqual([
      "buildId",
      "callCount",
      "conflictCount",
      "droppedItemCount",
      "errorCode",
      "factCount",
      "followUpAskCount",
      "followUpOutcome",
      "keptItemCount",
      "outcome",
      "path",
      "refusedItemCount",
      "scope",
      "seniorityBandProposed",
      "versionNumber",
      "webItemCount",
    ]);
  });

  it("carries no personal data in any step output, return value, event or thrown error", async () => {
    const leaky = `Send applications to ${syntheticPersonalData.emailAddress}.`;
    const itemId = uuid(0x110, 9);
    const inputs: FakeBuildInputs = {
      facts: [
        {
          id: uuid(0x210, 1),
          sectionKey: "location_rule",
          subject: "organisation",
          statement: leaky,
          itemId,
          itemKind: "job_description",
          sourceGroup: "role_intake",
          datedOn: null,
          quotes: [{ segmentPosition: 1, quote: leaky }],
        },
        {
          id: uuid(0x210, 2),
          sectionKey: "must_have",
          subject: "organisation",
          statement: "Four or more years of experience.",
          itemId,
          itemKind: "job_description",
          sourceGroup: "role_intake",
          datedOn: null,
          quotes: [
            {
              segmentPosition: 2,
              quote: "Four or more years of experience.",
            },
          ],
        },
      ],
      webItems: [],
      sellingPoints: [{ text: syntheticPersonalData.messageBody }],
      segments: [
        { contextItemId: itemId, segmentPosition: 1, text: leaky },
        {
          contextItemId: itemId,
          segmentPosition: 2,
          text: "Four or more years of experience.",
        },
      ],
      previousVersion: null,
      lockVersion: 0,
    };
    const failing = setup(
      [
        new Error(
          `upstream closed for ${syntheticPersonalData.emailAddress}: ${syntheticPersonalData.messageBody}`,
        ),
      ],
      roleOptions(inputs),
    );
    const failed = await failing.run(roleEvent());
    expect(failed.error).toBeDefined();
    for (const value of syntheticPersonalDataValues)
      expect(JSON.stringify(failed.error)).not.toContain(value);

    const ok = setup([answerFromCorpus], roleOptions(inputs));
    const { outputs } = await ok.outputs(roleEvent());
    const returned = await setup([answerFromCorpus], roleOptions(inputs)).run(
      roleEvent(),
    );
    expect(
      findPersonalDataLeaks([outputs, returned.result, roleEvent()]),
    ).toEqual([]);
    for (const value of syntheticPersonalDataValues) {
      expect(JSON.stringify(outputs)).not.toContain(value);
      expect(JSON.stringify(returned.result)).not.toContain(value);
    }
  });
});

describe("the follow-up step of build-context-brain", () => {
  const secondTrigger = () =>
    event("provena/context-brain.build.requested.v1", {
      outboxEventId: ids.secondOutbox,
    });

  it("queues exactly one follow-up for a published build with gaps", async () => {
    const test = setup([answerFromCorpus], {
      scope: { notCovered: ["competitors", "founders_and_team"] },
    });
    const result = await test.run();
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "published",
      followUpOutcome: "queued",
      followUpAskCount: 2,
    });
    expect(test.followUps.requests).toHaveLength(1);
    expect(test.followUps.requests[0]).toMatchObject({
      queuedBy: "brain_build",
      buildId: (result.result as { buildId: string }).buildId,
      askCodes: ["company_competitors", "company_team_structure"],
      companyId: ids.company,
      roleId: null,
      memberId: null,
      questionText: null,
    });
  });

  it("queues a Role's follow-up for the Role's gaps", async () => {
    const test = setup([answerFromCorpus], {
      ...roleOptions(),
      scope: {
        notCovered: ["salary_band", "seniority"],
        hasSeniorityBand: false,
      },
    });
    const result = await test.run(roleEvent());
    expect(result.result).toMatchObject({
      outcome: "published",
      scope: "role",
      followUpOutcome: "queued",
      followUpAskCount: 2,
    });
    expect(test.followUps.requests[0]).toMatchObject({
      roleId: ids.role,
      askCodes: ["role_job_description", "role_compensation_level"],
    });
  });

  it("does not queue another follow-up after a second build of the same scope", async () => {
    const test = setup([answerFromCorpus, answerFromCorpus]);
    const first = await test.run();
    expect(first.result).toMatchObject({ followUpOutcome: "queued" });
    const second = await test.run(secondTrigger());
    expect(second.result).toMatchObject({
      followUpOutcome: "already_open",
      followUpAskCount: 0,
    });
    expect(test.followUps.requests).toHaveLength(1);
  });

  it("plans after a build that ended unchanged", async () => {
    const test = setup([answerFromCorpus, answerFromCorpus]);
    await test.run();
    test.followUps.closeRequest(test.followUps.requests[0]!.requestId);
    test.store.unchangedWithLiveVersion = true;
    const result = await test.run(secondTrigger());
    expect(result.result).toMatchObject({
      outcome: "unchanged",
      followUpOutcome: "queued",
    });
    expect(test.followUps.requests).toHaveLength(2);
  });

  it("queues nothing for a Company without an active connection and reports the gaps", async () => {
    const test = setup([answerFromCorpus], {
      scope: { hasActiveConnection: false },
    });
    const { outputs, final } = await test.outputs();
    expect(final.kind).toBe("resolved");
    expect(test.followUps.requests).toEqual([]);
    expect(outputs.at(-1)).toMatchObject({
      outcome: "no_active_connection",
      requestId: null,
      askCount: 0,
      gapSectionCount: 8,
    });
    const result = await setup([answerFromCorpus], {
      scope: { hasActiveConnection: false },
    }).run();
    expect(result.result).toMatchObject({
      outcome: "published",
      followUpOutcome: "no_active_connection",
      followUpAskCount: 0,
    });
  });

  it("asks nothing when every section is covered", async () => {
    const test = setup([answerFromCorpus], { scope: { notCovered: [] } });
    const result = await test.run();
    expect(result.result).toMatchObject({
      outcome: "published",
      followUpOutcome: "nothing_to_ask",
    });
    expect(test.followUps.requests).toEqual([]);
  });

  it("queues nothing for a build a newer settled build supersedes", async () => {
    const test = setup([answerFromCorpus]);
    test.followUps.addBuild({
      companyId: ids.company,
      roleId: null,
      status: "published",
      settledAt: "2099-01-01T00:00:00.000Z",
    });
    const result = await test.run();
    expect(result.result).toMatchObject({
      outcome: "published",
      followUpOutcome: "superseded",
      followUpAskCount: 0,
    });
    expect(test.followUps.requests).toEqual([]);
  });

  it("does not plan for a build that did not publish", async () => {
    const nothing = setup([], {
      inputs: {
        facts: [],
        webItems: [],
        segments: [],
        previousVersion: null,
        lockVersion: 0,
      },
    });
    const result = await nothing.run();
    expect(result.result).toMatchObject({
      outcome: "nothing_to_build",
      followUpOutcome: null,
      followUpAskCount: 0,
    });
    const failed = setup([
      compositionAnswer({
        sections: [
          {
            section: "what_they_do",
            coverage: "covered",
            items: [
              {
                text: "A fabricated claim.",
                factRefs: ["f99"],
                webRefs: [],
                previousRef: null,
                contradictsPrevious: false,
              },
            ],
          },
        ],
        conflicts: [],
      }),
    ]);
    await failed.run();
    for (const test of [nothing, failed]) {
      expect(
        test.followUps.calls.filter(
          (call) => call.door === "loadContextFollowUpPlan",
        ),
      ).toEqual([]);
      expect(test.followUps.requests).toEqual([]);
    }
  });

  it("retries the plan step on a database failure and leaves the build settled", async () => {
    const test = setup([answerFromCorpus]);
    test.followUps.failure = "plan";
    const result = await test.run();
    expect(result.error).toBeDefined();
    expect(
      [...test.store.builds.values()].map((build) => build.status),
    ).toEqual(["published"]);
    expect(test.followUps.requests).toEqual([]);
  });

  it("carries no question text or other text in any step output or return value", async () => {
    const test = setup([answerFromCorpus]);
    const question = "Why did the last two senior hires leave within a year?";
    await test.followUps.askClientAssistant(
      {
        actorMemberId: "00000000-0000-4000-8000-000000000901",
        actorAuthUserId: "00000000-0000-4000-8000-000000000902",
      },
      {
        companyId: ids.company,
        roleId: null,
        questionText: question,
        correlationId: ids.correlation,
      },
    );
    const { outputs } = await test.outputs();
    const returned = await setup([answerFromCorpus]).run();
    for (const serialized of [
      JSON.stringify(outputs),
      JSON.stringify(returned.result),
    ]) {
      expect(serialized).not.toContain("senior hires");
      expect(serialized).not.toContain(question);
    }
    expect(findPersonalDataLeaks([outputs, returned.result])).toEqual([]);
    expect(outputs.at(-1)).toMatchObject({ outcome: "queued" });
  });
});
