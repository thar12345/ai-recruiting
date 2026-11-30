import { describe, expect, it, vi } from "vitest";

import type {
  AutonomousSourcingBrief,
  AutonomousSourcingRolePersonaSpec,
} from "@provena/domain";

import {
  buildAutonomousSourcingRolePersonaWriterInput,
  deadLetterAutonomousSourcingPersonaWriting,
  emptyAutonomousSourcingPersonaSearchHints,
  noAutonomousSourcingPersonaSearchHints,
  requestAutonomousSourcingPersonaWriting,
  resolveAutonomousSourcingRolePersonaWriterAnswer,
  runAutonomousSourcingPersonaWritingAttemptStep,
  type AutonomousSourcingPersonaRunFeedback,
  type AutonomousSourcingPersonaRunInputs,
  type AutonomousSourcingPersonaSearchHints,
  type AutonomousSourcingPersonaSearchHintsPort,
  type AutonomousSourcingPersonaWritingAttemptStepDependencies,
  type AutonomousSourcingRolePersonaWriterAgentOutcome,
  type BeginAutonomousSourcingPersonaWritingAttemptResult,
  type RequestAutonomousSourcingPersonaWritingCommand,
} from "../src/index.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const companyId = (n: number): string => id(100 + n);
const personaId = (n: number): string => id(300 + n);

const brief: AutonomousSourcingBrief = {
  antiPatterns: [{ id: "a1", sourceKey: "ap1", text: "Agency recruiters" }],
  company: {
    growth: [{ text: "Growing steadily" }],
    sellsTo: [{ text: "Banks" }],
    stage: {
      fundingTotalUsd: 1_000_000,
      growthBasisPoints: 500,
      headcount: 80,
      latestRound: "Series B",
    },
    stageAndFunding: [{ text: "Series B" }],
    whatTheyDo: [{ text: "Payments infrastructure" }],
  },
  locationRule: [{ sourceKey: "loc1", text: "London or remote in the UK" }],
  mustHaves: [{ id: "m1", sourceKey: "mh1", text: "Has run a payments team" }],
  namedCompanies: [{ sourceKey: "nc1", text: "Acme Pay" }],
  niceToHaves: [{ id: "n1", sourceKey: "nh1", text: "Open source work" }],
  role: { companyId: id(9), id: id(10), title: "Engineering Manager" },
  schemaVersion: 1,
  seniority: {
    band: { levelMax: "lead", levelMin: "mid", yearsMax: 15, yearsMin: 3 },
    texts: [{ sourceKey: "sn1", text: "Senior individual contributor" }],
  },
  targetBackgrounds: [{ sourceKey: "tb1", text: "Payments or banking" }],
};

function specOf(
  overrides: Partial<AutonomousSourcingRolePersonaSpec> = {},
): AutonomousSourcingRolePersonaSpec {
  return {
    currentEmployers: [companyId(1)],
    educationLevel: "none",
    employment: "current",
    experienceYears: { max: 10, min: 4 },
    locations: ["London"],
    minTenureMonths: 12,
    pastEmployers: [],
    schemaVersion: 2,
    titles: ["Senior Engineer"],
    ...overrides,
  };
}

const numbers = {
  approved: 0,
  codePassed: 0,
  found: 0,
  maybe: 0,
  no: 0,
  rejected: 0,
  strong: 0,
};

function inputsOf(
  overrides: Partial<AutonomousSourcingPersonaRunInputs> = {},
): AutonomousSourcingPersonaRunInputs {
  return {
    brief,
    briefId: id(11),
    cycleId: id(12),
    learningsVersionId: id(13),
    lessons: [
      { origin: "agent", ref: "l1", text: "Payments people stay long." },
      { origin: "human", ref: "l2", text: "Skip agencies." },
    ],
    limits: { companyPool: 40, personasMax: 5, sourceCompaniesMax: 4 },
    personas: [
      {
        held: true,
        label: "Held payments leads",
        numbers,
        personaId: personaId(1),
        rationale: "A Member wrote this one.",
        spec: specOf({
          currentEmployers: [companyId(1)],
          titles: ["Lead Engineer"],
        }),
        versionId: id(401),
        versionNumber: 2,
      },
      {
        held: false,
        label: "Platform engineers",
        numbers: { ...numbers, found: 12, strong: 3 },
        personaId: personaId(2),
        rationale: "Infrastructure engineers.",
        spec: specOf({
          currentEmployers: [companyId(2), companyId(3)],
          titles: ["Staff Engineer"],
        }),
        versionId: id(402),
        versionNumber: 1,
      },
      {
        held: false,
        label: "Data engineers",
        numbers,
        personaId: personaId(3),
        rationale: "Data platform engineers.",
        spec: specOf({
          currentEmployers: [companyId(4)],
          titles: ["Senior Data Engineer"],
        }),
        versionId: id(403),
        versionNumber: 1,
      },
    ],
    previousUncovered: [companyId(5)],
    roleId: id(10),
    runId: id(20),
    targetCompanies: [1, 2, 3, 4, 5, 6].map((n) => ({
      domain: `company${String(n)}.example`,
      listPosition: n,
      name: `Company ${String(n)}`,
      providerCompanyId: `provider-${String(n)}`,
      sources: [
        {
          reason: `Similar to a client, number ${String(n)}`,
          sourceGroup: "similar",
        },
        { reason: "Hires like us", sourceGroup: "market" },
      ],
      targetCompanyId: companyId(n),
    })),
    trigger: "first",
    ...overrides,
  };
}

function built(
  overrides: Partial<AutonomousSourcingPersonaRunInputs> = {},
  hints: AutonomousSourcingPersonaSearchHints = emptyAutonomousSourcingPersonaSearchHints,
  feedback: AutonomousSourcingPersonaRunFeedback | null = null,
  lessonPersonas: readonly { personaId: string; ref: string }[] = [],
) {
  return buildAutonomousSourcingRolePersonaWriterInput(
    inputsOf(overrides),
    hints,
    null,
    feedback,
    lessonPersonas,
  );
}

function answerOf(
  personas: unknown[],
  keep: string[] = [],
): { keep: string[]; personas: unknown[] } {
  return { keep, personas };
}

function newPersona(
  label: string,
  specOverrides: Record<string, unknown> = {},
  replaces: string | null = null,
) {
  return {
    label,
    rationale: `${label} share one kind of background.`,
    replaces,
    spec: {
      currentEmployers: ["t1"],
      educationLevel: "none",
      employment: "current",
      experienceYears: { max: 10, min: 4 },
      locations: ["London"],
      minTenureMonths: 12,
      pastEmployers: [],
      titles: ["Senior Engineer"],
      ...specOverrides,
    },
  };
}

function resolve(
  output: unknown,
  attempt: 1 | 2 = 1,
  mapping = built().mapping,
) {
  return resolveAutonomousSourcingRolePersonaWriterAnswer(output, mapping, {
    attempt,
  });
}

function refusals(result: ReturnType<typeof resolve>) {
  if (result.outcome !== "refused") throw new Error("expected a refusal");
  return result.refusals;
}

