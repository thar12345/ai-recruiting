import {
  claimContextBrainBuild,
  composeContextBrain,
  deadLetterContextBrainBuild,
  queueContextBrainBuildForTrigger,
  type ContextBrainBuildFact,
  type ContextBrainBuildWebItem,
  type RoleContextBrainBuildFact,
} from "@provena/application";
import {
  contextBrainCompanySections,
  contextBrainCompositionDay,
  contextBrainResearchSectionMap,
  contextBrainRoleSections,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  companyBrainCorpus,
  companyBrainCorpusAnswer,
  compositionAnswer,
  FakeContextBrainBuildRouter,
  FakeContextBrainBuildStore,
  FakeContextBrainComposer,
  findPersonalDataLeaks,
  roleBrainCorpus,
  roleBrainCorpusAnswer,
  roleCorpusBuildInputs,
  syntheticPersonalData,
  syntheticPersonalDataValues,
} from "../src/index.js";

const companyId = "22222222-2222-4222-8222-222222222222";
const eventId = "44444444-4444-4444-8444-444444444444";
const secondEventId = "44444444-4444-4444-8444-444444444445";
const recordId = "55555555-5555-4555-8555-555555555555";
const correlationId = "66666666-6666-4666-8666-666666666666";
const run = "run-1";

function uuid(prefix: number, index: number): string {
  return `${prefix.toString(16).padStart(8, "0")}-0000-4000-8000-${index.toString().padStart(12, "0")}`;
}

/** The corpus as the begin door would hand it to the build, with the research under the Context Brain's names. */
function corpusInputs() {
  const facts: ContextBrainBuildFact[] = [];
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
  const webItems: ContextBrainBuildWebItem[] = companyBrainCorpus.research.map(
    (item, index) => ({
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
    }),
  );
  return { facts, webItems, segments, previousVersion: null, lockVersion: 0 };
}

function store(inputs = corpusInputs()) {
  return new FakeContextBrainBuildStore(companyId, inputs);
}

async function claimed(fake: FakeContextBrainBuildStore) {
  const queued = await queueContextBrainBuildForTrigger(fake, {
    companyId,
    roleId: null,
    trigger: "extraction_finished",
    recordId,
    outboxEventId: eventId,
    correlationId,
  });
  if (queued.outcome !== "queued") throw new Error("expected a queued build");
  const claim = await claimContextBrainBuild(fake, {
    buildId: queued.buildId,
    workflowRunId: run,
  });
  if (claim.outcome !== "claimed") throw new Error("expected a claim");
  return queued.buildId;
}

function compose(
  fake: FakeContextBrainBuildStore,
  composer: FakeContextBrainComposer,
  buildId: string,
) {
  return composeContextBrain(fake, composer, {
    buildId,
    workflowRunId: run,
    correlationId,
  });
}

describe("the corpus", () => {
  it("has a contradicting document and an older claim the research outranks by date", () => {
    expect(
      companyBrainCorpus.documents.map((document) => document.key),
    ).toEqual(["product", "customers", "funding", "headcount"]);
    expect(
      companyBrainCorpus.documents.every((document) =>
        document.facts.every(
          (fact) =>
            document.segments[fact.segment - 1]?.includes(fact.quote) === true,
        ),
      ),
    ).toBe(true);
    expect(
      companyBrainCorpus.research.every(
        (item) => contextBrainCompositionDay(item.source.publishedOn) !== null,
      ),
    ).toBe(true);
    expect(
      companyBrainCorpus.documents.every((document) =>
        document.facts.every((fact) =>
          (contextBrainCompanySections as readonly string[]).includes(
            fact.section,
          ),
        ),
      ),
    ).toBe(true);
  });
});

