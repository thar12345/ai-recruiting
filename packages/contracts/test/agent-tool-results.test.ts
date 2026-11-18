import { describe, expect, it } from "vitest";

import {
  emptySourcingBrief,
  isToolResultKind,
  sourcingSearchProposalDataSchema,
  toolRefusalCodes,
  toolResultDataSchemas,
  toolResultKinds,
  toolResultSchemas,
} from "../src/index.js";

const guid = "00000000-0000-4000-8000-000000000001";
const company = { companyId: guid, name: "Northwind", slug: "northwind" };

const samples = {
  conversation_focus: {
    companyId: guid,
    companyName: "Northwind",
    roleId: guid,
    roleTitle: "Staff Engineer",
  },
  conversation_title: { applied: true, title: "Northwind staff engineer" },
  company_detail: {
    companyId: guid,
    logoVersion: null,
    name: "Northwind",
    primaryDomain: null,
    roleCounts: { active: 1, archived: 0, draft: 2 },
    slug: "northwind",
  },
  company_brain: {
    company,
    contentState: "partial",
    itemCount: 2,
    items: [
      { section: "what_they_do", text: "Builds payments tools." },
      { section: "competitor", text: "Competes with Fabrikam Synthetic." },
    ],
    research: "idle",
    section: null,
    sections: [
      { coverage: "supported", itemCount: 1, section: "what_they_do" },
      { coverage: "supported", itemCount: 1, section: "competitor" },
      { coverage: "unknown", itemCount: 0, section: "selling_point" },
    ],
    truncated: false,
    versionNumber: 1,
  },
  company_list: {
    companies: [
      {
        companyId: guid,
        logoVersion: "3",
        name: "Northwind",
        primaryDomain: "northwind.example.test",
        slug: "northwind",
      },
    ],
  },
  member_identity: {
    displayName: null,
    focus: { companyId: null, roleId: null },
    memberId: guid,
  },
  sourcing_run_proposal: {
    companyName: "Northwind",
    costCapMicroUsd: 2_500_000,
    expiresAt: "2026-11-13T10:30:00.000Z",
    proposalId: guid,
    requestedMatchCount: 50,
    roleId: guid,
    roleTitle: "Staff Engineer",
    thread: { number: 2, title: null },
    versionNumber: 3,
  },
  role_detail: {
    company,
    roleId: guid,
    setup: {
      hiringManagerConfigured: false,
      jobDescription: null,
      schedulingConfigured: false,
      slackChannelConfigured: true,
      weeklyApprovalTarget: 5,
    },
    status: "active",
    title: "Staff Engineer",
  },
  candidate_profile: {
    band: "near_miss",
    candidateId: guid,
    currentCompanyName: "Northwind",
    currentTitle: "Staff Engineer",
    fullName: "Ada Lovelace",
    headline: null,
    location: null,
    monthsInCurrentRole: 19,
    packId: guid,
    personId: guid,
    requirements: [
      {
        explanation: "Built the ledger.",
        id: "payments",
        label: "Payments depth",
        protected: false,
        verdict: "short",
      },
    ],
    roleId: guid,
    threadId: guid,
    yearsOfExperience: 11,
  },
  role_brief: {
    company,
    companyBrain: {
      itemCount: 1,
      items: [{ section: "what_they_do", text: "Builds payments tools" }],
      truncated: false,
      versionNumber: 1,
    },
    jobDescription: {
      characterCount: 11,
      sourceKind: "url",
      text: "Staff role.",
      truncated: false,
    },
    part: null,
    roleBrain: {
      itemCount: 1,
      items: [{ section: "must_have", text: "Owns payments" }],
      state: "approved",
      truncated: false,
      versionNumber: 2,
    },
    roleId: guid,
    status: "active",
    title: "Staff Engineer",
  },
  sourcing_pack: {
    createdAt: "2026-11-01T10:00:00.000Z",
    matchCandidates: [
      {
        band: "match",
        candidateId: guid,
        initials: "AL",
        personId: guid,
        verdicts: ["met", "not_confirmed"],
      },
    ],
    matches: 1,
    nearMissCandidates: [],
    nearMisses: 0,
    packId: guid,
    requirements: [
      { id: "held-the-role", label: "Held the role", protected: false },
      { id: "early-career", label: "Early career", protected: true },
    ],
    roleId: guid,
    runNumber: 3,
    status: "completed",
    threadId: guid,
    threadNumber: 2,
  },
  sourcing_pack_list: {
    packs: [
      {
        createdAt: "2026-11-01T10:00:00.000Z",
        matches: 2,
        nearMisses: 1,
        packId: guid,
        readable: true,
        runNumber: 3,
        source: "exa_search",
        status: "evaluating",
        threadId: guid,
        threadNumber: 2,
      },
    ],
    roleId: guid,
    total: 1,
  },
  role_choice: {
    company,
    roles: [
      { roleId: guid, status: "draft", title: "Payments Engineer" },
      { roleId: guid, status: "paused", title: "Staff Engineer" },
    ],
    total: 2,
  },
  role_draft: {
    company,
    focus: { companyId: guid, roleId: guid },
    focusMoved: true,
    jobDescription: { sourceKind: "url", versionId: guid },
    roleId: guid,
    status: "draft",
    title: "Payments Engineer",
  },
  company_lookup_results: {
    companies: [
      {
        description: "Builds payments tools for finance teams.",
        foundedYear: 2018,
        fundingTotalUsd: 4_700_000_000,
        headcount: 1_200,
        headquarters: { city: "Austin", country: "United States" },
        latestRound: {
          amountUsd: 300_000_000,
          date: "2025-03",
          name: "Series D",
        },
        name: "Northwind Synthetic",
        providerCompanyId: "northwind-synthetic",
      },
    ],
    droppedCount: 1,
    query: "payments infrastructure startups in Austin",
  },
  sourcing_question: {
    itemKey: "target_companies",
    progress: { aboutTotal: 6, questionNumber: 1 },
    required: true,
    roleId: guid,
    skippable: false,
    suggestions: [
      { label: "Northwind Synthetic", providerCompanyId: "northwind" },
    ],
    toolCallId: guid,
    versionNumber: 1,
    whyAsking: "Your search needs named employers to look at first.",
  },
  sourcing_run_verdicts: {
    countedPeople: 12,
    countsAreSample: false,
    hiddenCount: 12,
    packId: guid,
    protectedRequirementCount: 1,
    requirements: [
      {
        id: "payments-infra",
        label: "Worked on payments infrastructure",
        met: 1,
        notEnoughEvidence: 2,
        notMet: 8,
        partly: 1,
      },
    ],
    roleId: guid,
    runNumber: 3,
  },
  sourcing_brief: {
    brief: emptySourcingBrief(null),
    briefId: null,
    progress: { aboutTotal: 6, questionNumber: 1 },
    readiness: {
      blockers: ["question_waiting"],
      openItems: [
        "target_companies",
        "company_type",
        "excluded_companies",
        "location",
        "seniority",
      ],
      ready: false,
    },
    roleId: guid,
    source: null,
    versionNumber: 0,
  },
  sourcing_search_proposal: {
    companyName: "Northwind",
    costCapMicroUsd: 2_500_000,
    expiresAt: "2026-11-13T10:30:00.000Z",
    proposalId: guid,
    prompt: {
      additions: [
        { end: 36, source: "inferred", start: 22 },
        { end: 64, source: "role_brain", start: 38 },
      ],
      promptText:
        "Senior engineers building payments platforms, who have shipped to banks.",
    },
    requestedMatchCount: 50,
    roleId: guid,
    roleTitle: "Staff Engineer",
  },
  sourcing_find_more_proposal: {
    briefVersionNumber: 4,
    companyName: "Northwind",
    costCapMicroUsd: 2_500_000,
    expiresAt: "2026-11-13T10:30:00.000Z",
    pack: {
      matches: 12,
      nearMisses: 8,
      packId: guid,
      runNumber: 3,
      threadNumber: 2,
    },
    proposalId: guid,
    requestedMatchCount: 50,
    roleId: guid,
    roleTitle: "Staff Engineer",
  },
  sourcing_feedback: {
    brainReasons: [
      {
        counts: { agentBatch: 0, oneByOne: 2 },
        itemId: guid,
        text: "Agencies",
      },
    ],
    customCounts: { agentBatch: 0, oneByOne: 1 },
    decided: {
      approved: { agentBatch: 0, oneByOne: 4 },
      rejected: { agentBatch: 3, oneByOne: 5 },
    },
    packId: guid,
    roleId: guid,
    runCount: 2,
    standardReasons: [
      {
        briefItem: "seniority",
        code: "too_senior",
        counts: { agentBatch: 3, oneByOne: 2 },
        direction: "lower",
      },
    ],
  },
  candidate_decision_proposal: {
    companyName: "Northwind",
    decision: "reject",
    expiresAt: "2026-11-13T10:30:00.000Z",
    items: [
      {
        band: "near_miss",
        currentCompanyName: "Synthetic Bank",
        currentTitle: "Vice President",
        fullName: "Alex Example",
        key: "00000000-0000-4000-8000-0000000000a1",
        personId: guid,
        resultId: guid,
        shortOn: ["Payments depth"],
      },
    ],
    leftOut: { alreadyDecided: 1, notReviewable: 0, suppressed: 2 },
    packId: guid,
    proposalId: guid,
    reasonCodes: ["wrong_industry"],
    roleId: guid,
    roleTitle: "Staff Engineer",
    runNumber: 2,
    truncated: false,
  },
  role_activation_proposal: {
    companyName: "Northwind",
    expiresAt: "2026-11-13T10:30:00.000Z",
    proposalId: guid,
    roleId: guid,
    roleTitle: "Staff Engineer",
    timeZone: "America/Toronto",
    timeZoneSource: "role",
  },
  role_archive_proposal: {
    companyName: "Northwind",
    expiresAt: "2026-11-13T10:30:00.000Z",
    proposalId: guid,
    roleId: guid,
    roleStatus: "active",
    roleTitle: "Staff Engineer",
  },
  company_create_proposal: {
    expiresAt: "2026-11-13T10:30:00.000Z",
    name: "Warp Synthetic",
    primaryDomain: "warp-synthetic.test",
    proposalId: guid,
    trainingUse: "denied",
  },
  role_transcript_request: {
    company,
    mode: "extract",
    roleBrainState: "absent",
    roleId: guid,
    title: "Staff Engineer",
  },
  role_list: {
    company: null,
    counts: { active: 1, archived: 0, draft: 0 },
    roles: [
      {
        assignee: null,
        company,
        health: null,
        roleId: guid,
        status: "paused",
        title: "Staff Engineer",
      },
    ],
    status: "active",
  },
} as const satisfies Record<(typeof toolResultKinds)[number], unknown>;