describe("buildAutonomousSourcingRolePersonaWriterInput", () => {
  it("numbers companies in target order, personas in the store's order and keeps lesson refs", () => {
    const { request, mapping } = built();
    expect(request.targetCompanies.map((c) => c.ref)).toEqual([
      "t1",
      "t2",
      "t3",
      "t4",
      "t5",
      "t6",
    ]);
    expect(request.targetCompanies[2]).toMatchObject({
      domain: "company3.example",
      groups: ["similar", "market"],
      name: "Company 3",
      rank: 3,
    });
    expect(request.personas.map((p) => [p.ref, p.held])).toEqual([
      ["p1", true],
      ["p2", false],
      ["p3", false],
    ]);
    expect(request.lessons.map((l) => l.ref)).toEqual(["l1", "l2"]);
    expect(request.previousUncovered).toEqual(["t5"]);
    expect(request.personas[1]?.spec.currentEmployers).toEqual(["t2", "t3"]);
    expect(request.personas[1]?.rejectReasons).toEqual([]);
    expect(request.personas[1]?.numbers).toMatchObject({
      found: 12,
      strong: 3,
    });
    expect(request.limits).toEqual({ personasMax: 5, sourceCompaniesMax: 4 });
    expect(request.repair).toBeNull();
    expect(mapping.companyIdByRef.get("t4")).toBe(companyId(4));
    expect(mapping.personaByRef.get("p2")?.personaId).toBe(personaId(2));
  });

  it("gives the same refs when the repair turn builds from the same stored inputs", () => {
    const first = built();
    const second = buildAutonomousSourcingRolePersonaWriterInput(
      inputsOf(),
      emptyAutonomousSourcingPersonaSearchHints,
      { previousAnswer: { keep: [], personas: [] }, refusals: [] },
      null,
      [],
    );
    expect(second.request.targetCompanies).toEqual(
      first.request.targetCompanies,
    );
    expect(second.request.personas).toEqual(first.request.personas);
    expect([...second.mapping.companyIdByRef]).toEqual([
      ...first.mapping.companyIdByRef,
    ]);
  });

  it("never gives the model an id, a source key or a provider company id", () => {
    const json = JSON.stringify(built().request);
    for (const secret of [
      companyId(1),
      personaId(2),
      "provider-1",
      "mh1",
      "ap1",
      id(10),
      id(402),
    ]) {
      expect(json).not.toContain(secret);
    }
    expect(json).toContain("Has run a payments team");
    expect(json).toContain("Payments infrastructure");
  });

  it("marks a held persona and counts employers no longer offered", () => {
    const { request, counts } = built({
      targetCompanies: inputsOf().targetCompanies.slice(0, 3),
    });
    expect(request.personas[0]?.held).toBe(true);
    expect(request.personas[2]?.companiesNoLongerOffered).toBe(1);
    expect(request.personas[2]?.spec.currentEmployers).toEqual([]);
    expect(counts.companiesNoLongerOffered).toBe(1);
  });

  it("drops a reason, a lesson and a label that mention a protected attribute, and counts them", () => {
    const { request, counts } = built({
      lessons: [
        { origin: "agent", ref: "l1", text: "Prefer young digital natives." },
        { origin: "human", ref: "l2", text: "Skip agencies." },
      ],
      targetCompanies: [
        {
          ...inputsOf().targetCompanies[0]!,
          sources: [
            { reason: "Good for male engineers", sourceGroup: "similar" },
            { reason: "Hires platform engineers", sourceGroup: "similar" },
          ],
        },
      ],
    });
    expect(request.lessons).toEqual([
      { persona: null, ref: "l2", text: "Skip agencies." },
    ]);
    expect(request.targetCompanies[0]?.reasons).toEqual([
      "Hires platform engineers",
    ]);
    expect(counts.textsDropped).toBe(2);
  });

  it("sends a lesson against the persona it is about, and one about the Role as a whole with none", () => {
    const { request, counts } = built({}, undefined, null, [
      { personaId: personaId(2), ref: "l1" },
    ]);
    expect(request.lessons).toEqual([
      { persona: "p2", ref: "l1", text: "Payments people stay long." },
      { persona: null, ref: "l2", text: "Skip agencies." },
    ]);
    expect(counts.lessonsForInactivePersonas).toBe(0);
  });

  it("does not send a lesson about a persona that is not among those sent, and counts it", () => {
    const { request, counts } = built({}, undefined, null, [
      { personaId: personaId(9), ref: "l1" },
    ]);
    expect(request.lessons).toEqual([
      { persona: null, ref: "l2", text: "Skip agencies." },
    ]);
    expect(counts.lessonsForInactivePersonas).toBe(1);
  });

  it("gives a lesson the same persona on the repair turn, which builds from the same stored inputs", () => {
    const lessonPersonas = [{ personaId: personaId(1), ref: "l2" }];
    const first = built({}, undefined, null, lessonPersonas);
    const second = buildAutonomousSourcingRolePersonaWriterInput(
      inputsOf(),
      emptyAutonomousSourcingPersonaSearchHints,
      { previousAnswer: { keep: [], personas: [] }, refusals: [] },
      null,
      lessonPersonas,
    );
    expect(second.request.lessons).toEqual(first.request.lessons);
    expect(second.request.lessons[1]?.persona).toBe("p1");
  });

  it("cuts and screens hints, and passes empty hints through as empty", () => {
    const { request, counts } = built(
      {},
      {
        feederCompanies: ["Acme Pay", "Acme Pay", "x".repeat(300)],
        titleVariants: [
          "Platform Engineer",
          "Millennial Engineer",
          "Infrastructure Engineer",
        ],
        usualMonthsInRole: 30,
      },
    );
    expect(request.hints.titleVariants).toEqual([
      "Platform Engineer",
      "Infrastructure Engineer",
    ]);
    expect(request.hints.feederCompanies[0]).toBe("Acme Pay");
    expect(request.hints.feederCompanies).toHaveLength(2);
    expect(request.hints.feederCompanies[1]).toHaveLength(200);
    expect(request.hints.usualMonthsInRole).toBe(30);
    expect(counts.hintsDropped).toBe(1);
    expect(built().request.hints).toEqual({
      feederCompanies: [],
      titleVariants: [],
      usualMonthsInRole: null,
    });
    expect(
      built(
        {},
        {
          ...emptyAutonomousSourcingPersonaSearchHints,
          usualMonthsInRole: 9000,
        },
      ).request.hints.usualMonthsInRole,
    ).toBeNull();
  });
});