describe("the fake build store", () => {
  it("composes the corpus: the client wins the settled clash and the unsettled one is counted", async () => {
    const fake = store();
    const buildId = await claimed(fake);
    const composer = new FakeContextBrainComposer([
      (request) => compositionAnswer(companyBrainCorpusAnswer(request.input)),
    ]);
    const result = await compose(fake, composer, buildId);

    expect(result).toMatchObject({
      outcome: "published",
      versionNumber: 1,
      path: "single",
      factCount: 4,
      webItemCount: 5,
      keptItemCount: 6,
      droppedItemCount: 2,
      conflictCount: 1,
    });
    const items = fake.published[0]!.items;
    const texts = items.map((item) => item.text);
    expect(items).toHaveLength(6);
    expect(texts).toContain("Northwind closed a Series C in March 2026.");
    expect(texts).not.toContain("Northwind raised a Series B in 2025.");
    expect(texts).toContain("Northwind employs about forty people.");
    expect(texts).not.toContain("Northwind employs about two hundred people.");
    expect(texts).toContain("Northwind competes with Contoso Freight.");
    const funding = items.find(
      (item) => item.sectionKey === "stage_and_funding",
    )!;
    expect(funding.evidence.map((row) => row.kind)).toEqual([
      "context_segment",
    ]);
    const competitor = items.find((item) => item.sectionKey === "competitors")!;
    expect(competitor.evidence.map((row) => row.kind)).toEqual(["web_source"]);
    const product = items.find((item) => item.sectionKey === "what_they_do")!;
    expect(product.evidence.map((row) => row.kind)).toEqual([
      "context_segment",
      "web_source",
    ]);
    expect(fake.statusOf(buildId)).toBe("published:-");
  });

  it("composes from research alone and ends with nothing to build when there is nothing", async () => {
    const webOnly = store({ ...corpusInputs(), facts: [], segments: [] });
    const buildId = await claimed(webOnly);
    const result = await compose(
      webOnly,
      new FakeContextBrainComposer([
        (request) => compositionAnswer(companyBrainCorpusAnswer(request.input)),
      ]),
      buildId,
    );
    expect(result).toMatchObject({
      outcome: "published",
      factCount: 0,
      keptItemCount: 5,
    });
    expect(
      webOnly.published[0]!.items.every((item) =>
        item.evidence.every((row) => row.kind === "web_source"),
      ),
    ).toBe(true);

    const empty = store({
      facts: [],
      webItems: [],
      segments: [],
      previousVersion: null,
      lockVersion: 0,
    });
    const emptyBuild = await claimed(empty);
    const composer = new FakeContextBrainComposer([]);
    await expect(compose(empty, composer, emptyBuild)).resolves.toMatchObject({
      outcome: "nothing_to_build",
    });
    expect(composer.requests).toEqual([]);
    expect(empty.published).toEqual([]);
  });

  it("drops an item that cites a reference nobody gave and ends failed when nothing is left", async () => {
    const fake = store();
    const buildId = await claimed(fake);
    const result = await compose(
      fake,
      new FakeContextBrainComposer([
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
      ]),
      buildId,
    );
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "no_grounded_items",
      droppedItemCount: 1,
    });
    expect(fake.published).toEqual([]);
  });

  it("supersedes a build when a newer one is queued, and guards against starvation", async () => {
    const fake = store();
    let buildId = await claimed(fake);
    const composerFor = () =>
      new FakeContextBrainComposer([
        (request) => compositionAnswer(companyBrainCorpusAnswer(request.input)),
      ]);
    for (let round = 0; round < 3; round += 1) {
      fake.queueNewerBuild();
      await expect(
        compose(fake, composerFor(), buildId),
      ).resolves.toMatchObject({ outcome: "superseded" });
      const queued = [...fake.builds.values()].find(
        (build) => build.status === "queued",
      )!;
      const claim = await claimContextBrainBuild(fake, {
        buildId: queued.buildId,
        workflowRunId: run,
      });
      expect(claim.outcome).toBe("claimed");
      buildId = queued.buildId;
    }
    fake.queueNewerBuild();
    await expect(compose(fake, composerFor(), buildId)).resolves.toMatchObject({
      outcome: "published",
    });
  });

  it("calls the model once per section when the input is split, and ends failed on a failure that cannot be retried", async () => {
    const fake = store();
    fake.bySections = ["what_they_do", "stage_and_funding"];
    const buildId = await claimed(fake);
    const composer = new FakeContextBrainComposer([
      (request) => compositionAnswer(companyBrainCorpusAnswer(request.input)),
      { outcome: "failed", errorCode: "provider_refused", retryable: false },
    ]);
    const result = await compose(fake, composer, buildId);
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "provider_refused",
      path: "by_section",
      callCount: 2,
    });
    expect(composer.requests.map((request) => request.input.sections)).toEqual([
      ["what_they_do"],
      ["stage_and_funding"],
    ]);
    expect(fake.settled[0]!.runs.map((entry) => entry.outcome)).toEqual([
      "succeeded",
      "failed",
    ]);
  });

  it("asks for another attempt after a failure that can be retried, and ends after four begins", async () => {
    const fake = store();
    const buildId = await claimed(fake);
    const timeout = {
      outcome: "failed",
      errorCode: "provider_timeout",
      retryable: true,
    } as const;
    const composer = new FakeContextBrainComposer([
      timeout,
      timeout,
      timeout,
      timeout,
    ]);
    for (let attempt = 0; attempt < 4; attempt += 1)
      await expect(compose(fake, composer, buildId)).resolves.toMatchObject({
        outcome: "retryable_failure",
        errorCode: "provider_timeout",
      });
    await expect(compose(fake, composer, buildId)).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "compose_attempts_exhausted",
    });
  });

  it("fences a run that does not hold the build and refuses a build at its ceiling", async () => {
    const fake = store();
    const buildId = await claimed(fake);
    const other = await composeContextBrain(
      fake,
      new FakeContextBrainComposer([]),
      { buildId, workflowRunId: "run-2", correlationId },
    );
    expect(other.outcome).toBe("stale");
    const busy = await claimContextBrainBuild(fake, {
      buildId,
      workflowRunId: "run-2",
    });
    expect(busy.outcome).toBe("busy");

    const capped = store();
    capped.dailyCalls = capped.ceiling;
    const cappedBuild = await claimed(capped);
    await expect(
      compose(capped, new FakeContextBrainComposer([]), cappedBuild),
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "spend_ceiling_reached",
    });
  });

  it("dead-letters the build a run holds and answers a replay", async () => {
    const fake = store();
    const buildId = await claimed(fake);
    await expect(
      deadLetterContextBrainBuild(fake, {
        outboxEventId: eventId,
        workflowRunId: run,
      }),
    ).resolves.toEqual({ outcome: "dead_lettered", buildId });
    await expect(
      deadLetterContextBrainBuild(fake, {
        outboxEventId: eventId,
        workflowRunId: "run-3",
      }),
    ).resolves.toEqual({ outcome: "replayed", buildId });
    await expect(
      deadLetterContextBrainBuild(fake, {
        outboxEventId: secondEventId,
        workflowRunId: "run-4",
      }),
    ).resolves.toEqual({ outcome: "not_eligible" });
  });
});

