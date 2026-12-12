import {
  emptySourcingBrief,
  sourcingBriefPendingQuestionSchema,
  sourcingBriefV2Schema,
  type SourcingBrief,
} from "@provena/contracts";
import { describe, expect, it, vi } from "vitest";

import {
  applyMemberBriefAnswer,
  loadSourcingBrief,
  saveSourcingBrief,
  sourcingBriefChanges,
  type AgentRoleBriefOutcome,
  type LoadAgentConversationGroundedCompaniesOutcome,
  type LoadAgentSourcingBriefOutcome,
  type SaveAgentSourcingBriefOutcome,
  type SaveSourcingBriefCommand,
  type SourcingBriefPort,
} from "../src/index.ts";
import type { AgentRoleBriefPort } from "../src/agent-role-brief.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const brainVersionId = id(50);

type Items = SourcingBrief["items"];

function briefWith(
  items: Partial<Items>,
  roleBrainVersionId: string | null = null,
): SourcingBrief {
  const empty = emptySourcingBrief(roleBrainVersionId);
  return { ...empty, items: { ...empty.items, ...items } };
}

const targets = (
  list: readonly (readonly [string, string])[],
): Items["target_companies"] => ({
  answer: {
    any: false,
    companies: list.map(([providerCompanyId, name]) => ({
      name,
      providerCompanyId,
    })),
    description: null,
    quantifier: "any",
  },
  citations: [],
  skipReason: null,
  source: "member",
  status: "answered",
});

type Options = Readonly<{
  grounded?: LoadAgentConversationGroundedCompaniesOutcome;
  load?: LoadAgentSourcingBriefOutcome;
  role?: AgentRoleBriefOutcome;
  save?: SaveAgentSourcingBriefOutcome;
}>;

type RoleOverrides = Readonly<{
  roleBrain?: Partial<
    Extract<AgentRoleBriefOutcome, { outcome: "loaded" }>["brief"]["roleBrain"]
  >;
  roleStatus?: Extract<
    AgentRoleBriefOutcome,
    { outcome: "loaded" }
  >["brief"]["roleStatus"];
}>;

function roleOutcome(overrides: RoleOverrides = {}): AgentRoleBriefOutcome {
  return {
    brief: {
      companyBrain: {
        itemCount: 0,
        items: [],
        versionId: null,
        versionNumber: null,
      },
      companyId: id(60),
      companyName: "Example Co",
      companySlug: "example-co",
      jobDescription: null,
      roleBrain: {
        itemCount: 2,
        items: [
          {
            ordinal: 0,
            section: "must_have",
            text: "Five years of payments work",
            truncated: false,
          },
          {
            ordinal: 1,
            section: "must_have",
            text: "A master's degree in computer science",
            truncated: false,
          },
        ],
        state: "approved",
        versionId: brainVersionId,
        versionNumber: 1,
        ...overrides.roleBrain,
      },
      roleId: id(4),
      roleStatus: overrides.roleStatus ?? "active",
      roleTitle: "Engineer",
    },
    outcome: "loaded",
  };
}

function ports(options: Options = {}) {
  const port = {
    loadAgentConversationGroundedCompanies: vi.fn(() =>
      Promise.resolve(
        options.grounded ?? {
          companies: [
            { name: "Acme Corporation", providerCompanyId: "exa-1" },
            { name: "Globex", providerCompanyId: "exa-2" },
          ],
          outcome: "loaded" as const,
        },
      ),
    ),
    loadAgentRoleBrief: vi.fn(() =>
      Promise.resolve(options.role ?? roleOutcome()),
    ),
    loadAgentSourcingBrief: vi.fn(() =>
      Promise.resolve(options.load ?? { outcome: "none" as const }),
    ),
    saveAgentSourcingBrief: vi.fn<SourcingBriefPort["saveAgentSourcingBrief"]>(
      () =>
        Promise.resolve(
          options.save ?? {
            briefId: id(5),
            outcome: "saved" as const,
            versionNumber: 1,
          },
        ),
    ),
  } satisfies SourcingBriefPort & AgentRoleBriefPort;
  return port;
}

const base: Omit<SaveSourcingBriefCommand, "briefJson"> = {
  ...actor,
  conversationId: id(3),
  correlationId: id(7),
  expectedVersion: 0,
  roleId: id(4),
  source: "agent",
  toolCallId: id(6),
};