describe("resolveAutonomousSourcingRolePersonaWriterAnswer", () => {
  it("accepts a set that keeps one persona, rewrites another and adds a new one", () => {
    const result = resolve(
      answerOf(
        [
          newPersona(
            "Data platform engineers",
            { currentEmployers: ["t4", "t5"] },
            "p3",
          ),
          newPersona("Security engineers", {
            currentEmployers: ["t6"],
            titles: ["Senior Security Engineer"],
          }),
        ],
        ["p2"],
      ),
    );
    if (result.outcome !== "accepted") throw new Error("expected accepted");
    expect(result.writes).toHaveLength(2);
    expect(result.writes[0]).toMatchObject({
      label: "Data platform engineers",
      personaId: personaId(3),
    });
    expect(result.writes[0]?.spec.currentEmployers).toEqual([
      companyId(4),
      companyId(5),
    ]);
    expect(result.writes[0]?.spec.schemaVersion).toBe(2);
    expect(result.writes[1]?.personaId).toBeNull();
    expect(result.retiredPersonaIds).toEqual([]);
    expect(result.uncoveredTargetCompanyIds).toEqual([companyId(1)].slice(1));
    expect(result.counts).toMatchObject({
      personasKept: 2,
      personasRetired: 0,
      personasWritten: 2,
    });
  });

  it("retires an agent persona the answer neither keeps nor replaces, and never a held one", () => {
    const result = resolve(
      answerOf(
        [
          newPersona("Security engineers", {
            currentEmployers: ["t6"],
            titles: ["Senior Security Engineer"],
          }),
        ],
        ["p2"],
      ),
    );
    if (result.outcome !== "accepted") throw new Error("expected accepted");
    expect(result.retiredPersonaIds).toEqual([personaId(3)]);
    expect(result.retiredPersonaIds).not.toContain(personaId(1));
    expect(result.writes.map((write) => write.personaId)).not.toContain(
      personaId(1),
    );
  });

  it("lists the offered companies no persona covers, in order", () => {
    const result = resolve(answerOf([], ["p2", "p3"]));
    if (result.outcome !== "accepted") throw new Error("expected accepted");
    // Held covers company 1, p2 covers 2 and 3, p3 covers 4.
    expect(result.uncoveredTargetCompanyIds).toEqual([
      companyId(5),
      companyId(6),
    ]);
    expect(result.counts.uncoveredCompanies).toBe(2);
  });

  it("writes nothing and retires nothing when the answer changes nothing", () => {
    const result = resolve(answerOf([], ["p2", "p3"]));
    if (result.outcome !== "accepted") throw new Error("expected accepted");
    expect(result.writes).toEqual([]);
    expect(result.retiredPersonaIds).toEqual([]);
    expect(result.counts).toMatchObject({
      personasKept: 3,
      personasRetired: 0,
      personasWritten: 0,
    });
  });

  it("turns a replacement equal to what it replaces into a keep", () => {
    const existing = built().mapping.personaByRef.get("p2")!;
    const result = resolve(
      answerOf(
        [
          {
            label: existing.label,
            rationale: existing.rationale,
            replaces: "p2",
            spec: {
              currentEmployers: ["t2", "t3"],
              educationLevel: "none",
              employment: "current",
              experienceYears: { max: 10, min: 4 },
              locations: ["London"],
              minTenureMonths: 12,
              pastEmployers: [],
              titles: ["Staff Engineer"],
            },
          },
        ],
        ["p3"],
      ),
    );
    if (result.outcome !== "accepted") throw new Error("expected accepted");
    expect(result.writes).toEqual([]);
    expect(result.retiredPersonaIds).toEqual([]);
  });

  it("refuses a subjective field, naming its place, with every other refusal", () => {
    const result = resolve(
      answerOf(
        [
          newPersona("Security engineers", {
            currentEmployers: ["t6"],
            skills: ["payments"],
          }),
        ],
        ["p2"],
      ),
    );
    expect(refusals(result)).toEqual([
      { path: "personas[0].spec.skills", reason: "output_invalid" },
    ]);
    expect(
      refusals(resolve({ keep: [], mustHaves: ["x"], personas: [] })),
    ).toEqual([{ path: "mustHaves", reason: "output_invalid" }]);
  });

  it("refuses a company the model was not offered", () => {
    const result = resolve(
      answerOf([newPersona("Ghost", { currentEmployers: ["t1", "t99"] })]),
    );
    expect(refusals(result)).toContainEqual({
      path: "personas[0].spec.currentEmployers[1]",
      reason: "employer_not_offered",
    });
    expect(
      refusals(
        resolve(answerOf([newPersona("Ghost", { pastEmployers: ["t77"] })])),
      ),
    ).toContainEqual({
      path: "personas[0].spec.pastEmployers[0]",
      reason: "employer_not_offered",
    });
  });

  it("refuses a protected term in a title, a place, the label or the rationale", () => {
    const titled = resolve(
      answerOf(
        [newPersona("Engineers", { titles: ["Young Engineer"] })],
        ["p2"],
      ),
    );
    expect(refusals(titled)).toContainEqual({
      path: "personas[0].spec.titles[0]",
      reason: "protected_attribute",
    });
    const labelled = resolve(
      answerOf([newPersona("Female engineers")], ["p2"]),
    );
    expect(refusals(labelled)).toContainEqual({
      path: "personas[0].label",
      reason: "protected_attribute",
    });
  });

  it("refuses a title outside the seniority band and a spec the domain rejects", () => {
    const outside = resolve(
      answerOf(
        [newPersona("Directors", { titles: ["Director of Engineering"] })],
        ["p2"],
      ),
    );
    expect(refusals(outside)).toContainEqual({
      path: "personas[0].spec.titles",
      reason: "no_title_in_band",
    });
    const sentence = resolve(
      answerOf(
        [newPersona("Odd", { titles: ["Someone who built payments"] })],
        ["p2"],
      ),
    );
    expect(refusals(sentence).map((r) => r.reason)).toContain(
      "title_verb_phrase",
    );
  });

  it("refuses a held persona named in keep or replaces, an unknown ref and a ref used twice", () => {
    const result = resolve(
      answerOf(
        [
          newPersona(
            "Rewritten",
            { currentEmployers: ["t6"], titles: ["Senior Platform Engineer"] },
            "p1",
          ),
          newPersona(
            "Again",
            { currentEmployers: ["t5"], titles: ["Senior Data Scientist"] },
            "p2",
          ),
        ],
        ["p1", "p2", "p9"],
      ),
    );
    expect(refusals(result)).toEqual(
      expect.arrayContaining([
        { path: "keep[0]", reason: "persona_ref_held" },
        { path: "keep[2]", reason: "persona_ref_unknown" },
        { path: "personas[0].replaces", reason: "persona_ref_held" },
        { path: "personas[1].replaces", reason: "persona_ref_duplicate" },
      ]),
    );
  });

  it("refuses a duplicate label or spec across held, kept and written personas", () => {
    const duplicateLabel = resolve(
      answerOf(
        [
          newPersona("held payments LEADS", {
            currentEmployers: ["t6"],
            titles: ["Senior Platform Engineer"],
          }),
        ],
        ["p2"],
      ),
    );
    expect(refusals(duplicateLabel)).toContainEqual({
      path: "personas[0].label",
      reason: "label_duplicate",
    });
    const duplicateSpec = resolve(
      answerOf(
        [
          newPersona("Same as platform", {
            currentEmployers: ["t3", "t2"],
            titles: ["Staff Engineer"],
          }),
        ],
        ["p2"],
      ),
    );
    expect(refusals(duplicateSpec)).toContainEqual({
      path: "personas[0]",
      reason: "spec_duplicate",
    });
  });

  it("refuses more personas than the policy allows with the held ones counted", () => {
    const many = [1, 2, 3].map((n) =>
      newPersona(`Group ${String(n)}`, {
        currentEmployers: [`t${String(n + 3)}`],
        titles: [`Senior Engineer ${String(n)}`],
      }),
    );
    // Held 1 + kept 1 + written 3 is five: allowed. One more is not.
    expect(resolve(answerOf(many, ["p2"])).outcome).toBe("accepted");
    const six = [
      ...many,
      newPersona("Group 4", {
        currentEmployers: ["t1"],
        titles: ["Senior Engineer 4"],
      }),
    ];
    expect(refusals(resolve(answerOf(six, ["p2"])))).toContainEqual({
      path: "personas",
      reason: "persona_count",
    });
  });

  it("refuses an answer with no persona at all when none is held", () => {
    const noHeld = built({
      personas: inputsOf().personas.slice(1),
    }).mapping;
    expect(refusals(resolve(answerOf([]), 1, noHeld))).toContainEqual({
      path: "personas",
      reason: "persona_count",
    });
    expect(refusals(resolve(answerOf([]), 2, noHeld))[0]?.reason).toBe(
      "persona_count",
    );
  });

  it("on the second attempt drops the personas that fail and keeps the rest", () => {
    const result = resolve(
      answerOf(
        [
          newPersona("Security engineers", {
            currentEmployers: ["t6"],
            titles: ["Senior Security Engineer"],
          }),
          newPersona("Ghosts", {
            currentEmployers: ["t99"],
            titles: ["Senior Ghost Engineer"],
          }),
          newPersona("Protected", { titles: ["Young Engineer"] }),
        ],
        ["p2"],
      ),
      2,
    );
    if (result.outcome !== "accepted") throw new Error("expected accepted");
    expect(result.writes.map((write) => write.label)).toEqual([
      "Security engineers",
    ]);
    expect(result.counts.personasDropped).toBe(2);
  });

  it("on the second attempt keeps the earlier of two duplicates and trims past the free slots", () => {
    const result = resolve(
      answerOf(
        [
          newPersona("Group A", {
            currentEmployers: ["t5"],
            titles: ["Senior Engineer A"],
          }),
          newPersona("group a", {
            currentEmployers: ["t6"],
            titles: ["Senior Engineer B"],
          }),
          newPersona("Group C", {
            currentEmployers: ["t6"],
            titles: ["Senior Engineer C"],
          }),
          newPersona("Group D", {
            currentEmployers: ["t6"],
            titles: ["Senior Engineer D"],
          }),
          newPersona("Group E", {
            currentEmployers: ["t6"],
            titles: ["Senior Engineer E"],
          }),
        ],
        ["p2"],
      ),
      2,
    );
    if (result.outcome !== "accepted") throw new Error("expected accepted");
    // Five slots: one held, one kept, so three free; the duplicate is dropped first.
    expect(result.writes.map((write) => write.label)).toEqual([
      "Group A",
      "Group C",
      "Group D",
    ]);
  });

  it("on the second attempt leaves an agent persona alone when its replacement is dropped", () => {
    const result = resolve(
      answerOf(
        [newPersona("Ghosts", { currentEmployers: ["t99"] }, "p3")],
        ["p2"],
      ),
      2,
    );
    if (result.outcome !== "accepted") throw new Error("expected accepted");
    expect(result.writes).toEqual([]);
    expect(result.retiredPersonaIds).toEqual([]);
  });

  it("on the second attempt refuses when no persona of the model survives, held ones not counted", () => {
    const result = resolve(
      answerOf([newPersona("Ghosts", { currentEmployers: ["t99"] })]),
      2,
    );
    expect(refusals(result).length).toBeGreaterThan(0);
    expect(
      refusals(
        resolve(
          answerOf([newPersona("Ghosts", { currentEmployers: ["t99"] })]),
          2,
        ),
      ),
    ).toContainEqual({
      path: "personas[0].spec.currentEmployers[0]",
      reason: "employer_not_offered",
    });
  });

  it("is deterministic and returns frozen results", () => {
    const answer = answerOf(
      [newPersona("Group A", { currentEmployers: ["t5"] })],
      ["p2"],
    );
    const first = resolve(answer);
    expect(resolve(answer)).toEqual(first);
    expect(Object.isFrozen(first)).toBe(true);
  });

  it("limits the refusals listed", () => {
    const personas = Array.from({ length: 30 }, (_, n) =>
      newPersona(`Ghost ${String(n)}`, {
        currentEmployers: Array.from(
          { length: 5 },
          (_unused, k) => `t${String(900 + k)}`,
        ),
      }),
    );
    expect(refusals(resolve(answerOf(personas))).length).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

const prompt = {
  jsonSchema: { type: "object" },
  model: "gpt-6-sol",
  promptTemplate: "Write personas.",
  reasoningEffort: "medium",
};

function admitted(
  overrides: Partial<
    Extract<
      BeginAutonomousSourcingPersonaWritingAttemptResult,
      { outcome: "admitted" }
    >
  > = {},
): BeginAutonomousSourcingPersonaWritingAttemptResult {
  return {
    aiRunId: id(500),
    attemptNumber: 1,
    inputs: inputsOf(),
    outcome: "admitted",
    prompt,
    promptVersionId: id(501),
    repair: null,
    ...overrides,
  };
}

const succeeded = (
  output: unknown,
): AutonomousSourcingRolePersonaWriterAgentOutcome => ({
  inputTokenCount: 10_000,
  outcome: "succeeded",
  output,
  outputTokenCount: 4_000,
  usage: {
    cachedInputTokens: 0,
    inputTokens: 10_000,
    outputTokens: 4_000,
    reasoningTokens: 0,
    webSearchCalls: 0,
  },
});

function harness(
  overrides: Partial<AutonomousSourcingPersonaWritingAttemptStepDependencies> = {},
) {
  const doors = {
    beginAutonomousSourcingPersonaWritingAttempt: vi
      .fn()
      .mockResolvedValue(admitted()),
    claimAutonomousSourcingPersonaWriting: vi.fn().mockResolvedValue({
      attemptCount: 0,
      claimToken: id(600),
      leaseExpiresAt: "2026-11-29T12:00:00.000Z",
      outcome: "claimed",
      roleId: id(10),
    }),
    completeAutonomousSourcingPersonaWriting: vi.fn().mockResolvedValue({
      outcome: "completed",
      personasKept: 2,
      personasRetired: 1,
      personasWritten: 1,
    }),
    failAutonomousSourcingPersonaWriting: vi
      .fn()
      .mockResolvedValue({ outcome: "failed" }),
    loadAutonomousSourcingPersonaRunFeedback: vi
      .fn()
      .mockResolvedValue({ outcome: "none" }),
    loadAutonomousSourcingPersonaRunLessonPersonas: vi
      .fn()
      .mockResolvedValue({ lessons: [], outcome: "loaded" }),
    recordAutonomousSourcingPersonaWritingAttempt: vi
      .fn()
      .mockResolvedValue({ outcome: "retry" }),
  };
  const agent = {
    writeRolePersonas: vi.fn().mockResolvedValue(
      succeeded(
        answerOf(
          [
            newPersona("Security engineers", {
              currentEmployers: ["t6"],
              titles: ["Senior Security Engineer"],
            }),
          ],
          ["p2"],
        ),
      ),
    ),
  };
  const dependencies = {
    agent,
    clock: { now: () => new Date("2026-11-29T12:00:00.000Z") },
    doors,
    hints: noAutonomousSourcingPersonaSearchHints,
    rolePersonasEnabled: true,
    ...overrides,
  } satisfies AutonomousSourcingPersonaWritingAttemptStepDependencies;
  return { agent, dependencies, doors };
}

describe("runAutonomousSourcingPersonaWritingAttemptStep lessons", () => {
  it("reads the lesson personas after the claim and before the AI run is written, and sends a tagged lesson with its persona", async () => {
    const { agent, dependencies, doors } = harness();
    doors.loadAutonomousSourcingPersonaRunLessonPersonas.mockResolvedValue({
      lessons: [{ personaId: personaId(2), ref: "l1" }],
      outcome: "loaded",
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result.lessonsForInactivePersonas).toBe(0);
    const order = (mock: { mock: { invocationCallOrder: number[] } }) =>
      mock.mock.invocationCallOrder[0]!;
    expect(order(doors.claimAutonomousSourcingPersonaWriting)).toBeLessThan(
      order(doors.loadAutonomousSourcingPersonaRunLessonPersonas),
    );
    expect(
      order(doors.loadAutonomousSourcingPersonaRunLessonPersonas),
    ).toBeLessThan(order(doors.beginAutonomousSourcingPersonaWritingAttempt));
    const sent = agent.writeRolePersonas.mock.calls[0]![0].input;
    expect(
      sent.lessons.map((lesson: { persona: string | null; ref: string }) => [
        lesson.ref,
        lesson.persona,
      ]),
    ).toEqual([
      ["l1", "p2"],
      ["l2", null],
    ]);
  });

  it("counts a lesson about a persona that was not sent, without sending it", async () => {
    const { agent, dependencies, doors } = harness();
    doors.loadAutonomousSourcingPersonaRunLessonPersonas.mockResolvedValue({
      lessons: [{ personaId: personaId(9), ref: "l1" }],
      outcome: "loaded",
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result.lessonsForInactivePersonas).toBe(1);
    expect(
      agent.writeRolePersonas.mock.calls[0]![0].input.lessons.map(
        (lesson: { ref: string }) => lesson.ref,
      ),
    ).toEqual(["l2"]);
  });

  it.each(["not_found", "invalid_request"] as const)(
    "throws before any AI run is written when the lesson door answers %s",
    async (outcome) => {
      const { agent, dependencies, doors } = harness();
      doors.loadAutonomousSourcingPersonaRunLessonPersonas.mockResolvedValue({
        outcome,
      });
      await expect(
        runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
          runId: id(20),
        }),
      ).rejects.toThrow(
        "autonomous_sourcing_persona_writing_lessons_unavailable",
      );
      expect(
        doors.beginAutonomousSourcingPersonaWritingAttempt,
      ).not.toHaveBeenCalled();
      expect(agent.writeRolePersonas).not.toHaveBeenCalled();
    },
  );

  it("throws before any AI run is written when the lesson door itself throws", async () => {
    const { agent, dependencies, doors } = harness();
    doors.loadAutonomousSourcingPersonaRunLessonPersonas.mockRejectedValue(
      new Error("database"),
    );
    await expect(
      runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
        runId: id(20),
      }),
    ).rejects.toThrow("database");
    expect(
      doors.beginAutonomousSourcingPersonaWritingAttempt,
    ).not.toHaveBeenCalled();
    expect(agent.writeRolePersonas).not.toHaveBeenCalled();
  });

  it("does not read the lesson personas when the claim is not taken or the gate is off", async () => {
    const off = harness({ rolePersonasEnabled: false });
    await runAutonomousSourcingPersonaWritingAttemptStep(off.dependencies, {
      runId: id(20),
    });
    expect(
      off.doors.loadAutonomousSourcingPersonaRunLessonPersonas,
    ).not.toHaveBeenCalled();
    const busy = harness();
    busy.doors.claimAutonomousSourcingPersonaWriting.mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-29T12:10:00.000Z",
    });
    await runAutonomousSourcingPersonaWritingAttemptStep(busy.dependencies, {
      runId: id(20),
    });
    expect(
      busy.doors.loadAutonomousSourcingPersonaRunLessonPersonas,
    ).not.toHaveBeenCalled();
  });
});