describe("what leaves the build commands", () => {
  const personalFact = (
    index: number,
    text: string,
  ): ContextBrainBuildFact => ({
    id: uuid(0x200, index),
    sectionKey: "what_they_do",
    subject: "organisation",
    statement: text,
    itemId: uuid(0x100, 1),
    itemKind: "note",
    sourceGroup: "member_paste",
    datedOn: null,
    quotes: [{ segmentPosition: index, quote: text }],
  });

  it("carries no personal data out of facts, quotes, web text and titles that are full of it", async () => {
    const leaky = `Reach the founder at ${syntheticPersonalData.emailAddress} or ${syntheticPersonalData.phoneNumber}.`;
    const inputs = {
      facts: [
        personalFact(1, "Northwind sells freight software to carriers."),
        personalFact(2, leaky),
        personalFact(3, `Profile: ${syntheticPersonalData.linkedInUrl}`),
      ],
      webItems: [
        {
          id: uuid(0x300, 1),
          sectionKey: "what_they_do" as const,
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
        {
          contextItemId: uuid(0x100, 1),
          segmentPosition: 1,
          text: "Northwind sells freight software to carriers.",
        },
        { contextItemId: uuid(0x100, 1), segmentPosition: 2, text: leaky },
        {
          contextItemId: uuid(0x100, 1),
          segmentPosition: 3,
          text: `Profile: ${syntheticPersonalData.linkedInUrl}`,
        },
      ],
      previousVersion: null,
      lockVersion: 0,
    };
    const fake = store(inputs);
    const buildId = await claimed(fake);
    const composer = new FakeContextBrainComposer([
      compositionAnswer({
        sections: [
          {
            section: "what_they_do",
            coverage: "covered",
            items: [
              {
                text: "Northwind sells freight software to carriers.",
                factRefs: ["f1"],
                webRefs: [],
                previousRef: null,
                contradictsPrevious: false,
              },
              {
                text: `The founder can be reached at ${syntheticPersonalData.emailAddress}.`,
                factRefs: ["f2"],
                webRefs: [],
                previousRef: null,
                contradictsPrevious: false,
              },
              {
                text: `The profile is ${syntheticPersonalData.linkedInUrl}.`,
                factRefs: ["f3"],
                webRefs: [],
                previousRef: null,
                contradictsPrevious: false,
              },
              {
                text: "A web page describes the company.",
                factRefs: [],
                webRefs: ["w1"],
                previousRef: null,
                contradictsPrevious: false,
              },
            ],
          },
        ],
        conflicts: [],
      }),
    ]);
    const result = await compose(fake, composer, buildId);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 2,
      refusedItemCount: 2,
    });
    expect(findPersonalDataLeaks(result)).toEqual([]);
    const settled = fake.settled[0]!;
    expect(
      findPersonalDataLeaks(
        settled.result.outcome === "composed" ? settled.result.counts : null,
      ),
    ).toEqual([]);
    expect(findPersonalDataLeaks(settled.runs)).toEqual([]);
    const published = JSON.stringify(fake.published[0]!.items);
    expect(published).not.toContain(syntheticPersonalData.emailAddress);
    expect(published).not.toContain(syntheticPersonalData.linkedInUrl);
    for (const value of syntheticPersonalDataValues)
      expect(JSON.stringify(result)).not.toContain(value);
  });

  it("keeps the text of a failing model out of the result and of what is thrown", async () => {
    const fake = store();
    const buildId = await claimed(fake);
    const composer = new FakeContextBrainComposer([
      new Error(
        `upstream closed for ${syntheticPersonalData.emailAddress}: ${syntheticPersonalData.messageBody}`,
      ),
    ]);
    const result = await compose(fake, composer, buildId);
    expect(result).toMatchObject({
      outcome: "retryable_failure",
      errorCode: "provider_unknown_failure",
    });
    expect(findPersonalDataLeaks(result)).toEqual([]);
    expect(findPersonalDataLeaks(fake.settled[0]!.runs)).toEqual([]);
    for (const value of syntheticPersonalDataValues) {
      expect(JSON.stringify(result)).not.toContain(value);
      expect(JSON.stringify(fake.settled)).not.toContain(value);
    }
  });
});

