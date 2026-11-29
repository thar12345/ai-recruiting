// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it } from "vitest";

import type { ContextBrainComposerPort } from "@provena/application";
import {
  contextBrainBuildClaimAttemptsMaximum,
  contextBrainResearchSectionMap,
} from "@provena/domain";
import {
  companyBrainCorpus,
  companyBrainCorpusAnswer,
  compositionAnswer,
  FakeContextBrainBuildStore,
  FakeContextBrainComposer,
  findPersonalDataLeaks,
  syntheticPersonalData,
  syntheticPersonalDataValues,
  type ContextBrainComposerScript,
  type FakeBuildInputs,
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
) => compositionAnswer(companyBrainCorpusAnswer(request.input));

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

function setup(
  script: readonly ContextBrainComposerScript[],
  options: { enabled?: boolean; inputs?: FakeBuildInputs } = {},
) {
  const store = new FakeContextBrainBuildStore(
    ids.company,
    options.inputs ?? corpusInputs(),
  );
  const composer = new FakeContextBrainComposer(script);
  const fn = createBuildContextBrain(
    new Inngest({ id: "build-context-brain-test", isDev: true }),
    store,
    composer,
    options.enabled ?? true,
  );
  return {
    store,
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

  it("answers a Role event with role_scope_unsupported and does nothing else", async () => {
    const test = setup([]);
    const result = await test.run(
      event("provena/context-brain.build.requested.v1", { roleId: ids.role }),
    );
    expect(result.result).toMatchObject({ outcome: "role_scope_unsupported" });
    expect(test.store.calls.map((call) => call.door)).toEqual(["queue"]);
    const removed = await setup([]).run(
      event("provena/context-item.removed.v1", { roleId: ids.role }),
    );
    expect(removed.result).toMatchObject({ outcome: "role_scope_unsupported" });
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
      "keptItemCount",
      "outcome",
      "path",
      "refusedItemCount",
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
        "versionNumber",
        "webItemCount",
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