describe("runAutonomousSourcingPersonaWritingAttemptStep", () => {
  it("claims, begins, calls once and completes a valid answer", async () => {
    const { agent, dependencies, doors } = harness();
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result).toMatchObject({
      agentCalled: true,
      counts: { personasKept: 2, personasRetired: 1, personasWritten: 1 },
      errorCode: null,
      hintsUnavailable: false,
      outcome: "completed",
    });
    expect(agent.writeRolePersonas).toHaveBeenCalledTimes(1);
    const request = agent.writeRolePersonas.mock.calls[0]![0];
    expect(request).toMatchObject({
      model: "gpt-6-sol",
      promptTemplate: "Write personas.",
      reasoningEffort: "medium",
    });
    const complete =
      doors.completeAutonomousSourcingPersonaWriting.mock.calls[0]![0];
    expect(complete).toMatchObject({
      aiRunId: id(500),
      claimToken: id(600),
      retiredPersonaIds: [personaId(3)],
      runId: id(20),
    });
    expect(complete.cost.status).toBe("calculated");
    expect(complete.writes).toHaveLength(1);
    expect(
      doors.recordAutonomousSourcingPersonaWritingAttempt,
    ).not.toHaveBeenCalled();
  });

  it("settles a subjective field as refused, then repairs it on the second attempt", async () => {
    const { agent, dependencies, doors } = harness();
    const bad = answerOf(
      [
        newPersona("Security engineers", {
          currentEmployers: ["t6"],
          skills: ["payments"],
        }),
      ],
      ["p2"],
    );
    agent.writeRolePersonas.mockResolvedValueOnce(succeeded(bad));
    const first = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(first).toMatchObject({ agentCalled: true, outcome: "retry" });
    const recorded =
      doors.recordAutonomousSourcingPersonaWritingAttempt.mock.calls[0]![0];
    expect(recorded).toMatchObject({
      answer: bad,
      outcome: "refused",
      refusals: [{ path: "personas[0].spec.skills", reason: "output_invalid" }],
    });
    expect(
      doors.completeAutonomousSourcingPersonaWriting,
    ).not.toHaveBeenCalled();

    doors.beginAutonomousSourcingPersonaWritingAttempt.mockResolvedValueOnce(
      admitted({
        attemptNumber: 2,
        repair: { previousAnswer: bad, refusals: recorded.refusals },
      }),
    );
    const second = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(second.outcome).toBe("completed");
    const secondRequest = agent.writeRolePersonas.mock.calls[1]![0];
    expect(secondRequest.input.repair).toEqual({
      previousAnswer: bad,
      refusals: recorded.refusals,
    });
    expect(secondRequest.input.targetCompanies).toEqual(
      agent.writeRolePersonas.mock.calls[0]![0].input.targetCompanies,
    );
    expect(agent.writeRolePersonas).toHaveBeenCalledTimes(2);
  });

  it("ends the run output_invalid when the second answer has no valid persona", async () => {
    const { agent, dependencies, doors } = harness();
    doors.beginAutonomousSourcingPersonaWritingAttempt.mockResolvedValue(
      admitted({
        attemptNumber: 2,
        repair: { previousAnswer: null, refusals: [] },
      }),
    );
    agent.writeRolePersonas.mockResolvedValue(
      succeeded(answerOf([newPersona("Ghost", { currentEmployers: ["t99"] })])),
    );
    doors.recordAutonomousSourcingPersonaWritingAttempt.mockResolvedValue({
      errorCode: "output_invalid",
      outcome: "failed",
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result).toMatchObject({
      errorCode: "output_invalid",
      outcome: "failed",
    });
    expect(
      doors.completeAutonomousSourcingPersonaWriting,
    ).not.toHaveBeenCalled();
  });

  it("settles an unreadable answer as refused with no answer kept", async () => {
    const { agent, dependencies, doors } = harness();
    agent.writeRolePersonas.mockResolvedValue({
      errorCode: "role_personas_output_invalid",
      inputTokenCount: 10,
      outcome: "failed",
      outputTokenCount: 2,
      retryable: false,
    });
    await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
      runId: id(20),
    });
    expect(
      doors.recordAutonomousSourcingPersonaWritingAttempt.mock.calls[0]![0],
    ).toMatchObject({
      answer: null,
      outcome: "refused",
      refusals: [{ path: "answer", reason: "output_invalid" }],
    });
  });

  it("settles provider failures, and an account failure as unavailable", async () => {
    const { agent, dependencies, doors } = harness();
    doors.recordAutonomousSourcingPersonaWritingAttempt.mockResolvedValue({
      errorCode: "provider_timeout",
      outcome: "failed",
    });
    agent.writeRolePersonas.mockResolvedValueOnce({
      errorCode: "provider_timeout",
      outcome: "failed",
      retryable: true,
    });
    const timeout = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(timeout).toMatchObject({
      errorCode: "provider_timeout",
      outcome: "failed",
    });
    expect(
      doors.recordAutonomousSourcingPersonaWritingAttempt.mock.calls[0]![0],
    ).toMatchObject({
      errorCode: "provider_timeout",
      outcome: "provider_failed",
    });
    agent.writeRolePersonas.mockResolvedValueOnce({
      errorCode: "provider_credits_exhausted",
      outcome: "failed",
      retryable: false,
    });
    await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
      runId: id(20),
    });
    expect(
      doors.recordAutonomousSourcingPersonaWritingAttempt.mock.calls[1]![0],
    ).toMatchObject({
      errorCode: "provider_credits_exhausted",
      outcome: "agent_unavailable",
    });
  });

  it("settles a call that throws as a charged unknown failure, never left open", async () => {
    const { agent, dependencies, doors } = harness();
    agent.writeRolePersonas.mockRejectedValue(new Error("socket hang up"));
    doors.recordAutonomousSourcingPersonaWritingAttempt.mockResolvedValue({
      errorCode: "provider_unknown_failure",
      outcome: "failed",
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result.errorCode).toBe("provider_unknown_failure");
    expect(
      doors.recordAutonomousSourcingPersonaWritingAttempt.mock.calls[0]![0],
    ).toMatchObject({
      cost: { status: "unknown" },
      errorCode: "provider_unknown_failure",
      outcome: "provider_failed",
    });
  });

  it("fails a run not_enabled with no hints read, no begin and no call when the gate is off", async () => {
    const hints = {
      loadAutonomousSourcingPersonaSearchHints: vi.fn(),
    } satisfies AutonomousSourcingPersonaSearchHintsPort;
    const { agent, dependencies, doors } = harness({
      hints,
      rolePersonasEnabled: false,
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result).toMatchObject({
      agentCalled: false,
      errorCode: "not_enabled",
      outcome: "failed",
    });
    expect(doors.failAutonomousSourcingPersonaWriting).toHaveBeenCalledWith({
      claimToken: id(600),
      failureReason: "not_enabled",
      runId: id(20),
    });
    expect(
      hints.loadAutonomousSourcingPersonaSearchHints,
    ).not.toHaveBeenCalled();
    expect(
      doors.beginAutonomousSourcingPersonaWritingAttempt,
    ).not.toHaveBeenCalled();
    expect(agent.writeRolePersonas).not.toHaveBeenCalled();
  });

  it.each([
    "not_enabled",
    "role_inactive",
    "cycle_ended",
    "prompt_unavailable",
    "cycle_cap_reached",
    "monthly_cap_reached",
  ] as const)(
    "fails the run %s with no call when the begin door refuses",
    async (refusal) => {
      const { agent, dependencies, doors } = harness();
      doors.beginAutonomousSourcingPersonaWritingAttempt.mockResolvedValue({
        outcome: refusal,
      });
      const result = await runAutonomousSourcingPersonaWritingAttemptStep(
        dependencies,
        { runId: id(20) },
      );
      expect(result).toMatchObject({
        agentCalled: false,
        errorCode: refusal,
        outcome: "failed",
      });
      expect(doors.failAutonomousSourcingPersonaWriting).toHaveBeenCalledWith({
        claimToken: id(600),
        failureReason: refusal,
        runId: id(20),
      });
      expect(agent.writeRolePersonas).not.toHaveBeenCalled();
    },
  );

  it("fails an exhausted run attempt_interrupted and leaves a stale one alone", async () => {
    const { agent, dependencies, doors } = harness();
    doors.beginAutonomousSourcingPersonaWritingAttempt.mockResolvedValueOnce({
      outcome: "attempts_exhausted",
    });
    expect(
      await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
        runId: id(20),
      }),
    ).toMatchObject({ errorCode: "attempt_interrupted", outcome: "failed" });
    doors.beginAutonomousSourcingPersonaWritingAttempt.mockResolvedValueOnce({
      outcome: "stale",
    });
    expect(
      await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
        runId: id(20),
      }),
    ).toMatchObject({ outcome: "stale" });
    expect(agent.writeRolePersonas).not.toHaveBeenCalled();
  });

  it("leaves a busy lease, a stale run and a missing run alone", async () => {
    const { agent, dependencies, doors } = harness();
    doors.claimAutonomousSourcingPersonaWriting.mockResolvedValueOnce({
      outcome: "busy",
      retryAt: "2026-11-29T12:11:00.000Z",
    });
    expect(
      await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
        runId: id(20),
      }),
    ).toMatchObject({ outcome: "busy", retryAt: "2026-11-29T12:11:00.000Z" });
    doors.claimAutonomousSourcingPersonaWriting.mockResolvedValueOnce({
      outcome: "stale",
    });
    expect(
      (
        await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
          runId: id(20),
        })
      ).outcome,
    ).toBe("stale");
    doors.claimAutonomousSourcingPersonaWriting.mockResolvedValueOnce({
      outcome: "not_found",
    });
    expect(
      (
        await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
          runId: id(20),
        })
      ).outcome,
    ).toBe("not_found");
    expect(
      doors.beginAutonomousSourcingPersonaWritingAttempt,
    ).not.toHaveBeenCalled();
    expect(agent.writeRolePersonas).not.toHaveBeenCalled();
  });

  it("runs the same with hints present, absent and unavailable", async () => {
    const outputs: unknown[] = [];
    const ports: AutonomousSourcingPersonaSearchHintsPort[] = [
      noAutonomousSourcingPersonaSearchHints,
      {
        loadAutonomousSourcingPersonaSearchHints: () =>
          Promise.resolve({
            hints: {
              feederCompanies: ["Acme Pay"],
              titleVariants: ["Platform Engineer"],
              usualMonthsInRole: 30,
            },
            outcome: "loaded",
          }),
      },
      {
        loadAutonomousSourcingPersonaSearchHints: () =>
          Promise.resolve({ outcome: "unavailable" }),
      },
    ];
    const results = [];
    for (const hints of ports) {
      const { agent, dependencies, doors } = harness({ hints });
      results.push(
        await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
          runId: id(20),
        }),
      );
      outputs.push(
        doors.completeAutonomousSourcingPersonaWriting.mock.calls[0]![0].writes,
      );
      expect(agent.writeRolePersonas).toHaveBeenCalledTimes(1);
    }
    expect(outputs[1]).toEqual(outputs[0]);
    expect(outputs[2]).toEqual(outputs[0]);
    expect(results.map((r) => r.hintsUnavailable)).toEqual([
      false,
      false,
      true,
    ]);
    expect(results.map((r) => r.outcome)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);
  });

  it("sends loaded hints to the model and screens an age term out of them", async () => {
    const { agent, dependencies } = harness({
      hints: {
        loadAutonomousSourcingPersonaSearchHints: () =>
          Promise.resolve({
            hints: {
              feederCompanies: ["Acme Pay"],
              titleVariants: ["Platform Engineer", "Millennial Engineer"],
              usualMonthsInRole: 30,
            },
            outcome: "loaded",
          }),
      },
    });
    await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
      runId: id(20),
    });
    expect(agent.writeRolePersonas.mock.calls[0]![0].input.hints).toEqual({
      feederCompanies: ["Acme Pay"],
      titleVariants: ["Platform Engineer"],
      usualMonthsInRole: 30,
    });
  });

  it("propagates a hints port that throws before any AI run is written", async () => {
    const { agent, dependencies, doors } = harness({
      hints: {
        loadAutonomousSourcingPersonaSearchHints: () =>
          Promise.reject(new Error("hints down")),
      },
    });
    await expect(
      runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
        runId: id(20),
      }),
    ).rejects.toThrow("hints down");
    expect(
      doors.beginAutonomousSourcingPersonaWritingAttempt,
    ).not.toHaveBeenCalled();
    expect(agent.writeRolePersonas).not.toHaveBeenCalled();
  });

  it("fails the run completion_refused when the store refuses a valid answer, cost kept", async () => {
    const { dependencies, doors } = harness();
    doors.completeAutonomousSourcingPersonaWriting.mockResolvedValue({
      outcome: "completion_refused",
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result).toMatchObject({
      agentCalled: true,
      errorCode: "completion_refused",
      outcome: "failed",
    });
  });

  it("treats a replayed or stale completion as a step that changes nothing more", async () => {
    const { dependencies, doors } = harness();
    doors.completeAutonomousSourcingPersonaWriting.mockResolvedValueOnce({
      outcome: "stale",
    });
    expect(
      await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
        runId: id(20),
      }),
    ).toMatchObject({ agentCalled: true, outcome: "stale" });
  });

  it("throws when a settling door refuses a paid call, so the step is never resent as a new attempt", async () => {
    const first = harness();
    first.doors.completeAutonomousSourcingPersonaWriting.mockResolvedValue({
      outcome: "invalid_request",
    });
    await expect(
      runAutonomousSourcingPersonaWritingAttemptStep(first.dependencies, {
        runId: id(20),
      }),
    ).rejects.toThrow("autonomous_sourcing_persona_writing_complete_refused");
    const second = harness();
    second.agent.writeRolePersonas.mockResolvedValue({
      errorCode: "provider_timeout",
      outcome: "failed",
      retryable: true,
    });
    second.doors.recordAutonomousSourcingPersonaWritingAttempt.mockResolvedValue(
      { outcome: "invalid_request" },
    );
    await expect(
      runAutonomousSourcingPersonaWritingAttemptStep(second.dependencies, {
        runId: id(20),
      }),
    ).rejects.toThrow("autonomous_sourcing_persona_writing_record_refused");
  });

  it("returns ids, codes and counts only: no brief, company, lesson, label or hint text", async () => {
    const { dependencies } = harness({
      hints: {
        loadAutonomousSourcingPersonaSearchHints: () =>
          Promise.resolve({
            hints: {
              feederCompanies: ["Acme Pay"],
              titleVariants: ["Platform Engineer"],
              usualMonthsInRole: 30,
            },
            outcome: "loaded",
          }),
      },
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    const json = JSON.stringify(result);
    for (const text of [
      "payments",
      "Payments",
      "Company 1",
      "Skip agencies",
      "Platform engineers",
      "Security engineers",
      "Acme Pay",
      "Platform Engineer",
      "London",
    ]) {
      expect(json).not.toContain(text);
    }
  });
});