const roleId = "77777777-7777-4777-8777-777777777777";
const otherRoleId = "77777777-7777-4777-8777-777777777778";

function roleStore(inputs = roleCorpusBuildInputs("platform_engineer")) {
  return new FakeContextBrainBuildStore(companyId, inputs, roleId);
}

async function claimedRole(fake: FakeContextBrainBuildStore) {
  const queued = await queueContextBrainBuildForTrigger(fake, {
    companyId,
    roleId,
    trigger: "extraction_finished",
    recordId,
    outboxEventId: eventId,
    correlationId,
  });
  if (queued.outcome !== "queued") throw new Error("expected a queued build");
  const claim = await claimContextBrainBuild(fake, {
    buildId: queued.buildId,
    workflowRunId: run,
  });
  if (claim.outcome !== "claimed") throw new Error("expected a claim");
  return queued.buildId;
}

describe("the Role corpus", () => {
  it("has two Roles whose quotes are in their documents and whose sections are Role sections", () => {
    expect(roleBrainCorpus.roles.map((role) => role.key)).toEqual([
      "platform_engineer",
      "graduate_account_executive",
    ]);
    for (const role of roleBrainCorpus.roles)
      for (const document of role.documents) {
        expect(contextBrainCompositionDay(document.datedOn)).not.toBeNull();
        for (const fact of document.facts) {
          expect(document.segments[fact.segment - 1]).toContain(fact.quote);
          expect(contextBrainRoleSections as readonly string[]).toContain(
            fact.section,
          );
        }
      }
  });

  it("gives the Platform Engineer a transcript and a job description and the graduate Role a job description only", () => {
    const kinds = (key: (typeof roleBrainCorpus.roles)[number]["key"]) =>
      roleBrainCorpus.roles
        .find((role) => role.key === key)!
        .documents.map((document) => document.kind)
        .sort();
    expect(kinds("platform_engineer")).toEqual([
      "job_description",
      "meeting_transcript",
    ]);
    expect(kinds("graduate_account_executive")).toEqual(["job_description"]);
  });
});