describe("loadSourcingBrief", () => {
  const query = { ...actor, conversationId: id(3), roleId: id(4) };

  it("validates the stored brief and leaves readiness to the caller", async () => {
    const stored = briefWith({
      target_companies: targets([["exa-1", "Acme Corporation"]]),
    });
    const port = ports({
      load: {
        outcome: "loaded",
        record: {
          briefId: id(5),
          briefJson: stored,
          createdAt: new Date("2026-11-14T10:00:00Z"),
          source: "agent",
          versionNumber: 4,
        },
      },
    });
    const result = await loadSourcingBrief(port, query);
    expect(result).toMatchObject({
      briefId: id(5),
      ok: true,
      source: "agent",
      state: "loaded",
      versionNumber: 4,
    });
    expect(result).not.toHaveProperty("readiness");
  });

  it("reads a stored version 1 brief as version 2 with the same answers", async () => {
    const v1 = {
      items: {
        compensation: { answer: null, source: "member", status: "skipped" },
        education: {
          answer: null,
          requiredBecause: null,
          source: null,
          status: "open",
        },
        excluded_companies: { answer: null, source: null, status: "open" },
        location: {
          answer: {
            any: false,
            countryCodes: ["US"],
            places: [],
            relocationOk: null,
            workMode: "remote",
          },
          source: "role_brain",
          status: "answered",
        },
        must_haves: { answer: null, source: null, status: "open" },
        seniority: { answer: null, source: null, status: "open" },
        target_companies: {
          answer: {
            any: false,
            companies: [
              { name: "Acme Corporation", providerCompanyId: "exa-1" },
            ],
            description: null,
            quantifier: "any",
          },
          source: "member",
          status: "answered",
        },
      },
      pendingQuestion: {
        itemKey: "seniority",
        toolCallId: id(8),
        turnId: id(9),
      },
      roleBrainVersionId: brainVersionId,
      schemaVersion: 1,
    };
    const port = ports({
      load: {
        outcome: "loaded",
        record: {
          briefId: id(5),
          briefJson: v1,
          createdAt: new Date("2026-11-14T10:00:00Z"),
          source: "agent",
          versionNumber: 2,
        },
      },
    });
    const result = await loadSourcingBrief(port, query);
    expect(result.ok && result.state === "loaded").toBe(true);
    if (!result.ok || result.state !== "loaded") return;
    expect(result.brief.schemaVersion).toBe(2);
    expect(result.brief.items.target_companies.answer).toEqual(
      v1.items.target_companies.answer,
    );
    expect(result.brief.items.location).toMatchObject({
      answer: v1.items.location.answer,
      citations: [],
      source: "role_brain",
    });
    expect(result.brief.items.compensation).toMatchObject({
      skipReason: "no_preference",
      status: "skipped",
    });
    expect(result.brief.items.company_type.status).toBe("open");
    expect(result.brief.pendingQuestion).toEqual({
      ...v1.pendingQuestion,
      kind: "item",
    });
  });

  it("reports none and maps each refusal", async () => {
    expect(await loadSourcingBrief(ports(), query)).toEqual({
      ok: true,
      state: "none",
    });
    for (const [outcome, code] of [
      ["actor_forbidden", "sourcing_brief_forbidden"],
      ["not_found", "sourcing_brief_not_found"],
      ["invalid_request", "sourcing_brief_not_found"],
    ] as const) {
      expect(
        await loadSourcingBrief(ports({ load: { outcome } }), query),
      ).toEqual({
        error: { code },
        ok: false,
      });
    }
  });

  it("refuses a stored brief that no longer parses, and a malformed query before any port call", async () => {
    const port = ports({
      load: {
        outcome: "loaded",
        record: {
          briefId: id(5),
          briefJson: { schemaVersion: 1 },
          createdAt: new Date(),
          source: "member",
          versionNumber: 1,
        },
      },
    });
    expect(await loadSourcingBrief(port, query)).toEqual({
      error: { code: "sourcing_brief_unreadable" },
      ok: false,
    });
    const untouched = ports();
    expect(
      await loadSourcingBrief(untouched, { ...query, roleId: "nope" }),
    ).toEqual({
      error: { code: "sourcing_brief_not_found" },
      ok: false,
    });
    expect(untouched.loadAgentSourcingBrief).not.toHaveBeenCalled();
  });
});

/** A stored brief as version 1 wrote it: no new item fields, no company_type, no card forms. */
function asV1Json(brief: SourcingBrief): unknown {
  const items = Object.fromEntries(
    Object.entries(brief.items)
      .filter(([key]) => key !== "company_type")
      .map(([key, item]) => [
        key,
        Object.fromEntries(
          Object.entries(item).filter(
            ([field]) => field !== "citations" && field !== "skipReason",
          ),
        ),
      ]),
  );
  const pending = brief.pendingQuestion;
  return {
    items,
    pendingQuestion:
      pending?.kind === "item"
        ? {
            itemKey: pending.itemKey,
            toolCallId: pending.toolCallId,
            turnId: pending.turnId,
          }
        : null,
    roleBrainVersionId: brief.roleBrainVersionId,
    schemaVersion: 1,
  };
}

function storedV1(
  brief: SourcingBrief,
  versionNumber = 4,
): LoadAgentSourcingBriefOutcome {
  return {
    outcome: "loaded",
    record: {
      briefId: id(5),
      briefJson: asV1Json(brief),
      createdAt: new Date("2026-11-14T10:00:00Z"),
      source: "agent",
      versionNumber,
    },
  };
}