describe("requestAutonomousSourcingPersonaWriting", () => {
  const command: RequestAutonomousSourcingPersonaWritingCommand = {
    briefId: id(11),
    correlationId: id(14),
    cycleId: id(12),
    requestKey: id(15),
    requestedByMemberId: null,
    roleId: id(10),
    trigger: "first",
  };

  it("passes a well-formed command to the port", async () => {
    const port = {
      requestAutonomousSourcingPersonaWriting: vi
        .fn()
        .mockResolvedValue({ outcome: "queued", runId: id(20) }),
    };
    await expect(
      requestAutonomousSourcingPersonaWriting(port, command),
    ).resolves.toEqual({ outcome: "queued", runId: id(20) });
    expect(port.requestAutonomousSourcingPersonaWriting).toHaveBeenCalledWith(
      command,
    );
  });

  it.each<[string, Partial<RequestAutonomousSourcingPersonaWritingCommand>]>([
    ["a Role that is not an id", { roleId: "role" }],
    ["a request key that is not an id", { requestKey: "key" }],
    ["a cycle that is not an id", { cycleId: "cycle" }],
    ["a brief that is not an id", { briefId: "brief" }],
    ["a correlation id that is not an id", { correlationId: "x" }],
    ["a Member request with no Member", { trigger: "member_request" }],
    ["a Member on another trigger", { requestedByMemberId: id(1) }],
  ])("refuses %s before the port", async (_name, overrides) => {
    const port = { requestAutonomousSourcingPersonaWriting: vi.fn() };
    await expect(
      requestAutonomousSourcingPersonaWriting(port, {
        ...command,
        ...overrides,
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.requestAutonomousSourcingPersonaWriting).not.toHaveBeenCalled();
  });
});

describe("deadLetterAutonomousSourcingPersonaWriting", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: id(9),
    correlationId: id(14),
    outboxEventId: id(16),
    recordId: id(20),
    roleId: id(10),
    schemaVersion: 1,
  };

  it("dead-letters the run the event names", async () => {
    const port = {
      deadLetterAutonomousSourcingPersonaWriting: vi
        .fn()
        .mockResolvedValue({ outcome: "dead_lettered" }),
    };
    await deadLetterAutonomousSourcingPersonaWriting(port, envelope);
    expect(
      port.deadLetterAutonomousSourcingPersonaWriting,
    ).toHaveBeenCalledWith(id(20));
  });

  it("answers not_found for an envelope that does not parse, without a guess", async () => {
    const port = { deadLetterAutonomousSourcingPersonaWriting: vi.fn() };
    await expect(
      deadLetterAutonomousSourcingPersonaWriting(port, { recordId: id(20) }),
    ).resolves.toEqual({ outcome: "not_found" });
    expect(
      port.deadLetterAutonomousSourcingPersonaWriting,
    ).not.toHaveBeenCalled();
  });
});