describe("the fake Role build store", () => {
  it("composes the Platform Engineer: the transcript wins the years, Kubernetes is demoted, the band is proposed", async () => {
    const fake = roleStore();
    const buildId = await claimedRole(fake);
    const composer = new FakeContextBrainComposer([
      (request) =>
        compositionAnswer(roleBrainCorpusAnswer(request.input as never)),
    ]);
    const result = await compose(fake, composer, buildId);
    expect(result).toMatchObject({
      outcome: "published",
      scope: "role",
      factCount: 7,
      seniorityBandProposed: true,
      conflictCount: 0,
    });
    const items = fake.published[0]!.items.map((item) => [
      item.sectionKey,
      item.text,
    ]);
    expect(items).toContainEqual([
      "must_have",
      "Four or more years of experience is enough.",
    ]);
    expect(items).not.toContainEqual([
      "must_have",
      "Six or more years of experience building platforms are required.",
    ]);
    expect(items).toContainEqual([
      "nice_to_have",
      "Kubernetes experience is expected.",
    ]);
    expect(items).toContainEqual([
      "salary_band",
      "The salary is £95,000–£115,000 a year.",
    ]);
    expect(JSON.stringify(items)).not.toContain(
      roleBrainCorpus.companySellingPoint,
    );
    expect(fake.published[0]!.seniorityBand).toEqual({
      levelMin: "senior",
      levelMax: "lead",
      yearsMin: 4,
      yearsMax: 10,
    });
    expect(fake.bandOutcomeOf(buildId)).toBe("proposed");
  });

  it("composes the graduate Role without a band and refuses the item that names an age", async () => {
    const fake = roleStore(roleCorpusBuildInputs("graduate_account_executive"));
    const buildId = await claimedRole(fake);
    const composer = new FakeContextBrainComposer([
      (request) =>
        compositionAnswer(roleBrainCorpusAnswer(request.input as never)),
    ]);
    const result = await compose(fake, composer, buildId);
    expect(result).toMatchObject({
      outcome: "published",
      scope: "role",
      refusedItemCount: 1,
      seniorityBandProposed: false,
    });
    expect(JSON.stringify(fake.published[0]!.items)).not.toContain(
      roleBrainCorpus.ageItem,
    );
    expect(fake.published[0]!.seniorityBand).toBeNull();
    expect(fake.bandOutcomeOf(buildId)).toBe("unsupported");
  });

  it("builds nothing for a Role with no fact, even with selling points, and ends an archived Role's build", async () => {
    const empty = roleStore({
      ...roleCorpusBuildInputs("platform_engineer"),
      facts: [],
    });
    const buildId = await claimedRole(empty);
    await expect(
      compose(empty, new FakeContextBrainComposer([]), buildId),
    ).resolves.toMatchObject({ outcome: "nothing_to_build" });

    const archived = roleStore();
    archived.roleArchived = true;
    await expect(
      queueContextBrainBuildForTrigger(archived, {
        companyId,
        roleId,
        trigger: "extraction_finished",
        recordId,
        outboxEventId: eventId,
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "role_archived" });
  });

  it("accepts only the triggers of its own Role", async () => {
    const fake = roleStore();
    await expect(
      queueContextBrainBuildForTrigger(fake, {
        companyId,
        roleId: otherRoleId,
        trigger: "extraction_finished",
        recordId,
        outboxEventId: eventId,
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "not_found" });
    await expect(
      queueContextBrainBuildForTrigger(fake, {
        companyId,
        roleId: null,
        trigger: "item_removed",
        recordId,
        outboxEventId: eventId,
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "not_found" });
  });

  it("routes a Company build and a Role build of one Company to their own Brains", async () => {
    const companyStore = new FakeContextBrainBuildStore(
      companyId,
      corpusInputs(),
    );
    const roleOnly = new FakeContextBrainBuildStore(
      companyId,
      roleCorpusBuildInputs("platform_engineer"),
      roleId,
      1000,
    );
    const router = new FakeContextBrainBuildRouter([companyStore, roleOnly]);
    const first = await queueContextBrainBuildForTrigger(router, {
      companyId,
      roleId: null,
      trigger: "extraction_finished",
      recordId,
      outboxEventId: eventId,
      correlationId,
    });
    const second = await queueContextBrainBuildForTrigger(router, {
      companyId,
      roleId,
      trigger: "extraction_finished",
      recordId,
      outboxEventId: secondEventId,
      correlationId,
    });
    if (first.outcome !== "queued" || second.outcome !== "queued")
      throw new Error("expected two queued builds");
    expect(first.buildId).not.toBe(second.buildId);
    for (const [buildId, composer] of [
      [
        first.buildId,
        new FakeContextBrainComposer([
          (request) =>
            compositionAnswer(companyBrainCorpusAnswer(request.input)),
        ]),
      ],
      [
        second.buildId,
        new FakeContextBrainComposer([
          (request) =>
            compositionAnswer(roleBrainCorpusAnswer(request.input as never)),
        ]),
      ],
    ] as const) {
      await claimContextBrainBuild(router, {
        buildId,
        workflowRunId: run,
      });
      await expect(
        composeContextBrain(router, composer, {
          buildId,
          workflowRunId: run,
          correlationId,
        }),
      ).resolves.toMatchObject({ outcome: "published" });
    }
    expect(companyStore.published).toHaveLength(1);
    expect(roleOnly.published).toHaveLength(1);
  });
});

describe("what leaves the Role build commands", () => {
  it("carries no personal data out of Role facts, quotes and selling points that are full of it", async () => {
    const leaky = `Send applications to ${syntheticPersonalData.emailAddress} or call ${syntheticPersonalData.phoneNumber}.`;
    const itemId = uuid(0x110, 9);
    const fact = (
      index: number,
      sectionKey: RoleContextBrainBuildFact["sectionKey"],
      text: string,
    ): RoleContextBrainBuildFact => ({
      id: uuid(0x210, index),
      sectionKey,
      subject: "organisation",
      statement: text,
      itemId,
      itemKind: "job_description",
      sourceGroup: "role_intake",
      datedOn: null,
      quotes: [{ segmentPosition: index, quote: text }],
    });
    const fake = roleStore({
      facts: [
        fact(1, "must_have", "Four or more years of experience."),
        fact(2, "location_rule", leaky),
        fact(
          3,
          "target_background",
          `Profile: ${syntheticPersonalData.linkedInUrl}`,
        ),
      ],
      webItems: [],
      sellingPoints: [{ text: syntheticPersonalData.messageBody }],
      segments: [
        {
          contextItemId: itemId,
          segmentPosition: 1,
          text: "Four or more years of experience.",
        },
        { contextItemId: itemId, segmentPosition: 2, text: leaky },
        {
          contextItemId: itemId,
          segmentPosition: 3,
          text: `Profile: ${syntheticPersonalData.linkedInUrl}`,
        },
      ],
      previousVersion: null,
      lockVersion: 0,
    });
    const buildId = await claimedRole(fake);
    const item = (text: string, ref: string) => ({
      text,
      factRefs: [ref],
      previousRef: null,
      contradictsPrevious: false,
    });
    const composer = new FakeContextBrainComposer([
      compositionAnswer({
        sections: [
          {
            section: "must_have",
            coverage: "covered",
            items: [item("Four or more years of experience.", "f1")],
          },
          {
            section: "location_rule",
            coverage: "covered",
            items: [
              item(`Apply at ${syntheticPersonalData.emailAddress}.`, "f2"),
            ],
          },
          {
            section: "target_background",
            coverage: "covered",
            items: [
              item(
                `The profile is ${syntheticPersonalData.linkedInUrl}.`,
                "f3",
              ),
            ],
          },
          {
            section: "selling_point",
            coverage: "covered",
            items: [item(syntheticPersonalData.messageBody, "f1")],
          },
        ],
        conflicts: [],
        seniorityBand: null,
      }),
    ]);
    const result = await compose(fake, composer, buildId);
    expect(result).toMatchObject({
      outcome: "published",
      scope: "role",
      keptItemCount: 1,
      refusedItemCount: 2,
      droppedItemCount: 1,
    });
    expect(findPersonalDataLeaks(result)).toEqual([]);
    const settled = fake.settled[0]!;
    expect(
      findPersonalDataLeaks(
        settled.result.outcome === "composed" ? settled.result.counts : null,
      ),
    ).toEqual([]);
    expect(findPersonalDataLeaks(settled.runs)).toEqual([]);
    const published = JSON.stringify(fake.published[0]!.items);
    expect(published).not.toContain(syntheticPersonalData.emailAddress);
    expect(published).not.toContain(syntheticPersonalData.linkedInUrl);
    expect(published).not.toContain(syntheticPersonalData.messageBody);
    for (const value of syntheticPersonalDataValues)
      expect(JSON.stringify(result)).not.toContain(value);
  });
});