const legacySearchProposal = {
  brief: {
    education: null,
    educationRequired: false,
    excludedCompanies: {
      any: true,
      description: null,
      names: [],
      quantifier: "any",
      total: 0,
    },
    location: {
      any: false,
      countryCodes: ["US"],
      places: [],
      relocationOk: null,
      workMode: "remote",
    },
    mustHaves: ["Has sold to banks"],
    seniority: {
      any: false,
      leadsTeam: null,
      levels: ["senior"],
      maxYears: 8,
      minYears: 5,
    },
    targetCompanies: {
      any: false,
      description: null,
      names: ["Northwind Synthetic", "Globex"],
      quantifier: "current",
      total: 5,
    },
    versionNumber: 4,
  },
  companyName: "Northwind",
  costCapMicroUsd: 2_500_000,
  expiresAt: "2026-11-13T10:30:00.000Z",
  proposalId: guid,
  requestedMatchCount: 50,
  roleId: guid,
  roleTitle: "Staff Engineer",
  searches: [
    { numResults: 50, query: "staff engineers building payments systems" },
  ],
};

describe("tool result kinds", () => {
  it("is a frozen list of unique lowercase tokens", () => {
    expect(Object.isFrozen(toolResultKinds)).toBe(true);
    expect(new Set(toolResultKinds).size).toBe(toolResultKinds.length);
    for (const kind of toolResultKinds) {
      expect(kind).toMatch(/^[a-z][a-z0-9_]*$/u);
    }
  });

  it("narrows a string to a kind only when it is registered", () => {
    expect(isToolResultKind("role_list")).toBe(true);
    expect(isToolResultKind("sourcing_run")).toBe(false);
    expect(isToolResultKind("toString")).toBe(false);
  });
});