function feedbackOf(
  overrides: Partial<AutonomousSourcingPersonaRunFeedback> = {},
): AutonomousSourcingPersonaRunFeedback {
  return {
    personas: [
      {
        action: "kept",
        clusters: [],
        held: true,
        numbers: {
          approved: 1,
          codePassed: 4,
          found: 9,
          maybe: 0,
          no: 1,
          rejected: 3,
          sampleApproved: 0,
          sampleRejected: 0,
          strong: 3,
        },
        personaId: personaId(1),
        rejectReasons: [{ code: "wrong_level", count: 3 }],
        versionId: id(401),
      },
      {
        action: "kept",
        clusters: [{ code: "wrong_level", ofRejects: 7, rejects: 4 }],
        held: false,
        numbers: {
          approved: 2,
          codePassed: 9,
          found: 30,
          maybe: 1,
          no: 2,
          rejected: 7,
          sampleApproved: 1,
          sampleRejected: 3,
          strong: 6,
        },
        personaId: personaId(2),
        rejectReasons: [
          { code: "wrong_level", count: 4 },
          { code: "wrong_company_type", count: 2 },
          { code: "location", count: 1 },
          { code: "job_hopper", count: 1 },
        ],
        versionId: id(402),
      },
    ],
    reasons: ["feedback", "uncovered_companies"],
    upkeepId: id(900),
    ...overrides,
  };
}