describe("saveSourcingBrief over a stored version 1 brief", () => {
  const stored = briefWith({
    location: {
      answer: {
        any: false,
        countryCodes: ["US"],
        places: [],
        relocationOk: null,
        workMode: "remote",
      },
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    },
    target_companies: targets([["exa-1", "Acme Corporation"]]),
  });
  const over = { ...base, expectedVersion: 4 };

  it("returns unchanged, with the stored id and version and no door call, for a restated brief", async () => {
    const port = ports({ load: storedV1(stored) });
    const result = await saveSourcingBrief(port, {
      ...over,
      briefJson: stored,
    });
    expect(result).toMatchObject({
      briefId: id(5),
      ok: true,
      outcome: "unchanged",
      versionNumber: 4,
    });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("saves a version 2 row for a real change, built on the upgraded brief", async () => {
    const port = ports({
      load: storedV1(stored),
      save: { briefId: id(6), outcome: "saved", versionNumber: 5 },
    });
    const changed = {
      ...stored,
      items: {
        ...stored.items,
        compensation: {
          answer: { currency: "USD", max: 2, min: 1, note: null },
          citations: [],
          skipReason: null,
          source: "member" as const,
          status: "answered" as const,
        },
      },
    };
    const result = await saveSourcingBrief(port, {
      ...over,
      briefJson: changed,
    });
    expect(result).toMatchObject({ outcome: "saved", versionNumber: 5 });
    const sent = port.saveAgentSourcingBrief.mock.calls[0]![0];
    expect(sent.briefJson.schemaVersion).toBe(2);
    expect(sourcingBriefV2Schema.safeParse(sent.briefJson).success).toBe(true);
  });

  it("still saves a company the stored brief holds when it is older than the grounded window", async () => {
    const port = ports({
      grounded: { companies: [], outcome: "loaded" },
      load: storedV1(stored),
      save: { briefId: id(6), outcome: "saved", versionNumber: 5 },
    });
    const changed = {
      ...stored,
      items: {
        ...stored.items,
        seniority: {
          answer: {
            any: true,
            leadsTeam: null,
            levels: [],
            maxYears: null,
            minYears: null,
          },
          citations: [],
          skipReason: null,
          source: "member" as const,
          status: "answered" as const,
        },
      },
    };
    expect(
      await saveSourcingBrief(port, { ...over, briefJson: changed }),
    ).toMatchObject({ ok: true, outcome: "saved" });
    expect(port.loadAgentConversationGroundedCompanies).not.toHaveBeenCalled();
    expect(
      port.saveAgentSourcingBrief.mock.calls[0]![0].briefJson.items
        .target_companies.answer?.companies,
    ).toEqual([{ name: "Acme Corporation", providerCompanyId: "exa-1" }]);
  });

  it("does not flag again agent wording the stored brief already holds", async () => {
    const worded = briefWith({
      must_haves: {
        answer: { mustHaves: [{ origin: "agent", text: "Under 30" }] },
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
    });
    const port = ports({
      load: storedV1(worded),
      save: { briefId: id(6), outcome: "saved", versionNumber: 5 },
    });
    const changed = {
      ...worded,
      items: {
        ...worded.items,
        compensation: {
          answer: { currency: "USD", max: 2, min: 1, note: null },
          citations: [],
          skipReason: null,
          source: "agent" as const,
          status: "answered" as const,
        },
      },
    };
    expect(
      await saveSourcingBrief(port, { ...over, briefJson: changed }),
    ).toMatchObject({ ok: true, outcome: "saved" });
    // The same wording in a brief with no stored copy is still refused.
    const fresh = ports();
    expect(
      await saveSourcingBrief(fresh, { ...base, briefJson: worded }),
    ).toMatchObject({ error: { code: "sourcing_brief_protected_attribute" } });
  });

  it("builds a version 2 row and no change when the Member answers over it", async () => {
    const upgraded = await loadSourcingBrief(
      ports({ load: storedV1(stored) }),
      {
        ...actor,
        conversationId: id(3),
        roleId: id(4),
      },
    );
    if (!upgraded.ok || upgraded.state !== "loaded")
      throw new Error("not loaded");
    const answered = applyMemberBriefAnswer(upgraded.brief, {
      itemKey: "seniority",
      mode: "any",
    });
    if (!answered.ok) throw new Error("refused");
    expect(answered.brief.schemaVersion).toBe(2);
    expect(sourcingBriefV2Schema.safeParse(answered.brief).success).toBe(true);
    expect(
      sourcingBriefChanges(upgraded.brief, answered.brief, {
        fromVersion: 4,
        toVersion: 5,
      }),
    ).toBeNull();
  });
});

describe("saveSourcingBrief", () => {
  it("grounds the companies, replaces their names with the lookups' and saves", async () => {
    const port = ports();
    const result = await saveSourcingBrief(port, {
      ...base,
      briefJson: briefWith({
        target_companies: targets([["exa-1", "acme (guess)"]]),
      }),
    });
    expect(result).toMatchObject({
      ok: true,
      outcome: "saved",
      versionNumber: 1,
    });
    const sent = port.saveAgentSourcingBrief.mock.calls[0]![0];
    expect(sent.briefJson.items.target_companies.answer?.companies).toEqual([
      { name: "Acme Corporation", providerCompanyId: "exa-1" },
    ]);
    expect(sent).toMatchObject({
      expectedVersion: 0,
      source: "agent",
      toolCallId: id(6),
    });
  });

  it("keeps a company the stored brief already holds when the capped grounded list no longer returns it", async () => {
    const stored = briefWith({
      target_companies: targets([["exa-old", "Old Employer"]]),
    });
    const port = ports({
      // The grounded read returns only the newest companies: exa-old fell off it.
      grounded: {
        companies: [{ name: "Globex", providerCompanyId: "exa-2" }],
        outcome: "loaded",
      },
      load: {
        outcome: "loaded",
        record: {
          briefId: id(8),
          briefJson: stored,
          createdAt: new Date("2026-11-14T10:00:00.000Z"),
          source: "member",
          versionNumber: 1,
        },
      },
    });
    const result = await saveSourcingBrief(port, {
      ...base,
      briefJson: briefWith({
        target_companies: targets([
          ["exa-old", "renamed by the model"],
          ["exa-2", "globex (guess)"],
        ]),
      }),
      expectedVersion: 1,
    });
    expect(result).toMatchObject({ ok: true, outcome: "saved" });
    const sent = port.saveAgentSourcingBrief.mock.calls[0]![0];
    expect(sent.briefJson.items.target_companies.answer?.companies).toEqual([
      { name: "Old Employer", providerCompanyId: "exa-old" },
      { name: "Globex", providerCompanyId: "exa-2" },
    ]);
  });

  it("still refuses a newly added company no lookup returned, even beside one the brief holds", async () => {
    const stored = briefWith({
      target_companies: targets([["exa-old", "Old Employer"]]),
    });
    const port = ports({
      load: {
        outcome: "loaded",
        record: {
          briefId: id(8),
          briefJson: stored,
          createdAt: new Date("2026-11-14T10:00:00.000Z"),
          source: "member",
          versionNumber: 1,
        },
      },
    });
    const result = await saveSourcingBrief(port, {
      ...base,
      briefJson: briefWith({
        target_companies: targets([
          ["exa-old", "Old Employer"],
          ["exa-9", "Invented"],
        ]),
      }),
      expectedVersion: 1,
    });
    expect(result).toMatchObject({
      error: {
        code: "sourcing_brief_company_ungrounded",
        companyIds: ["exa-9"],
      },
      ok: false,
    });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("refuses a save when the stored brief cannot be read", async () => {
    const port = ports({ load: { outcome: "actor_forbidden" } });
    const result = await saveSourcingBrief(port, {
      ...base,
      briefJson: briefWith({
        target_companies: targets([["exa-1", "Acme Corporation"]]),
      }),
    });
    expect(result).toMatchObject({
      error: { code: "sourcing_brief_forbidden" },
      ok: false,
    });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  describe("wording claimed as the Member's", () => {
    const claimed = briefWith({
      must_haves: {
        answer: { mustHaves: [{ origin: "member", text: "Under 30" }] },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
    });

    it("is accepted from an agent write only when the Member's message holds it", async () => {
      const held = ports();
      expect(
        await saveSourcingBrief(held, {
          ...base,
          briefJson: claimed,
          memberMessage: "Only people  UNDER 30 please",
        }),
      ).toMatchObject({ ok: true });

      for (const memberMessage of [null, "Find engineers"]) {
        const refused = ports();
        expect(
          await saveSourcingBrief(refused, {
            ...base,
            briefJson: claimed,
            memberMessage,
          }),
        ).toMatchObject({
          error: { code: "sourcing_brief_protected_attribute" },
          ok: false,
        });
        expect(refused.saveAgentSourcingBrief).not.toHaveBeenCalled();
      }
    });

    it("is the Member's own when the Member writes it", async () => {
      const port = ports();
      expect(
        await saveSourcingBrief(port, {
          ...base,
          briefJson: claimed,
          source: "member",
          toolCallId: null,
        }),
      ).toMatchObject({ ok: true });
    });

    it("sends the port no message field", async () => {
      const port = ports();
      await saveSourcingBrief(port, {
        ...base,
        briefJson: claimed,
        memberMessage: "under 30",
      });
      expect(port.saveAgentSourcingBrief.mock.calls[0]![0]).not.toHaveProperty(
        "memberMessage",
      );
    });
  });

  it("saves a brief that names no company without asking for the grounded list", async () => {
    const port = ports();
    await saveSourcingBrief(port, {
      ...base,
      briefJson: emptySourcingBrief(null),
    });
    expect(port.loadAgentConversationGroundedCompanies).not.toHaveBeenCalled();
    expect(port.loadAgentRoleBrief).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["absent", "role_brain_not_extracted"],
    ["not_approved", "role_brain_not_approved"],
    ["changed_since_approval", "role_brain_changed_since_approval"],
  ] as const)(
    "refuses a save while the Role Brain is %s, before the database sees it",
    async (state, missing) => {
      const port = ports({
        role: roleOutcome({ roleBrain: { state, versionId: null } }),
      });
      expect(
        await saveSourcingBrief(port, {
          ...base,
          briefJson: emptySourcingBrief(null),
        }),
      ).toEqual({
        error: { code: "sourcing_brief_role_brain_not_ready", missing },
        ok: false,
      });
      expect(port.loadAgentSourcingBrief).not.toHaveBeenCalled();
      expect(
        port.loadAgentConversationGroundedCompanies,
      ).not.toHaveBeenCalled();
      expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
    },
  );

  it("refuses a Member's own save the same way", async () => {
    const port = ports({
      role: roleOutcome({ roleBrain: { state: "absent", versionId: null } }),
    });
    expect(
      await saveSourcingBrief(port, {
        ...base,
        briefJson: emptySourcingBrief(null),
        source: "member",
        toolCallId: null,
      }),
    ).toEqual({
      error: {
        code: "sourcing_brief_role_brain_not_ready",
        missing: "role_brain_not_extracted",
      },
      ok: false,
    });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("keeps naming an archived Role as archived, ahead of its Role Brain", async () => {
    const port = ports({
      role: roleOutcome({
        roleBrain: { state: "absent", versionId: null },
        roleStatus: "archived",
      }),
    });
    expect(
      await saveSourcingBrief(port, {
        ...base,
        briefJson: emptySourcingBrief(null),
      }),
    ).toEqual({ error: { code: "sourcing_brief_role_archived" }, ok: false });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("saves a draft Role whose Role Brain is approved", async () => {
    const port = ports({ role: roleOutcome({ roleStatus: "draft" }) });
    expect(
      await saveSourcingBrief(port, {
        ...base,
        briefJson: emptySourcingBrief(null),
      }),
    ).toMatchObject({ ok: true });
  });

  it.each([
    ["actor_forbidden", "sourcing_brief_forbidden"],
    ["role_not_found", "sourcing_brief_not_found"],
    ["invalid_request", "sourcing_brief_not_found"],
  ] as const)(
    "refuses a save when the Role read answers %s, and saves nothing",
    async (outcome, code) => {
      const port = ports({ role: { outcome } });
      expect(
        await saveSourcingBrief(port, {
          ...base,
          briefJson: emptySourcingBrief(null),
        }),
      ).toEqual({ error: { code }, ok: false });
      expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
    },
  );

  it("refuses a company no lookup returned, naming its id, and saves nothing", async () => {
    const port = ports();
    const result = await saveSourcingBrief(port, {
      ...base,
      briefJson: briefWith({
        target_companies: targets([["exa-9", "Invented"]]),
      }),
    });
    expect(result).toEqual({
      error: {
        code: "sourcing_brief_company_ungrounded",
        companyIds: ["exa-9"],
      },
      ok: false,
    });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("refuses age or gender wording the Member did not write", async () => {
    const port = ports();
    const result = await saveSourcingBrief(port, {
      ...base,
      briefJson: briefWith({
        must_haves: {
          answer: { mustHaves: [{ origin: "agent", text: "Under 30" }] },
          citations: [],
          skipReason: null,
          source: "agent",
          status: "answered",
        },
      }),
    });
    expect(result).toEqual({
      error: {
        code: "sourcing_brief_protected_attribute",
        findings: [{ itemKey: "must_haves", path: "mustHaves[0]" }],
      },
      ok: false,
    });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("checks an education citation against the Role Brain", async () => {
    const education = (ordinal: number): Items["education"] => ({
      answer: { degreeLevels: ["master"], fields: [], schools: [] },
      requiredBecause: {
        kind: "role_brain",
        ordinal,
        roleBrainVersionId: brainVersionId,
      },
      citations: [],
      skipReason: null,
      source: "agent",
      status: "answered",
    });
    const okPort = ports();
    expect(
      await saveSourcingBrief(okPort, {
        ...base,
        briefJson: briefWith({ education: education(1) }, brainVersionId),
      }),
    ).toMatchObject({ ok: true });
    const badPort = ports();
    expect(
      await saveSourcingBrief(badPort, {
        ...base,
        briefJson: briefWith({ education: education(0) }, brainVersionId),
      }),
    ).toEqual({
      error: {
        code: "sourcing_brief_education_citation",
        problem: "education_cite_not_education",
      },
      ok: false,
    });
    expect(badPort.saveAgentSourcingBrief).not.toHaveBeenCalled();
    const forbidden = ports({ role: { outcome: "actor_forbidden" } });
    expect(
      await saveSourcingBrief(forbidden, {
        ...base,
        briefJson: briefWith({ education: education(1) }, brainVersionId),
      }),
    ).toEqual({ error: { code: "sourcing_brief_forbidden" }, ok: false });
  });

  it("refuses to save a version 1 brief", async () => {
    const port = ports();
    const v1Items = Object.fromEntries(
      Object.entries(emptySourcingBrief(null).items).filter(
        ([key]) => key !== "company_type",
      ),
    );
    expect(
      await saveSourcingBrief(port, {
        ...base,
        briefJson: {
          ...emptySourcingBrief(null),
          items: v1Items,
          schemaVersion: 1,
        } as never,
      }),
    ).toEqual({ error: { code: "sourcing_brief_invalid" }, ok: false });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("refuses a Role Brain citation that names another version than the brief's", async () => {
    const cited = (
      citationVersionId: string,
    ): SaveSourcingBriefCommand["briefJson"] =>
      briefWith(
        {
          location: {
            answer: {
              any: true,
              countryCodes: [],
              places: [],
              relocationOk: null,
              workMode: "any",
            },
            citations: [
              {
                ordinal: 0,
                roleBrainVersionId: citationVersionId,
                section: "location_rule",
              },
            ],
            skipReason: null,
            source: "role_brain",
            status: "answered",
          },
        },
        brainVersionId,
      );
    const locationRule = roleOutcome({
      roleBrain: {
        items: [
          {
            ordinal: 0,
            section: "location_rule",
            text: "Remote within Germany",
            truncated: false,
          },
        ],
      },
    });
    const port = ports({ role: locationRule });
    expect(
      await saveSourcingBrief(port, {
        ...base,
        briefJson: cited(brainVersionId),
      }),
    ).toMatchObject({ ok: true });
    const refused = ports({ role: locationRule });
    expect(
      await saveSourcingBrief(refused, { ...base, briefJson: cited(id(51)) }),
    ).toEqual({ error: { code: "sourcing_brief_invalid" }, ok: false });
    expect(refused.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("screens the free text of a company_type answer for age and gender wording", async () => {
    const port = ports();
    const result = await saveSourcingBrief(port, {
      ...base,
      briefJson: briefWith({
        company_type: {
          answer: {
            any: false,
            description: "Companies with young founders",
            fundingStages: [],
            highGrowth: null,
            industries: ["Fintech"],
            minTotalRaisedUsd: null,
          },
          citations: [],
          skipReason: null,
          source: "agent",
          status: "answered",
        },
      }),
    });
    expect(result).toEqual({
      error: {
        code: "sourcing_brief_protected_attribute",
        findings: [{ itemKey: "company_type", path: "description" }],
      },
      ok: false,
    });
  });

  it("refuses a malformed command or brief before any port call", async () => {
    for (const command of [
      { ...base, briefJson: { schemaVersion: 2 } as never },
      { ...base, briefJson: emptySourcingBrief(null), conversationId: "x" },
      { ...base, briefJson: emptySourcingBrief(null), expectedVersion: -1 },
      { ...base, briefJson: emptySourcingBrief(null), toolCallId: null },
      {
        ...base,
        briefJson: emptySourcingBrief(null),
        source: "member" as const,
      },
      { ...base, briefJson: emptySourcingBrief(null), toolCallId: "x" },
    ]) {
      const port = ports();
      expect(await saveSourcingBrief(port, command)).toEqual({
        error: { code: "sourcing_brief_invalid" },
        ok: false,
      });
      expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
    }
  });

  it("maps every database outcome", async () => {
    const cases: readonly [SaveAgentSourcingBriefOutcome, unknown][] = [
      [
        { currentVersion: 3, outcome: "conflict" },
        { code: "sourcing_brief_conflict", currentVersion: 3 },
      ],
      [{ outcome: "actor_forbidden" }, { code: "sourcing_brief_forbidden" }],
      [{ outcome: "not_found" }, { code: "sourcing_brief_not_found" }],
      [
        { outcome: "conversation_archived" },
        { code: "sourcing_brief_conversation_archived" },
      ],
      [
        { outcome: "role_not_in_focus" },
        { code: "sourcing_brief_role_not_in_focus" },
      ],
      [{ outcome: "role_archived" }, { code: "sourcing_brief_role_archived" }],
      [{ outcome: "turn_running" }, { code: "sourcing_brief_turn_running" }],
      [{ outcome: "invalid_request" }, { code: "sourcing_brief_invalid" }],
    ];
    for (const [save, error] of cases) {
      const result = await saveSourcingBrief(ports({ save }), {
        ...base,
        briefJson: emptySourcingBrief(null),
      });
      expect(result).toEqual({ error, ok: false });
    }
    const unchanged = await saveSourcingBrief(
      ports({
        save: { briefId: id(5), outcome: "unchanged", versionNumber: 2 },
      }),
      { ...base, briefJson: emptySourcingBrief(null) },
    );
    expect(unchanged).toMatchObject({
      ok: true,
      outcome: "unchanged",
      versionNumber: 2,
    });
    const ungrounded = await saveSourcingBrief(
      ports({ save: { currentVersion: 1, outcome: "company_ungrounded" } }),
      {
        ...base,
        briefJson: briefWith({
          target_companies: targets([["exa-1", "Acme"]]),
        }),
      },
    );
    expect(ungrounded).toEqual({
      error: {
        code: "sourcing_brief_company_ungrounded",
        companyIds: ["exa-1"],
      },
      ok: false,
    });
  });

  it("maps a refusal of the grounded companies read", async () => {
    for (const [outcome, code] of [
      ["actor_forbidden", "sourcing_brief_forbidden"],
      ["not_found", "sourcing_brief_not_found"],
      ["invalid_request", "sourcing_brief_invalid"],
    ] as const) {
      const port = ports({ grounded: { outcome } });
      expect(
        await saveSourcingBrief(port, {
          ...base,
          briefJson: briefWith({
            target_companies: targets([["exa-1", "Acme"]]),
          }),
        }),
      ).toEqual({ error: { code }, ok: false });
      expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
    }
  });
});

describe("applyMemberBriefAnswer", () => {
  const pending = {
    itemKey: "location" as const,
    kind: "item" as const,
    toolCallId: id(8),
    turnId: id(9),
  };
  const base = { ...emptySourcingBrief(null), pendingQuestion: pending };

  it('answers an item "any" as the Member and clears the question it answers', () => {
    for (const itemKey of [
      "target_companies",
      "excluded_companies",
      "location",
      "seniority",
    ] as const) {
      const result = applyMemberBriefAnswer(base, { itemKey, mode: "any" });
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(
        sourcingBriefV2Schema.safeParse(result.brief).success,
        itemKey,
      ).toBe(true);
      expect(result.brief.items[itemKey]).toMatchObject({
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      });
      expect(result.brief.pendingQuestion).toEqual(
        itemKey === "location" ? null : pending,
      );
    }
    expect(
      applyMemberBriefAnswer(base, { itemKey: "compensation", mode: "any" }),
    ).toEqual({
      ok: false,
      reason: "any_not_supported",
    });
  });

  it("clears a card that asks about the item it answers, and keeps one that does not", () => {
    const question = (itemKey: "location" | "seniority") =>
      ({
        itemKey,
        kind: "choice",
        options: [
          {
            answer:
              itemKey === "location"
                ? {
                    any: true,
                    countryCodes: [],
                    places: [],
                    relocationOk: null,
                    workMode: "any",
                  }
                : {
                    any: true,
                    leadsTeam: null,
                    levels: [],
                    maxYears: null,
                    minYears: null,
                  },
            label: "Any",
            recommended: true,
          },
        ],
        recommendedFrom: { source: "agent" },
        text: "Question?",
      }) as const;
    const card = sourcingBriefPendingQuestionSchema.parse({
      kind: "card",
      questions: [question("location")],
      toolCallId: id(8),
      turnId: id(9),
    });
    const withCard = { ...emptySourcingBrief(null), pendingQuestion: card };
    const answered = applyMemberBriefAnswer(withCard, {
      itemKey: "location",
      mode: "any",
    });
    expect(answered.ok && answered.brief.pendingQuestion).toBeNull();
    const other = applyMemberBriefAnswer(withCard, {
      itemKey: "seniority",
      mode: "any",
    });
    expect(other.ok && other.brief.pendingQuestion).toEqual(card);
  });

  it("skips any item as no preference, education requirement kept", () => {
    for (const itemKey of [
      "target_companies",
      "company_type",
      "excluded_companies",
      "location",
      "seniority",
      "education",
      "compensation",
      "must_haves",
    ] as const) {
      const skipped = applyMemberBriefAnswer(base, { itemKey, mode: "skip" });
      expect(skipped.ok, itemKey).toBe(true);
      if (!skipped.ok) continue;
      expect(sourcingBriefV2Schema.safeParse(skipped.brief).success).toBe(true);
      expect(skipped.brief.items[itemKey]).toMatchObject({
        answer: null,
        citations: [],
        skipReason: "no_preference",
        source: "member",
        status: "skipped",
      });
    }
  });

  it("records not sure as a skip with the unknown reason", () => {
    for (const itemKey of ["target_companies", "location"] as const) {
      const result = applyMemberBriefAnswer(base, { itemKey, mode: "unknown" });
      expect(result.ok && result.brief.items[itemKey]).toEqual({
        answer: null,
        citations: [],
        skipReason: "unknown",
        source: "member",
        status: "skipped",
      });
    }
  });

  it("keeps an education requirement when the Member skips education", () => {
    const required = {
      ...emptySourcingBrief(brainVersionId),
      items: {
        ...emptySourcingBrief(brainVersionId).items,
        education: {
          answer: null,
          citations: [],
          requiredBecause: { kind: "member" as const },
          skipReason: null,
          source: null,
          status: "open" as const,
        },
      },
    };
    const result = applyMemberBriefAnswer(required, {
      itemKey: "education",
      mode: "unknown",
    });
    expect(result.ok && result.brief.items.education).toMatchObject({
      requiredBecause: { kind: "member" },
      skipReason: "unknown",
      status: "skipped",
    });
    expect(
      sourcingBriefV2Schema.safeParse(result.ok && result.brief).success,
    ).toBe(true);
  });

  it('answers company type "any" and still refuses it for the items with no any', () => {
    const result = applyMemberBriefAnswer(base, {
      itemKey: "company_type",
      mode: "any",
    });
    expect(result.ok && result.brief.items.company_type).toEqual({
      answer: {
        any: true,
        description: null,
        fundingStages: [],
        highGrowth: null,
        industries: [],
        minTotalRaisedUsd: null,
      },
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    });
    expect(
      sourcingBriefV2Schema.safeParse(result.ok && result.brief).success,
    ).toBe(true);
    for (const itemKey of [
      "education",
      "compensation",
      "must_haves",
    ] as const) {
      expect(applyMemberBriefAnswer(base, { itemKey, mode: "any" })).toEqual({
        ok: false,
        reason: "any_not_supported",
      });
    }
  });

  it("names the chosen companies by id for the save to ground, and keeps the brief it was given", () => {
    const result = applyMemberBriefAnswer(base, {
      companyIds: ["exa-1", "exa-2"],
      itemKey: "target_companies",
      mode: "companies",
      quantifier: "current",
    });
    expect(
      result.ok && result.brief.items.target_companies.answer,
    ).toMatchObject({
      any: false,
      companies: [
        { providerCompanyId: "exa-1" },
        { providerCompanyId: "exa-2" },
      ],
      quantifier: "current",
    });
    expect(base.items.target_companies.status).toBe("open");
    expect(
      applyMemberBriefAnswer(base, {
        companyIds: [],
        itemKey: "target_companies",
        mode: "companies",
        quantifier: "any",
      }),
    ).toEqual({ ok: false, reason: "no_companies" });
  });
});

describe("applyMemberBriefAnswer on a question card", () => {
  const seniorityAnswer = (level: "mid" | "senior") => ({
    any: false,
    leadsTeam: null,
    levels: [level],
    maxYears: null,
    minYears: null,
  });
  const card = sourcingBriefPendingQuestionSchema.parse({
    kind: "card",
    questions: [
      {
        itemKey: "seniority",
        kind: "choice",
        options: [
          { answer: seniorityAnswer("mid"), label: "Mid", recommended: false },
          {
            answer: seniorityAnswer("senior"),
            label: "Senior",
            recommended: true,
          },
        ],
        recommendedFrom: { source: "agent" },
        text: "How senior?",
      },
      {
        itemKey: "target_companies",
        kind: "companies",
        options: [
          { label: "Acme", providerCompanyId: "exa-1", recommended: true },
          { label: "Globex", providerCompanyId: "exa-2", recommended: true },
          { label: "Initech", providerCompanyId: "exa-3", recommended: false },
        ],
        quantifier: "current",
        recommendedFrom: { source: "job_description" },
        text: "Which companies?",
      },
    ],
    toolCallId: id(8),
    turnId: id(9),
  });
  const waiting = { ...emptySourcingBrief(null), pendingQuestion: card };

  it("takes the recommended answer of a choice question as the Member's", () => {
    const result = applyMemberBriefAnswer(waiting, {
      itemKey: "seniority",
      mode: "recommended",
    });
    expect(result.ok && result.brief.items.seniority).toEqual({
      answer: seniorityAnswer("senior"),
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    });
    expect(result.ok && result.brief.pendingQuestion).toEqual(card);
  });

  it("takes the recommended companies, named by their option labels, with the question's quantifier", () => {
    const result = applyMemberBriefAnswer(waiting, {
      itemKey: "target_companies",
      mode: "recommended",
    });
    expect(result.ok && result.brief.items.target_companies).toMatchObject({
      answer: {
        any: false,
        companies: [
          { name: "Acme", providerCompanyId: "exa-1" },
          { name: "Globex", providerCompanyId: "exa-2" },
        ],
        description: null,
        quantifier: "current",
      },
      source: "member",
      status: "answered",
    });
    expect(
      sourcingBriefV2Schema.safeParse(result.ok && result.brief).success,
    ).toBe(true);
  });

  it("takes a chosen option, and refuses an index the question does not have", () => {
    const chosen = applyMemberBriefAnswer(waiting, {
      itemKey: "seniority",
      mode: "option",
      optionIndex: 0,
    });
    expect(chosen.ok && chosen.brief.items.seniority.answer).toEqual(
      seniorityAnswer("mid"),
    );
    for (const optionIndex of [2, -1, 1.5]) {
      expect(
        applyMemberBriefAnswer(waiting, {
          itemKey: "seniority",
          mode: "option",
          optionIndex,
        }),
      ).toEqual({ ok: false, reason: "no_such_option" });
    }
  });

  it("refuses an option on a companies question, which is answered by recommended or companies", () => {
    expect(
      applyMemberBriefAnswer(waiting, {
        itemKey: "target_companies",
        mode: "option",
        optionIndex: 0,
      }),
    ).toEqual({ ok: false, reason: "option_not_supported" });
  });

  it("refuses recommended and option with no card question about the item", () => {
    const single = {
      ...emptySourcingBrief(null),
      pendingQuestion: {
        itemKey: "seniority" as const,
        kind: "item" as const,
        toolCallId: id(8),
        turnId: id(9),
      },
    };
    for (const brief of [emptySourcingBrief(null), single, waiting]) {
      for (const answer of [
        { itemKey: "location", mode: "recommended" },
        { itemKey: "location", mode: "option", optionIndex: 0 },
      ] as const) {
        expect(applyMemberBriefAnswer(brief, answer)).toEqual({
          ok: false,
          reason: "no_question",
        });
      }
    }
    expect(
      applyMemberBriefAnswer(single, {
        itemKey: "seniority",
        mode: "recommended",
      }),
    ).toEqual({ ok: false, reason: "no_question" });
  });

  it("clears the card only when every one of its items is resolved", () => {
    const first = applyMemberBriefAnswer(waiting, {
      itemKey: "seniority",
      mode: "recommended",
    });
    expect(first.ok && first.brief.pendingQuestion).not.toBeNull();
    if (!first.ok) return;
    const second = applyMemberBriefAnswer(first.brief, {
      itemKey: "target_companies",
      mode: "unknown",
    });
    expect(second.ok && second.brief.pendingQuestion).toBeNull();
  });

  it("changes nothing in the brief it was given", () => {
    const before = JSON.stringify(waiting);
    applyMemberBriefAnswer(waiting, { itemKey: "seniority", mode: "skip" });
    expect(JSON.stringify(waiting)).toBe(before);
  });
});

describe("saveSourcingBrief and Role Brain citations", () => {
  const roleBrainLocation = (
    citations: Items["location"]["citations"],
  ): Items["location"] => ({
    answer: {
      any: false,
      countryCodes: ["DE"],
      places: [],
      relocationOk: null,
      workMode: "remote",
    },
    citations,
    skipReason: null,
    source: "role_brain",
    status: "answered",
  });
  const role = (items: readonly { ordinal: number; section: string }[]) =>
    roleOutcome({
      roleBrain: {
        itemCount: items.length,
        items: items.map((item) => ({
          ...item,
          text: "Remote within Germany",
          truncated: false,
        })),
      },
    });
  const withLocationRule = role([{ ordinal: 2, section: "location_rule" }]);
  const cite = (
    ordinal: number,
    section: Items["location"]["citations"][number]["section"] = "location_rule",
  ) => ({
    ordinal,
    roleBrainVersionId: brainVersionId,
    section,
  });
  const save = (
    port: ReturnType<typeof ports>,
    items: Partial<Items>,
    command: Partial<SaveSourcingBriefCommand> = {},
  ) =>
    saveSourcingBrief(port, {
      ...base,
      briefJson: briefWith(items, brainVersionId),
      ...command,
    });

  it("saves a Role Brain answer that cites a line of the approved version", async () => {
    const port = ports({ role: withLocationRule });
    expect(
      await save(port, { location: roleBrainLocation([cite(2)]) }),
    ).toMatchObject({
      ok: true,
      outcome: "saved",
      readiness: { blockers: [], ready: true },
    });
    expect(
      port.saveAgentSourcingBrief.mock.calls[0]![0].briefJson.items.location,
    ).toMatchObject({ citations: [cite(2)], source: "role_brain" });
  });

  it.each<[string, Items["location"]["citations"], string]>([
    ["no citation", [], "citation_missing"],
    [
      "a line of another section",
      [cite(2, "salary_band")],
      "citation_section_mismatch",
    ],
    ["a line the version lacks", [cite(9)], "citation_unknown"],
  ])(
    "refuses a Role Brain answer with %s, before the database sees it",
    async (_name, citations, problem) => {
      const port = ports({ role: withLocationRule });
      expect(
        await save(port, {
          location: roleBrainLocation(citations),
        }),
      ).toEqual({
        error: {
          code: "sourcing_brief_role_brain_citation",
          itemKey: "location",
          problem,
        },
        ok: false,
      });
      expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
    },
  );

  it("refuses a Role Brain answer when the Role Brain is no longer the approved version the brief names", async () => {
    const port = ports({
      role: roleOutcome({ roleBrain: { versionId: id(51) } }),
    });
    expect(
      await save(port, { location: roleBrainLocation([cite(2)]) }),
    ).toEqual({
      error: {
        code: "sourcing_brief_role_brain_citation",
        itemKey: "location",
        problem: "citation_wrong_version",
      },
      ok: false,
    });
  });

  it("accepts an unchanged legacy Role Brain answer with no citation, and refuses it once it changes", async () => {
    const legacy = roleBrainLocation([]);
    const stored = briefWith({ location: legacy }, brainVersionId);
    const load = {
      outcome: "loaded" as const,
      record: {
        briefId: id(8),
        briefJson: stored,
        createdAt: new Date("2026-11-14T10:00:00.000Z"),
        source: "agent" as const,
        versionNumber: 1,
      },
    };
    const unchanged = ports({ load });
    expect(
      await save(unchanged, { location: legacy }, { expectedVersion: 1 }),
    ).toMatchObject({ ok: true });
    const changed = ports({ load });
    expect(
      await save(
        changed,
        {
          location: {
            ...legacy,
            answer: { ...legacy.answer!, countryCodes: ["FR"] },
          },
        },
        { expectedVersion: 1 },
      ),
    ).toMatchObject({
      error: {
        code: "sourcing_brief_role_brain_citation",
        problem: "citation_missing",
      },
      ok: false,
    });
  });

  it("does not ask a Member's own save for a citation", async () => {
    const port = ports();
    expect(
      await save(
        port,
        { location: roleBrainLocation([]) },
        { source: "member", toolCallId: null },
      ),
    ).toMatchObject({ ok: true });
  });

  it("checks a Role Brain must-have list that mixes in the Member's words", async () => {
    const mustHaves = (
      citations: Items["must_haves"]["citations"],
    ): Items["must_haves"] => ({
      answer: {
        mustHaves: [
          { origin: "member", text: "Knows our stack" },
          { origin: "role_brain", text: "Payments work" },
        ],
      },
      citations,
      skipReason: null,
      source: "member",
      status: "answered",
    });
    const brain = role([{ ordinal: 0, section: "must_have" }]);
    expect(
      await save(ports({ role: brain }), { must_haves: mustHaves([]) }),
    ).toMatchObject({
      error: { itemKey: "must_haves", problem: "citation_missing" },
      ok: false,
    });
    expect(
      await save(ports({ role: brain }), {
        must_haves: mustHaves([cite(0, "must_have")]),
      }),
    ).toMatchObject({ ok: true });
  });

  it("still screens Role Brain text for age wording, though the Member's own words pass", async () => {
    const brain = role([{ ordinal: 0, section: "must_have" }]);
    const roleBrainMustHave: Items["must_haves"] = {
      answer: { mustHaves: [{ origin: "role_brain", text: "Under 30" }] },
      citations: [cite(0, "must_have")],
      skipReason: null,
      source: "role_brain",
      status: "answered",
    };
    const refused = ports({ role: brain });
    expect(
      await save(
        refused,
        { must_haves: roleBrainMustHave },
        { memberMessage: "Under 30 only" },
      ),
    ).toMatchObject({
      error: {
        code: "sourcing_brief_protected_attribute",
        findings: [{ itemKey: "must_haves", path: "mustHaves[0]" }],
      },
      ok: false,
    });
    expect(refused.saveAgentSourcingBrief).not.toHaveBeenCalled();
    expect(
      await save(
        ports({ role: brain }),
        {
          must_haves: {
            answer: { mustHaves: [{ origin: "member", text: "Under 30" }] },
            citations: [],
            skipReason: null,
            source: "member",
            status: "answered",
          },
        },
        { memberMessage: "Under 30 only" },
      ),
    ).toMatchObject({ ok: true });
  });

  it("grounds a Role Brain company answer like any other", async () => {
    const brain = role([{ ordinal: 0, section: "target_company" }]);
    const port = ports({ role: brain });
    const result = await save(port, {
      target_companies: {
        answer: {
          any: false,
          companies: [{ name: "Invented", providerCompanyId: "exa-9" }],
          description: null,
          quantifier: "any",
        },
        citations: [cite(0, "target_company")],
        skipReason: null,
        source: "role_brain",
        status: "answered",
      },
    });
    expect(result).toMatchObject({
      error: { code: "sourcing_brief_company_ungrounded" },
      ok: false,
    });
  });
});