describe("tool refusal codes", () => {
  it("is a frozen list of unique lowercase tokens", () => {
    expect(Object.isFrozen(toolRefusalCodes)).toBe(true);
    expect(new Set(toolRefusalCodes).size).toBe(toolRefusalCodes.length);
    for (const code of toolRefusalCodes) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/u);
    }
  });
});

describe("tool result data schemas", () => {
  it("has exactly one frozen schema for every kind", () => {
    expect(Object.isFrozen(toolResultDataSchemas)).toBe(true);
    expect(Object.keys(toolResultDataSchemas).toSorted()).toEqual(
      [...toolResultKinds].toSorted(),
    );
  });

  it.each(toolResultKinds)(
    "parses a sample %s and refuses an extra key",
    (kind) => {
      const sample = samples[kind];

      expect(toolResultDataSchemas[kind].safeParse(sample).success).toBe(true);
      expect(
        toolResultDataSchemas[kind].safeParse({ ...sample, extra: true })
          .success,
      ).toBe(false);
    },
  );

  it("accepts a focus that names a Company only, and one that names nothing", () => {
    for (const focus of [
      { ...samples.conversation_focus, roleId: null, roleTitle: null },
      {
        companyId: null,
        companyName: null,
        roleId: null,
        roleTitle: null,
      },
    ]) {
      expect(
        toolResultDataSchemas.conversation_focus.safeParse(focus).success,
      ).toBe(true);
    }
  });

  it("refuses a focus with a malformed id and a title that is empty or missing", () => {
    expect(
      toolResultDataSchemas.conversation_focus.safeParse({
        ...samples.conversation_focus,
        roleId: "not-an-id",
      }).success,
    ).toBe(false);
    expect(
      toolResultDataSchemas.conversation_title.safeParse({
        applied: false,
        title: "",
      }).success,
    ).toBe(false);
    expect(
      toolResultDataSchemas.conversation_title.safeParse({ applied: true })
        .success,
    ).toBe(false);
  });

  it("refuses a sourcing proposal with an unreadable expiry, an unknown key or a bad number", () => {
    const proposal = toolResultDataSchemas.sourcing_run_proposal;
    expect(proposal.safeParse(samples.sourcing_run_proposal).success).toBe(
      true,
    );
    for (const changed of [
      { expiresAt: "tomorrow" },
      { versionNumber: 0 },
      { requestedMatchCount: 0 },
      { costCapMicroUsd: -1 },
      { roleId: "not-an-id" },
      { thread: { number: 0, title: null } },
      { thread: { number: 1 } },
      { cost: "free" },
    ])
      expect(
        proposal.safeParse({ ...samples.sourcing_run_proposal, ...changed })
          .success,
      ).toBe(false);
  });

  it("bounds a Company proposal: a name, a domain or none, and a decided training use", () => {
    const proposal = toolResultDataSchemas.company_create_proposal;
    const sample = samples.company_create_proposal;
    const parse = (value: unknown) => proposal.safeParse(value).success;
    expect(parse(sample)).toBe(true);
    expect(parse({ ...sample, primaryDomain: null })).toBe(true);
    expect(parse({ ...sample, trainingUse: "allowed" })).toBe(true);
    expect(parse({ ...sample, trainingUse: "unknown" })).toBe(false);
    expect(parse({ ...sample, name: "" })).toBe(false);
    expect(parse({ ...sample, name: "n".repeat(201) })).toBe(false);
    expect(parse({ ...sample, primaryDomain: "d".repeat(254) })).toBe(false);
    expect(parse({ ...sample, extra: 1 })).toBe(false);
  });

  it("describes a transcript request without a transcript: the Role, its Company and what submitting does", () => {
    const request = toolResultDataSchemas.role_transcript_request;
    const sample = samples.role_transcript_request;
    const parse = (value: unknown) => request.safeParse(value).success;
    expect(parse(sample)).toBe(true);
    expect(
      parse({ ...sample, mode: "refine", roleBrainState: "approved" }),
    ).toBe(true);
    expect(parse({ ...sample, mode: "replace" })).toBe(false);
    expect(parse({ ...sample, roleBrainState: "unknown" })).toBe(false);
    expect(parse({ ...sample, transcriptText: "Manager: hello" })).toBe(false);
    expect(parse({ ...sample, roleId: "not-a-guid" })).toBe(false);
  });

  it("bounds a decision proposal: its people, its reason and its size", () => {
    const proposal = toolResultDataSchemas.candidate_decision_proposal;
    const sample = samples.candidate_decision_proposal;
    const parse = (value: unknown) => proposal.safeParse(value).success;
    const [item] = sample.items;
    expect(parse(sample)).toBe(true);
    expect(parse({ ...sample, items: [] })).toBe(false);
    expect(parse({ ...sample, truncated: true })).toBe(true);
    expect(
      parse(
        Object.fromEntries(
          Object.entries(sample).filter(([key]) => key !== "truncated"),
        ),
      ),
    ).toBe(false);
    expect(parse({ ...sample, truncated: "yes" })).toBe(false);
    expect(
      parse({
        ...sample,
        items: Array.from({ length: 50 }, (_, index) => ({
          ...item,
          key: `item-${String(index)}`,
        })),
      }),
    ).toBe(true);
    expect(
      parse({
        ...sample,
        items: Array.from({ length: 51 }, (_, index) => ({
          ...item,
          key: `item-${String(index)}`,
        })),
      }),
    ).toBe(false);
    expect(parse({ ...sample, reasonCodes: [] })).toBe(false);
    expect(parse({ ...sample, reasonCodes: ["other"] })).toBe(false);
    expect(parse({ ...sample, reasonCodes: ["made_up"] })).toBe(false);
    expect(
      parse({
        ...sample,
        decision: "approve",
        reasonCodes: ["strong_trajectory", "exact_skill_match"],
      }),
    ).toBe(true);
    expect(parse({ ...sample, decision: "skip" })).toBe(false);
    expect(parse({ ...sample, items: [{ ...item, key: "Not A Key" }] })).toBe(
      false,
    );
    expect(
      parse({ ...sample, items: [{ ...item, fullName: "n".repeat(121) }] }),
    ).toBe(false);
    expect(
      parse({ ...sample, items: [{ ...item, shortOn: Array(9).fill("x") }] }),
    ).toBe(false);
    expect(
      parse({ ...sample, leftOut: { ...sample.leftOut, suppressed: -1 } }),
    ).toBe(false);
    expect(parse({ ...sample, runId: guid })).toBe(false);
    // The widest card a schema allows still fits the 16 KiB the database keeps
    // for a proposal's display and far under the tool result's own limit.
    const widest = {
      ...sample,
      items: Array.from({ length: 50 }, (_, index) => ({
        ...item,
        currentCompanyName: "c".repeat(120),
        currentTitle: "t".repeat(120),
        fullName: "n".repeat(120),
        key: `item-${String(index)}`,
        shortOn: Array(8).fill("s".repeat(60)),
      })),
    };
    expect(parse(widest)).toBe(true);
    expect(JSON.stringify(widest).length).toBeLessThan(262_144);
  });

  it("bounds a search proposal: its prompt, its marked ranges and its size", () => {
    const proposal = toolResultDataSchemas.sourcing_search_proposal;
    const sample = samples.sourcing_search_proposal;
    const parse = (value: unknown) => proposal.safeParse(value).success;
    const withPrompt = (prompt: unknown) => ({ ...sample, prompt });
    const text = sample.prompt.promptText;
    expect(parse(sample)).toBe(true);
    expect(parse(withPrompt({ additions: [], promptText: text }))).toBe(true);
    expect(parse({ ...sample, expiresAt: "tomorrow" })).toBe(false);
    expect(parse({ ...sample, costCapMicroUsd: -1 })).toBe(false);
    expect(parse({ ...sample, extra: true })).toBe(false);
    expect(parse({ ...sample, prompt: undefined })).toBe(false);

    const addition = { end: 10, source: "inferred", start: 2 };
    const tooLong = "a".repeat(1_501);
    expect(
      parse(withPrompt({ additions: [], promptText: "a".repeat(1_500) })),
    ).toBe(true);
    expect(parse(withPrompt({ additions: [], promptText: tooLong }))).toBe(
      false,
    );
    expect(parse(withPrompt({ additions: [], promptText: "" }))).toBe(false);
    expect(parse(withPrompt({ additions: [], promptText: "   " }))).toBe(false);
    expect(
      parse(withPrompt({ additions: [], promptText: text, extra: 1 })),
    ).toBe(false);

    for (const bad of [
      { ...addition, end: 2 },
      { ...addition, start: 11 },
      { ...addition, end: text.length + 1 },
      { ...addition, start: -1 },
      { ...addition, source: "member" },
      { ...addition, source: "agent" },
      { end: 10, start: 2 },
      { ...addition, extra: true },
    ])
      expect(parse(withPrompt({ additions: [bad], promptText: text }))).toBe(
        false,
      );
    // Out of order and overlapping ranges are refused.
    expect(
      parse(
        withPrompt({
          additions: [
            { end: 30, source: "inferred", start: 20 },
            { end: 10, source: "role_brain", start: 2 },
          ],
          promptText: text,
        }),
      ),
    ).toBe(false);
    expect(
      parse(
        withPrompt({
          additions: [
            { end: 12, source: "inferred", start: 2 },
            { end: 20, source: "role_brain", start: 11 },
          ],
          promptText: text,
        }),
      ),
    ).toBe(false);
    // Touching ranges of different sources are fine; fifty ranges are the most.
    const run = "ab".repeat(60);
    const ranges = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        end: index * 2 + 1,
        source: index % 2 === 0 ? "inferred" : "role_brain",
        start: index * 2,
      }));
    expect(parse(withPrompt({ additions: ranges(50), promptText: run }))).toBe(
      true,
    );
    expect(parse(withPrompt({ additions: ranges(51), promptText: run }))).toBe(
      false,
    );
    expect(
      parse(
        withPrompt({
          additions: [
            { end: 5, source: "inferred", start: 0 },
            { end: 9, source: "role_brain", start: 5 },
          ],
          promptText: text,
        }),
      ),
    ).toBe(true);

    // The worst card a schema allows still fits the 16 KiB the database keeps,
    // and the names are the only unbounded text, so they are what the size check catches.
    const widest = {
      ...sample,
      prompt: { additions: ranges(50), promptText: "x".repeat(1_500) },
    };
    expect(parse(widest)).toBe(true);
    expect(parse({ ...widest, companyName: "c".repeat(20_000) })).toBe(false);
  });

  it("still reads a search proposal stored with its brief and search lines", () => {
    const proposal = toolResultDataSchemas.sourcing_search_proposal;
    const parse = (value: unknown) => proposal.safeParse(value).success;
    expect(parse(legacySearchProposal)).toBe(true);
    expect(parse({ ...legacySearchProposal, searches: [] })).toBe(false);
    expect(
      parse({
        ...legacySearchProposal,
        searches: [{ numResults: 101, query: "synthetic engineers" }],
      }),
    ).toBe(false);
    expect(parse({ ...legacySearchProposal, expiresAt: "tomorrow" })).toBe(
      false,
    );
    expect(
      parse({
        ...legacySearchProposal,
        prompt: samples.sourcing_search_proposal.prompt,
      }),
    ).toBe(false);
    expect(
      sourcingSearchProposalDataSchema.safeParse(legacySearchProposal).success,
    ).toBe(false);
  });

  it("holds a pack to one verdict per requirement for every candidate", () => {
    const pack = samples.sourcing_pack;
    const [candidate] = pack.matchCandidates;

    expect(
      toolResultDataSchemas.sourcing_pack.safeParse({
        ...pack,
        matchCandidates: [{ ...candidate, verdicts: ["met"] }],
      }).success,
    ).toBe(false);
    expect(
      toolResultDataSchemas.sourcing_pack.safeParse({
        ...pack,
        nearMissCandidates: [
          {
            ...candidate,
            band: "near_miss",
            verdicts: ["short", "short", "met"],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("bounds a pack, its candidates and every text", () => {
    const pack = samples.sourcing_pack;
    const [candidate] = pack.matchCandidates;
    const parse = (value: unknown) =>
      toolResultDataSchemas.sourcing_pack.safeParse(value).success;

    expect(
      parse({
        ...pack,
        matchCandidates: Array.from({ length: 50 }, () => candidate),
      }),
    ).toBe(true);
    expect(
      parse({
        ...pack,
        matchCandidates: Array.from({ length: 51 }, () => candidate),
      }),
    ).toBe(false);
    expect(parse({ ...pack, status: "cancelled" })).toBe(false);
    expect(parse({ ...pack, createdAt: "yesterday" })).toBe(false);
    expect(
      parse({
        ...pack,
        matchCandidates: [{ ...candidate, verdicts: ["met", "maybe"] }],
      }),
    ).toBe(false);
    expect(
      parse({
        ...pack,
        matchCandidates: [{ ...candidate, initials: "ABCDEFGHI" }],
      }),
    ).toBe(false);
    expect(
      parse({
        ...pack,
        matchCandidates: [{ ...candidate, fullName: "Ada Lovelace" }],
      }),
    ).toBe(false);
    expect(
      parse({
        ...pack,
        requirements: Array.from({ length: 13 }, (_, index) => ({
          id: `r-${String(index)}`,
          label: "R",
          protected: false,
        })),
      }),
    ).toBe(false);
  });

  it("bounds the Role brief's items and job description", () => {
    const brief = samples.role_brief;
    const parse = (value: unknown) =>
      toolResultDataSchemas.role_brief.safeParse(value).success;
    const items = (count: number, text = "x") =>
      Array.from({ length: count }, () => ({ section: "must_have", text }));

    expect(
      parse({ ...brief, roleBrain: { ...brief.roleBrain, items: items(80) } }),
    ).toBe(true);
    expect(
      parse({ ...brief, roleBrain: { ...brief.roleBrain, items: items(81) } }),
    ).toBe(false);
    expect(
      parse({
        ...brief,
        companyBrain: {
          ...brief.companyBrain,
          items: items(1, "x".repeat(601)),
        },
      }),
    ).toBe(false);
    expect(
      parse({
        ...brief,
        jobDescription: { ...brief.jobDescription, text: "x".repeat(8_000) },
      }),
    ).toBe(true);
    expect(
      parse({
        ...brief,
        jobDescription: { ...brief.jobDescription, text: "x".repeat(8_001) },
      }),
    ).toBe(false);
    expect(parse({ ...brief, part: "transcript" })).toBe(false);
    expect(
      parse({ ...brief, roleBrain: { ...brief.roleBrain, state: "stale" } }),
    ).toBe(false);
  });

  it("reads a Role brief item with and without an ordinal", () => {
    const brief = samples.role_brief;
    const parse = (items: unknown) =>
      toolResultDataSchemas.role_brief.safeParse({
        ...brief,
        roleBrain: { ...brief.roleBrain, items },
      }).success;
    expect(parse([{ ordinal: 2, section: "must_have", text: "Owns" }])).toBe(
      true,
    );
    expect(parse([{ section: "must_have", text: "Owns" }])).toBe(true);
    expect(parse([{ ordinal: -1, section: "must_have", text: "Owns" }])).toBe(
      false,
    );
    expect(parse([{ ordinal: 1.5, section: "must_have", text: "Owns" }])).toBe(
      false,
    );
  });

  it("bounds the Company Brain's sections, items and text and keeps sources out", () => {
    const brain = samples.company_brain;
    const parse = (value: unknown) =>
      toolResultDataSchemas.company_brain.safeParse(value).success;
    const items = (count: number, text = "x") =>
      Array.from({ length: count }, () => ({ section: "competitor", text }));

    expect(parse({ ...brain, itemCount: 90, items: items(90) })).toBe(true);
    expect(parse({ ...brain, itemCount: 90, items: items(91) })).toBe(false);
    expect(parse({ ...brain, itemCount: 91 })).toBe(false);
    expect(parse({ ...brain, items: items(1, "x".repeat(600)) })).toBe(true);
    expect(parse({ ...brain, items: items(1, "x".repeat(601)) })).toBe(false);
    expect(
      parse({
        ...brain,
        items: [{ section: "competitor", text: "x", url: "https://a.test" }],
      }),
    ).toBe(false);
    expect(
      parse({
        ...brain,
        sections: [
          { coverage: "supported", itemCount: 11, section: "competitor" },
        ],
      }),
    ).toBe(false);
    expect(parse({ ...brain, section: "talent_source" })).toBe(true);
    expect(parse({ ...brain, section: "founders" })).toBe(false);
    expect(parse({ ...brain, contentState: "unavailable" })).toBe(false);
    expect(parse({ ...brain, research: "unavailable" })).toBe(false);
  });

  it("holds a profile to the words and numbers the card draws", () => {
    const profile = samples.candidate_profile;
    const parse = (value: unknown) =>
      toolResultDataSchemas.candidate_profile.safeParse(value).success;

    expect(parse({ ...profile, estimatedAge: 34 })).toBe(false);
    expect(parse({ ...profile, yearsOfExperience: -1 })).toBe(false);
    expect(parse({ ...profile, fullName: "" })).toBe(false);
    expect(
      parse({
        ...profile,
        requirements: [{ ...profile.requirements[0], verdict: "pass" }],
      }),
    ).toBe(false);
    expect(
      parse({
        ...profile,
        requirements: [
          { ...profile.requirements[0], explanation: "x".repeat(401) },
        ],
      }),
    ).toBe(false);
  });

  it("bounds the Role choice and refuses a status outside the lifecycle", () => {
    const choice = samples.role_choice;
    const parse = (value: unknown) =>
      toolResultDataSchemas.role_choice.safeParse(value).success;
    const [row] = choice.roles;

    expect(
      parse({ ...choice, roles: Array.from({ length: 50 }, () => row) }),
    ).toBe(true);
    expect(
      parse({ ...choice, roles: Array.from({ length: 51 }, () => row) }),
    ).toBe(false);
    expect(parse({ ...choice, roles: [{ ...row, status: "archived!" }] })).toBe(
      false,
    );
    expect(parse({ ...choice, roles: [{ ...row, assignee: null }] })).toBe(
      false,
    );
    expect(parse({ ...choice, total: -1 })).toBe(false);
  });

  it("holds a created draft to a draft status and a readable job description source", () => {
    const draft = samples.role_draft;
    const parse = (value: unknown) =>
      toolResultDataSchemas.role_draft.safeParse(value).success;

    expect(
      parse({
        ...draft,
        focus: { companyId: null, roleId: null },
        focusMoved: false,
        jobDescription: { sourceKind: "pasted_text", versionId: null },
      }),
    ).toBe(true);
    expect(parse({ ...draft, status: "active" })).toBe(false);
    expect(
      parse({
        ...draft,
        jobDescription: { sourceKind: "uploaded_file", versionId: guid },
      }),
    ).toBe(false);
    expect(
      parse({
        ...draft,
        jobDescription: { ...draft.jobDescription, text: "Pay band" },
      }),
    ).toBe(false);
    expect(parse({ ...draft, roleId: "not-an-id" })).toBe(false);
    expect(parse({ ...draft, focusMoved: "yes" })).toBe(false);
  });

  it("refuses a status outside the Role lifecycle", () => {
    expect(
      toolResultDataSchemas.role_detail.safeParse({
        ...samples.role_detail,
        status: "deleted",
      }).success,
    ).toBe(false);
  });
});

describe("tool result envelope schemas", () => {
  const resource = {
    currentLockVersion: null,
    expectedLockVersion: "6",
    resourceId: guid,
    resourceType: "candidate",
  };

  it("has exactly one frozen schema for every kind", () => {
    expect(Object.isFrozen(toolResultSchemas)).toBe(true);
    expect(Object.keys(toolResultSchemas).toSorted()).toEqual(
      [...toolResultKinds].toSorted(),
    );
  });

  it.each(toolResultKinds)("parses every status of a %s result", (kind) => {
    const schema = toolResultSchemas[kind];
    const data = samples[kind];

    for (const result of [
      { data, replayed: false, status: "ok" },
      { data, proposalId: guid, status: "proposed" },
      { reason: "stale_version", resource, status: "conflict" },
      { code: "not_found", reason: "role_not_found", status: "refused" },
      { reason: "database_down", retryable: true, status: "unavailable" },
    ]) {
      expect(schema.safeParse(result).success, result.status).toBe(true);
    }
  });

  it.each(toolResultKinds)("refuses a %s result it does not know", (kind) => {
    const schema = toolResultSchemas[kind];
    const data = samples[kind];

    for (const result of [
      { data, replayed: false, status: "queued" },
      { data, replayed: false },
      { code: "teapot", reason: "x", status: "refused" },
      { code: "not_found", reason: 1, status: "refused" },
      {
        reason: "lock_conflict",
        resource: { ...resource, resourceId: 1 },
        status: "conflict",
      },
      { reason: "other", resource, status: "conflict" },
      { reason: "x", retryable: "yes", status: "unavailable" },
      { data, extra: true, replayed: false, status: "ok" },
      { data: { ...data, extra: true }, replayed: false, status: "ok" },
      null,
      "ok",
    ]) {
      expect(schema.safeParse(result).success).toBe(false);
    }
  });

  it("keeps an unknown conflict resource type, which readers word generically", () => {
    expect(
      toolResultSchemas.role_detail.safeParse({
        reason: "lock_conflict",
        resource: { ...resource, resourceType: "something_new" },
        status: "conflict",
      }).success,
    ).toBe(true);
  });
});

describe("the sourcing_brief result", () => {
  const schema = toolResultDataSchemas.sourcing_brief;

  it("reads a readiness in the new and in the stored legacy shape", () => {
    const parse = (readiness: unknown) =>
      schema.safeParse({ ...samples.sourcing_brief, readiness }).success;
    expect(parse({ blockers: [], openItems: [], ready: true })).toBe(true);
    expect(parse({ ready: true })).toBe(true);
    expect(
      parse({ openRequiredItems: ["target_companies"], ready: false }),
    ).toBe(true);
    expect(parse({ blockers: ["role_brain_not_approved"], ready: false })).toBe(
      true,
    );
    expect(parse({ blockers: ["salary"], ready: false })).toBe(false);
    expect(parse({ openItems: ["salary"], ready: false })).toBe(false);
    expect(parse({ ready: false, surprise: true })).toBe(false);
  });

  it("refuses a brief of an unknown version and a readiness that names no item", () => {
    expect(
      schema.safeParse({
        ...samples.sourcing_brief,
        brief: { ...samples.sourcing_brief.brief, schemaVersion: 3 },
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...samples.sourcing_brief,
        readiness: { openRequiredItems: ["salary"], ready: false },
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({ ...samples.sourcing_brief, source: "system" }).success,
    ).toBe(false);
  });
});

describe("the sourcing_brief result of a stored version 1 brief", () => {
  const schema = toolResultDataSchemas.sourcing_brief;

  it("reads a version 1 brief as version 2 with the same answers", () => {
    const answer = {
      any: false,
      countryCodes: ["US"],
      places: [],
      relocationOk: null,
      workMode: "remote",
    };
    const open = { answer: null, source: null, status: "open" };
    const v1 = {
      items: {
        compensation: open,
        education: { ...open, requiredBecause: null },
        excluded_companies: open,
        location: { answer, source: "member", status: "answered" },
        must_haves: open,
        seniority: { answer: null, source: "member", status: "skipped" },
        target_companies: open,
      },
      pendingQuestion: { itemKey: "location", toolCallId: guid, turnId: guid },
      roleBrainVersionId: null,
      schemaVersion: 1,
    };
    const parsed = schema.parse({ ...samples.sourcing_brief, brief: v1 });
    expect(parsed.brief.schemaVersion).toBe(2);
    expect(parsed.brief.items.location.answer).toEqual(answer);
    expect(parsed.brief.items.seniority).toMatchObject({
      skipReason: "no_preference",
      status: "skipped",
    });
    expect(parsed.brief.pendingQuestion).toEqual({
      itemKey: "location",
      kind: "item",
      toolCallId: guid,
      turnId: guid,
    });
  });
});

describe("the sourcing_question result", () => {
  const schema = toolResultDataSchemas.sourcing_question;
  const card = {
    kind: "card",
    questions: [
      {
        itemKey: "company_type",
        kind: "choice",
        options: [
          {
            answer: {
              any: false,
              description: null,
              fundingStages: ["series_b"],
              highGrowth: null,
              industries: ["Fintech"],
              minTotalRaisedUsd: null,
            },
            label: "Fintech, Series B+",
            recommended: true,
          },
        ],
        recommendedFrom: { source: "job_description" },
        required: false,
        text: "What kind of companies?",
      },
    ],
    roleId: guid,
    toolCallId: guid,
    versionNumber: 2,
  };

  it("reads the one-item form and the card form", () => {
    expect(schema.safeParse(samples.sourcing_question).success).toBe(true);
    expect(schema.safeParse(card).success).toBe(true);
  });

  it("refuses a card without a question, with a stray key, or with a question missing `required`", () => {
    expect(schema.safeParse({ ...card, questions: [] }).success).toBe(false);
    expect(schema.safeParse({ ...card, extra: true }).success).toBe(false);
    const unrequired = { ...card.questions[0], required: undefined };
    expect(schema.safeParse({ ...card, questions: [unrequired] }).success).toBe(
      false,
    );
    expect(
      schema.safeParse({
        ...card,
        questions: [
          {
            ...card.questions[0],
            options: [
              ...(card.questions[0]?.options ?? []),
              { ...card.questions[0]?.options[0], label: "Another" },
            ],
          },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("the sourcing_brief change", () => {
  const schema = toolResultDataSchemas.sourcing_brief;
  const answered = <A>(answer: A) => ({
    answer,
    source: "member" as const,
    status: "answered" as const,
  });
  const levels = (levelNames: readonly string[]) =>
    answered({
      any: false,
      leadsTeam: null,
      levels: levelNames,
      maxYears: null,
      minYears: null,
    });
  const change = {
    fromVersion: 3,
    items: [
      {
        after: levels(["mid"]),
        before: levels(["senior"]),
        direction: "lower",
        item: "seniority",
      },
    ],
    toVersion: 4,
  };

  it("reads a result stored before the change existed, and one that carries it", () => {
    expect(schema.safeParse(samples.sourcing_brief).success).toBe(true);
    expect(
      schema.safeParse({ ...samples.sourcing_brief, change }).success,
    ).toBe(true);
  });

  it("reads version 1 items of a stored change as version 2 items, and takes version 2 items as they are", () => {
    const parsed = schema.parse({ ...samples.sourcing_brief, change });
    expect(parsed.change?.items[0]?.after).toMatchObject({
      citations: [],
      skipReason: null,
      status: "answered",
    });
    const v2 = (item: Record<string, unknown>) => ({
      ...item,
      citations: [],
      skipReason: null,
    });
    const current = {
      ...change,
      items: [
        {
          ...change.items[0],
          after: v2(levels(["mid"])),
          before: v2(levels(["senior"])),
        },
      ],
    };
    expect(
      schema.safeParse({ ...samples.sourcing_brief, change: current }).success,
    ).toBe(true);
    const mixed = {
      ...current,
      items: [{ ...current.items[0], before: levels(["senior"]) }],
    };
    expect(
      schema.safeParse({ ...samples.sourcing_brief, change: mixed }).success,
    ).toBe(true);
  });

  it("refuses a change that is empty, backwards, unknown or holds a different item's answer", () => {
    const parse = (value: unknown) =>
      schema.safeParse({ ...samples.sourcing_brief, change: value }).success;
    expect(parse({ ...change, items: [] })).toBe(false);
    expect(parse({ ...change, fromVersion: 4, toVersion: 4 })).toBe(false);
    expect(parse({ ...change, extra: true })).toBe(false);
    expect(
      parse({
        ...change,
        items: [{ ...change.items[0], item: "location" }],
      }),
    ).toBe(false);
    expect(
      parse({
        ...change,
        items: [{ ...change.items[0], direction: "sideways" }],
      }),
    ).toBe(false);
    expect(
      parse({
        ...change,
        items: [{ ...change.items[0], extra: true }],
      }),
    ).toBe(false);
  });
});

describe("the sourcing_find_more_proposal result", () => {
  const schema = toolResultDataSchemas.sourcing_find_more_proposal;
  const sample = samples.sourcing_find_more_proposal;

  it("refuses an unreadable expiry, an empty pack, a bad count and an unknown key", () => {
    for (const changed of [
      { expiresAt: "tomorrow" },
      { briefVersionNumber: 0 },
      { requestedMatchCount: 0 },
      { costCapMicroUsd: -1 },
      { pack: { ...sample.pack, runNumber: 0 } },
      { pack: { ...sample.pack, matches: -1 } },
      { pack: { ...sample.pack, extra: true } },
      { pack: { packId: guid } },
    ]) {
      expect(schema.safeParse({ ...sample, ...changed }).success).toBe(false);
    }
  });
});

describe("the role_activation_proposal result", () => {
  const schema = toolResultDataSchemas.role_activation_proposal;
  const sample = samples.role_activation_proposal;

  it("refuses an unreadable expiry, an empty or long zone, an unknown source and an unknown key", () => {
    for (const changed of [
      { expiresAt: "tomorrow" },
      { timeZone: "" },
      { timeZone: "x".repeat(256) },
      { timeZoneSource: "agent" },
      { roleId: "not-a-guid" },
      { extra: true },
    ]) {
      expect(schema.safeParse({ ...sample, ...changed }).success).toBe(false);
    }
    expect(
      schema.safeParse({ ...sample, timeZoneSource: "member" }).success,
    ).toBe(true);
  });
});

describe("the role_archive_proposal result", () => {
  const schema = toolResultDataSchemas.role_archive_proposal;
  const sample = samples.role_archive_proposal;

  it("accepts a Role that can still be archived and refuses one that cannot", () => {
    for (const roleStatus of ["draft", "active", "paused"]) {
      expect(schema.safeParse({ ...sample, roleStatus }).success).toBe(true);
    }
    for (const changed of [
      { roleStatus: "archived" },
      { expiresAt: "tomorrow" },
      { proposalId: "not-a-guid" },
      { extra: true },
    ]) {
      expect(schema.safeParse({ ...sample, ...changed }).success).toBe(false);
    }
  });
});

describe("the sourcing_feedback result", () => {
  const schema = toolResultDataSchemas.sourcing_feedback;
  const sample = samples.sourcing_feedback;

  it("reports bulk decisions apart from one-by-one decisions, in every count", () => {
    expect(schema.safeParse(sample).success).toBe(true);
    for (const counts of [
      { oneByOne: 1 },
      { agentBatch: 1 },
      { agentBatch: -1, oneByOne: 0 },
      { agentBatch: 0, oneByOne: 0, other: 1 },
    ]) {
      expect(
        schema.safeParse({ ...sample, customCounts: counts }).success,
      ).toBe(false);
    }
  });

  it("carries no free text: a reason is a standard code, a Brain item or a count", () => {
    for (const changed of [
      { customCounts: { agentBatch: 0, oneByOne: 1, text: "too loud" } },
      {
        standardReasons: [{ ...sample.standardReasons[0], code: "too_loud" }],
      },
      {
        standardReasons: [{ ...sample.standardReasons[0], note: "x" }],
      },
      {
        brainReasons: [{ ...sample.brainReasons[0], text: "x".repeat(201) }],
      },
      { brainReasons: [{ ...sample.brainReasons[0], text: "" }] },
      {
        brainReasons: Array.from({ length: 11 }, () => sample.brainReasons[0]),
      },
      { runCount: 0 },
    ]) {
      expect(schema.safeParse({ ...sample, ...changed }).success).toBe(false);
    }
  });
});