describe("the feedback the persona upkeep froze for a run", () => {
  it("replaces a persona's numbers with its seven frozen ones and names the rewrite reasons that cluster", () => {
    const { request } = built({}, undefined, feedbackOf());
    expect(request.personas[1]?.numbers).toEqual({
      approved: 2,
      codePassed: 9,
      found: 30,
      maybe: 1,
      no: 2,
      rejected: 7,
      strong: 6,
    });
    expect(request.personas[1]?.rejectReasons).toEqual([
      { clustered: true, code: "wrong_level", count: 4 },
      { clustered: false, code: "job_hopper", count: 1 },
      { clustered: false, code: "location", count: 1 },
    ]);
  });

  it("leaves the stored counters and no reasons for a persona the feedback does not name", () => {
    const { request } = built({}, undefined, feedbackOf());
    expect(request.personas[2]?.numbers).toEqual(numbers);
    expect(request.personas[2]?.rejectReasons).toEqual([]);
  });

  it("leaves them for a persona the feedback names at another version", () => {
    const stale = feedbackOf();
    const { request } = built(
      {},
      undefined,
      feedbackOf({
        personas: stale.personas.map((entry) => ({
          ...entry,
          versionId: id(499),
        })),
      }),
    );
    expect(request.personas[1]?.numbers).toMatchObject({
      found: 12,
      strong: 3,
    });
    expect(request.personas[1]?.rejectReasons).toEqual([]);
  });

  it("passes a held persona's numbers only", () => {
    const { request } = built({}, undefined, feedbackOf());
    expect(request.personas[0]?.held).toBe(true);
    expect(request.personas[0]?.numbers).toMatchObject({
      approved: 1,
      rejected: 3,
    });
    expect(request.personas[0]?.rejectReasons).toEqual([]);
  });

  it("builds the same input from the same feedback", () => {
    expect(built({}, undefined, feedbackOf()).request).toEqual(
      built({}, undefined, feedbackOf()).request,
    );
  });

  it("keeps the sample, the upkeep and the reasons for starting out of the model's input", () => {
    const json = JSON.stringify(built({}, undefined, feedbackOf()).request);
    expect(json).not.toContain("sampleRejected");
    expect(json).not.toContain("sampleApproved");
    expect(json).not.toContain(id(900));
    expect(json).not.toContain("uncovered_companies");
    expect(json).not.toContain("wrong_company_type");
  });

  it("is read before the AI run is written, on each attempt, and fills what the agent is given", async () => {
    const { agent, dependencies, doors } = harness();
    doors.loadAutonomousSourcingPersonaRunFeedback.mockResolvedValue({
      feedback: feedbackOf(),
      outcome: "loaded",
    });
    const first = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(first).toMatchObject({ feedbackLoaded: true, outcome: "completed" });
    expect(doors.loadAutonomousSourcingPersonaRunFeedback).toHaveBeenCalledWith(
      id(20),
    );
    expect(
      doors.loadAutonomousSourcingPersonaRunFeedback.mock
        .invocationCallOrder[0],
    ).toBeLessThan(
      doors.beginAutonomousSourcingPersonaWritingAttempt.mock
        .invocationCallOrder[0]!,
    );
    const input = agent.writeRolePersonas.mock.calls[0]![0].input;
    expect(input.personas[1]).toMatchObject({
      numbers: { approved: 2, found: 30, rejected: 7, strong: 6 },
      rejectReasons: [
        { clustered: true, code: "wrong_level", count: 4 },
        { clustered: false, code: "job_hopper", count: 1 },
        { clustered: false, code: "location", count: 1 },
      ],
      ref: "p2",
    });
  });

  it("gives the repair turn the same numbers and reasons as the first attempt", async () => {
    const { agent, dependencies, doors } = harness();
    doors.loadAutonomousSourcingPersonaRunFeedback.mockResolvedValue({
      feedback: feedbackOf(),
      outcome: "loaded",
    });
    agent.writeRolePersonas.mockResolvedValueOnce(
      succeeded(
        answerOf([newPersona("Bad", { currentEmployers: ["t99"] })], ["p2"]),
      ),
    );
    await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
      runId: id(20),
    });
    doors.beginAutonomousSourcingPersonaWritingAttempt.mockResolvedValueOnce(
      admitted({
        attemptNumber: 2,
        repair: { previousAnswer: null, refusals: [] },
      }),
    );
    await runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
      runId: id(20),
    });
    expect(agent.writeRolePersonas).toHaveBeenCalledTimes(2);
    expect(agent.writeRolePersonas.mock.calls[1]![0].input.personas).toEqual(
      agent.writeRolePersonas.mock.calls[0]![0].input.personas,
    );
    expect(
      doors.loadAutonomousSourcingPersonaRunFeedback,
    ).toHaveBeenCalledTimes(2);
  });

  it("leaves the reasons empty and reports no feedback for a run no upkeep asked for", async () => {
    const { agent, dependencies } = harness();
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result.feedbackLoaded).toBe(false);
    const input = agent.writeRolePersonas.mock.calls[0]![0].input;
    expect(
      input.personas.map(
        (persona: { rejectReasons: unknown }) => persona.rejectReasons,
      ),
    ).toEqual([[], [], []]);
    expect(input.personas[1]?.numbers).toMatchObject({ found: 12, strong: 3 });
  });

  it("reads a feedback door that cannot find the run as none", async () => {
    const { dependencies, doors } = harness();
    doors.loadAutonomousSourcingPersonaRunFeedback.mockResolvedValue({
      outcome: "not_found",
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    expect(result).toMatchObject({
      feedbackLoaded: false,
      outcome: "completed",
    });
  });

  it("writes no AI run when the feedback door throws", async () => {
    const { agent, dependencies, doors } = harness();
    doors.loadAutonomousSourcingPersonaRunFeedback.mockRejectedValue(
      new Error("database unavailable"),
    );
    await expect(
      runAutonomousSourcingPersonaWritingAttemptStep(dependencies, {
        runId: id(20),
      }),
    ).rejects.toThrow("database unavailable");
    expect(
      doors.beginAutonomousSourcingPersonaWritingAttempt,
    ).not.toHaveBeenCalled();
    expect(agent.writeRolePersonas).not.toHaveBeenCalled();
  });

  it("carries no number, reason or text of the feedback in the step's result", async () => {
    const { dependencies, doors } = harness();
    doors.loadAutonomousSourcingPersonaRunFeedback.mockResolvedValue({
      feedback: feedbackOf(),
      outcome: "loaded",
    });
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      dependencies,
      { runId: id(20) },
    );
    const json = JSON.stringify(result);
    expect(json).not.toContain("wrong_level");
    expect(json).not.toContain("rejectReasons");
    expect(json).not.toContain(id(900));
    expect(json).not.toContain("Platform engineers");
  });
});
