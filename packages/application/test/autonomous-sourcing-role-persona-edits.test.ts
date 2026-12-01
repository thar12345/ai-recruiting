import { describe, expect, it, vi } from "vitest";

import {
  autonomousSourcingRolePersonaRetireNoteLength,
  type AutonomousSourcingRolePersonaSpec,
} from "@provena/domain";

import {
  addAutonomousSourcingRolePersona,
  editAutonomousSourcingRolePersona,
  loadAutonomousSourcingRolePersonaEditContext,
  releaseAutonomousSourcingRolePersona,
  restoreAutonomousSourcingRolePersona,
  retireAutonomousSourcingRolePersona,
  type AutonomousSourcingRolePersonaEditContext,
  type AutonomousSourcingRolePersonaEditPort,
  type AutonomousSourcingRolePersonaEditState,
  type EditAutonomousSourcingRolePersonaCommand,
} from "../src/index.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const base = {
  ...actor,
  correlationId: id(4),
  idempotencyKey: id(3),
  roleId: id(10),
};

// The offered companies are 31 to 33; 34 was removed after persona A named it.
const spec = (
  overrides: Partial<AutonomousSourcingRolePersonaSpec> = {},
): AutonomousSourcingRolePersonaSpec => ({
  currentEmployers: [id(31)],
  educationLevel: "none",
  employment: "current",
  experienceYears: { max: 8, min: 3 },
  locations: ["London"],
  minTenureMonths: 12,
  pastEmployers: [],
  schemaVersion: 2,
  titles: ["Payments Engineer"],
  ...overrides,
});

const persona = (
  label: string,
  specOverrides: Partial<AutonomousSourcingRolePersonaSpec> = {},
  rationale = "Engineers at payment companies.",
) => ({ label, rationale, spec: spec(specOverrides) });

function state(
  n: number,
  label: string,
  overrides: Partial<AutonomousSourcingRolePersonaEditState> = {},
  specOverrides: Partial<AutonomousSourcingRolePersonaSpec> = {},
): AutonomousSourcingRolePersonaEditState {
  return {
    held: false,
    heldAt: null,
    heldByName: null,
    label,
    lockVersion: 1n,
    origin: "agent",
    personaId: id(100 + n),
    possiblyOutOfDate: false,
    rationale: "Engineers at payment companies.",
    retiredAt: null,
    retiredByName: null,
    retiredNote: null,
    retiredReason: null,
    spec: spec({ currentEmployers: [id(30 + n)], ...specOverrides }),
    status: "active",
    versionCreatedByName: null,
    versionId: id(200 + n),
    versionNumber: 1,
    ...overrides,
  };
}

const band = { levelMax: "senior", levelMin: "mid", yearsMax: 10, yearsMin: 3 };

function contextOf(
  overrides: Partial<AutonomousSourcingRolePersonaEditContext> = {},
): AutonomousSourcingRolePersonaEditContext {
  return {
    currentBriefId: id(50),
    limits: { personasMax: 4, sourceCompaniesMax: 3 },
    offerableCompanies: [31, 32, 33].map((n) => ({
      listPosition: n - 30,
      name: `Company ${String(n)}`,
      targetCompanyId: id(n),
    })),
    personas: [
      state(1, "Payments engineers", {}, { pastEmployers: [id(34)] }),
      state(2, "Cards engineers"),
    ],
    roleBrainVersionId: id(60),
    roleId: id(10),
    seniorityBand:
      band as AutonomousSourcingRolePersonaEditContext["seniorityBand"],
    ...overrides,
  };
}

function port(
  context: AutonomousSourcingRolePersonaEditContext | string = contextOf(),
) {
  const fake = {
    addAutonomousSourcingRolePersona: vi.fn<
      AutonomousSourcingRolePersonaEditPort["addAutonomousSourcingRolePersona"]
    >(() =>
      Promise.resolve({
        lockVersion: 1n,
        outcome: "added" as const,
        personaId: id(110),
        versionId: id(210),
      }),
    ),
    editAutonomousSourcingRolePersona: vi.fn<
      AutonomousSourcingRolePersonaEditPort["editAutonomousSourcingRolePersona"]
    >(() =>
      Promise.resolve({
        lockVersion: 2n,
        outcome: "edited",
        versionId: id(211),
        versionNumber: 2,
      }),
    ),
    loadAutonomousSourcingRolePersonaEditContext: vi.fn(() =>
      Promise.resolve(
        typeof context === "string"
          ? ({ outcome: context } as { outcome: "actor_forbidden" })
          : { context, outcome: "loaded" as const },
      ),
    ),
    releaseAutonomousSourcingRolePersona: vi.fn<
      AutonomousSourcingRolePersonaEditPort["releaseAutonomousSourcingRolePersona"]
    >(() =>
      Promise.resolve({
        held: false,
        lockVersion: 2n,
        outcome: "released" as const,
        personaStatus: "active" as const,
      }),
    ),
    restoreAutonomousSourcingRolePersona: vi.fn<
      AutonomousSourcingRolePersonaEditPort["restoreAutonomousSourcingRolePersona"]
    >(() =>
      Promise.resolve({
        held: true,
        lockVersion: 3n,
        outcome: "restored" as const,
        personaStatus: "active" as const,
      }),
    ),
    retireAutonomousSourcingRolePersona: vi.fn<
      AutonomousSourcingRolePersonaEditPort["retireAutonomousSourcingRolePersona"]
    >(() =>
      Promise.resolve({
        held: false,
        lockVersion: 2n,
        outcome: "retired" as const,
        personaStatus: "retired" as const,
      }),
    ),
  } satisfies AutonomousSourcingRolePersonaEditPort;
  return fake;
}

function editCommand(
  submitted: unknown,
  overrides: Partial<EditAutonomousSourcingRolePersonaCommand> = {},
): EditAutonomousSourcingRolePersonaCommand {
  return {
    ...base,
    expectedLockVersion: 1n,
    persona: submitted,
    personaId: id(101),
    ...overrides,
  };
}

describe("loadAutonomousSourcingRolePersonaEditContext", () => {
  it("passes the context through", async () => {
    const fake = port();
    const result = await loadAutonomousSourcingRolePersonaEditContext(
      fake,
      actor,
      id(10),
    );
    expect(result.outcome).toBe("loaded");
    expect(
      fake.loadAutonomousSourcingRolePersonaEditContext,
    ).toHaveBeenCalledWith(actor, id(10));
  });

  it("refuses a malformed actor or Role without a call", async () => {
    const fake = port();
    expect(
      await loadAutonomousSourcingRolePersonaEditContext(
        fake,
        { actorAuthUserId: "x", actorMemberId: id(1) },
        id(10),
      ),
    ).toEqual({ outcome: "actor_forbidden" });
    expect(
      await loadAutonomousSourcingRolePersonaEditContext(fake, actor, "x"),
    ).toEqual({ outcome: "role_not_found" });
    expect(
      fake.loadAutonomousSourcingRolePersonaEditContext,
    ).not.toHaveBeenCalled();
  });
});

describe("editAutonomousSourcingRolePersona", () => {
  it("writes the accepted persona and returns the door's answer", async () => {
    const fake = port();
    const result = await editAutonomousSourcingRolePersona(
      fake,
      editCommand(
        persona("Payments engineers (edited)", {
          titles: ["Senior Payments Engineer"],
        }),
      ),
    );
    expect(result).toEqual({
      lockVersion: 2n,
      outcome: "edited",
      versionId: id(211),
      versionNumber: 2,
    });
    expect(fake.editAutonomousSourcingRolePersona).toHaveBeenCalledTimes(1);
    const sent = fake.editAutonomousSourcingRolePersona.mock.calls[0]?.[0];
    expect(sent).toMatchObject({
      actorMemberId: id(1),
      correlationId: id(4),
      expectedLockVersion: 1n,
      idempotencyKey: id(3),
      personaId: id(101),
      roleId: id(10),
    });
    expect(sent?.persona.label).toBe("Payments engineers (edited)");
    expect(sent?.persona.spec.titles).toEqual(["Senior Payments Engineer"]);
  });

  it.each([
    ["a malformed persona id", { personaId: "x" }],
    ["a negative lock version", { expectedLockVersion: -1n }],
    ["a malformed key", { idempotencyKey: "x" }],
    ["a malformed correlation id", { correlationId: "x" }],
    ["a malformed Role id", { roleId: "x" }],
    ["a malformed actor", { actorAuthUserId: "x" }],
  ] as const)("refuses %s before any call", async (_name, overrides) => {
    const fake = port();
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(persona("Payments"), overrides),
      ),
    ).toEqual({ outcome: "invalid_request" });
    expect(
      fake.loadAutonomousSourcingRolePersonaEditContext,
    ).not.toHaveBeenCalled();
    expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it.each(["actor_forbidden", "role_not_found", "not_role_personas"] as const)(
    "maps the context outcome %s and writes nothing",
    async (outcome) => {
      const fake = port(outcome);
      expect(
        await editAutonomousSourcingRolePersona(
          fake,
          editCommand(persona("Payments")),
        ),
      ).toEqual({ outcome });
      expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
    },
  );

  it("refuses a persona the Role does not have", async () => {
    const fake = port();
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(persona("Payments"), { personaId: id(999) }),
      ),
    ).toEqual({ outcome: "persona_not_found" });
    expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("refuses a retired persona and names its version", async () => {
    const fake = port(
      contextOf({
        personas: [
          state(1, "Payments engineers", {
            lockVersion: 5n,
            retiredReason: "member_retired",
            status: "retired",
            versionNumber: 3,
          }),
          state(2, "Cards engineers"),
        ],
      }),
    );
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(persona("Payments")),
      ),
    ).toEqual({
      lockVersion: 5n,
      outcome: "persona_retired",
      versionId: id(201),
      versionNumber: 3,
    });
    expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("refuses with brief_not_ready while the Role has no approved band", async () => {
    const fake = port(contextOf({ seniorityBand: null }));
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(persona("Payments")),
      ),
    ).toEqual({
      outcome: "refused",
      path: "persona",
      reason: "brief_not_ready",
    });
    expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it.each([
    [
      "an unknown field",
      { ...persona("Payments"), keywords: ["go"] },
      "unknown_field",
      "keywords",
    ],
    [
      "a field of the wrong shape",
      { ...persona("Payments"), label: 7 },
      "shape_invalid",
      "label",
    ],
    [
      "an age term in a title",
      persona("Payments", { titles: ["Young Software Engineer"] }),
      "protected_attribute",
      "spec.titles[0]",
    ],
    [
      "a generation term in the label",
      persona("Digital natives who write code"),
      "protected_attribute",
      "label",
    ],
    [
      "a verb phrase as a title",
      persona("Payments", { titles: ["Worked on payments"] }),
      "title_verb_phrase",
      "spec.titles[0]",
    ],
    [
      "too many source companies",
      persona("Payments", {
        currentEmployers: [id(31), id(32), id(33), id(34)],
      }),
      "current_employers_count",
      "spec.currentEmployers",
    ],
    [
      "a year in the rationale",
      persona("Payments", {}, "Engineers who joined in 2019."),
      "calendar_year",
      "rationale",
    ],
  ] as const)(
    "refuses %s with the rule and the place, and writes nothing",
    async (_name, submitted, reason, path) => {
      const fake = port();
      expect(
        await editAutonomousSourcingRolePersona(fake, editCommand(submitted)),
      ).toEqual({ outcome: "refused", path, reason });
      expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
    },
  );

  it("refuses titles and years the band would change instead of clamping them", async () => {
    const fake = port();
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(
          persona("Payments", {
            titles: ["Payments Engineer", "Junior Payments Engineer"],
          }),
        ),
      ),
    ).toEqual({
      outcome: "refused",
      path: "spec.titles[1]",
      reason: "outside_seniority_band",
    });
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(
          persona("Payments", { experienceYears: { max: 15, min: 3 } }),
        ),
      ),
    ).toEqual({
      outcome: "refused",
      path: "spec.experienceYears",
      reason: "outside_seniority_band",
    });
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(
          persona("Payments", { experienceYears: { max: null, min: 3 } }),
        ),
      ),
    ).toEqual({
      outcome: "refused",
      path: "spec.experienceYears",
      reason: "outside_seniority_band",
    });
    expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("keeps the rule that a persona with no title inside the band is refused", async () => {
    const fake = port();
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(
          persona("Payments", { titles: ["Junior Payments Engineer"] }),
        ),
      ),
    ).toEqual({
      outcome: "refused",
      path: "spec.titles",
      reason: "no_title_in_band",
    });
  });

  it("refuses a company that is not offered, by where it was named", async () => {
    const fake = port();
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(
          persona("Payments", { currentEmployers: [id(31), id(77)] }),
        ),
      ),
    ).toEqual({
      outcome: "refused",
      path: "spec.currentEmployers[1]",
      reason: "employer_not_offered",
    });
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(persona("Payments", { pastEmployers: [id(77)] })),
      ),
    ).toEqual({
      outcome: "refused",
      path: "spec.pastEmployers[0]",
      reason: "employer_not_offered",
    });
    expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("accepts a company the persona's current version names though it is no longer offered", async () => {
    const fake = port();
    const result = await editAutonomousSourcingRolePersona(
      fake,
      editCommand(
        persona("Payments engineers", {
          currentEmployers: [id(31)],
          pastEmployers: [id(34)],
        }),
      ),
    );
    expect(result.outcome).toBe("edited");
    expect(fake.editAutonomousSourcingRolePersona).toHaveBeenCalledTimes(1);
  });

  it("refuses a label another active persona has, and a spec it equals", async () => {
    const fake = port();
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(persona("CARDS ENGINEERS")),
      ),
    ).toEqual({
      outcome: "refused",
      path: "personas[1].label",
      reason: "label_duplicate",
    });
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(
          persona("Payments engineers", { currentEmployers: [id(32)] }),
        ),
      ),
    ).toEqual({
      outcome: "refused",
      path: "personas[1]",
      reason: "spec_duplicate",
    });
    expect(fake.editAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("is not refused for the count when the policy maximum was lowered below it", async () => {
    const fake = port(
      contextOf({
        limits: { personasMax: 1, sourceCompaniesMax: 3 },
      }),
    );
    const result = await editAutonomousSourcingRolePersona(
      fake,
      editCommand(
        persona("Payments engineers", { titles: ["Senior Payments Engineer"] }),
      ),
    );
    expect(result.outcome).toBe("edited");
  });

  it("leaves a lock version that is no longer current to the door", async () => {
    const fake = port();
    fake.editAutonomousSourcingRolePersona.mockResolvedValueOnce({
      lockVersion: 4n,
      outcome: "replayed",
      versionId: id(211),
      versionNumber: 3,
    });
    const result = await editAutonomousSourcingRolePersona(
      fake,
      editCommand(persona("Payments engineers"), { expectedLockVersion: 0n }),
    );
    expect(result.outcome).toBe("replayed");
    expect(fake.editAutonomousSourcingRolePersona).toHaveBeenCalledTimes(1);
  });

  it.each([
    "unchanged",
    "stale",
    "company_not_offered",
    "label_duplicate",
    "idempotency_conflict",
    "spec_invalid",
  ] as const)("passes the door's %s through", async (outcome) => {
    const fake = port();
    const answer =
      outcome === "idempotency_conflict" || outcome === "spec_invalid"
        ? { outcome }
        : { lockVersion: 2n, outcome, versionId: id(201), versionNumber: 1 };
    fake.editAutonomousSourcingRolePersona.mockResolvedValueOnce(
      answer as never,
    );
    expect(
      await editAutonomousSourcingRolePersona(
        fake,
        editCommand(persona("Payments engineers (edited)")),
      ),
    ).toEqual(answer);
  });
});

describe("addAutonomousSourcingRolePersona", () => {
  it("adds the accepted persona", async () => {
    const fake = port();
    const result = await addAutonomousSourcingRolePersona(fake, {
      ...base,
      persona: persona("Risk engineers", { currentEmployers: [id(33)] }),
    });
    expect(result).toEqual({
      lockVersion: 1n,
      outcome: "added",
      personaId: id(110),
      versionId: id(210),
    });
    expect(
      fake.addAutonomousSourcingRolePersona.mock.calls[0]?.[0],
    ).toMatchObject({
      idempotencyKey: id(3),
      persona: { label: "Risk engineers" },
      roleId: id(10),
    });
  });

  it("refuses a malformed command, a missing band and a context refusal without a write", async () => {
    const fake = port();
    expect(
      await addAutonomousSourcingRolePersona(fake, {
        ...base,
        idempotencyKey: "x",
        persona: persona("Risk"),
      }),
    ).toEqual({ outcome: "invalid_request" });
    const noBand = port(contextOf({ seniorityBand: null }));
    expect(
      await addAutonomousSourcingRolePersona(noBand, {
        ...base,
        persona: persona("Risk"),
      }),
    ).toEqual({
      outcome: "refused",
      path: "persona",
      reason: "brief_not_ready",
    });
    const forbidden = port("actor_forbidden");
    expect(
      await addAutonomousSourcingRolePersona(forbidden, {
        ...base,
        persona: persona("Risk"),
      }),
    ).toEqual({ outcome: "actor_forbidden" });
    for (const each of [fake, noBand, forbidden]) {
      expect(each.addAutonomousSourcingRolePersona).not.toHaveBeenCalled();
    }
  });

  it("refuses the rules of the model's own output, the band and a company that is not offered", async () => {
    const fake = port();
    const refusals = [
      persona("Risk", { titles: ["Young Software Engineer"] }),
      persona("Risk", { experienceYears: { max: 15, min: 3 } }),
      // 34 is named by persona A, but a new persona may only name an offered company.
      persona("Risk", { currentEmployers: [id(34)] }),
      persona("Payments engineers", { currentEmployers: [id(33)] }),
    ];
    const results = [];
    for (const submitted of refusals) {
      results.push(
        await addAutonomousSourcingRolePersona(fake, {
          ...base,
          persona: submitted,
        }),
      );
    }
    expect(results).toEqual([
      {
        outcome: "refused",
        path: "spec.titles[0]",
        reason: "protected_attribute",
      },
      {
        outcome: "refused",
        path: "spec.experienceYears",
        reason: "outside_seniority_band",
      },
      {
        outcome: "refused",
        path: "spec.currentEmployers[0]",
        reason: "employer_not_offered",
      },
      {
        outcome: "refused",
        path: "personas[2].label",
        reason: "label_duplicate",
      },
    ]);
    expect(fake.addAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("refuses an add at the policy maximum", async () => {
    const fake = port(
      contextOf({ limits: { personasMax: 2, sourceCompaniesMax: 3 } }),
    );
    expect(
      await addAutonomousSourcingRolePersona(fake, {
        ...base,
        persona: persona("Risk engineers", { currentEmployers: [id(33)] }),
      }),
    ).toEqual({
      outcome: "refused",
      path: "personas",
      reason: "persona_count",
    });
    expect(fake.addAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("does not count retired personas against the maximum or their labels", async () => {
    const fake = port(
      contextOf({
        limits: { personasMax: 2, sourceCompaniesMax: 3 },
        personas: [
          state(1, "Payments engineers"),
          state(2, "Cards engineers", {
            status: "retired",
            retiredReason: "member_retired",
          }),
        ],
      }),
    );
    const result = await addAutonomousSourcingRolePersona(fake, {
      ...base,
      persona: persona("Cards engineers", { currentEmployers: [id(33)] }),
    });
    expect(result.outcome).toBe("added");
  });

  it.each([
    "idempotency_conflict",
    "persona_count",
    "label_duplicate",
  ] as const)("passes the door's %s through", async (outcome) => {
    const fake = port();
    fake.addAutonomousSourcingRolePersona.mockResolvedValueOnce({
      outcome,
    } as never);
    expect(
      await addAutonomousSourcingRolePersona(fake, {
        ...base,
        persona: persona("Risk engineers", { currentEmployers: [id(33)] }),
      }),
    ).toEqual({ outcome });
  });
});

describe("retire, restore and release", () => {
  const change = { ...base, expectedLockVersion: 1n, personaId: id(101) };

  it("retires with a normalized note", async () => {
    const fake = port();
    const result = await retireAutonomousSourcingRolePersona(fake, {
      ...change,
      note: "  Not a fit for this search  ",
    });
    expect(result.outcome).toBe("retired");
    expect(
      fake.retireAutonomousSourcingRolePersona.mock.calls[0]?.[0],
    ).toMatchObject({
      note: "Not a fit for this search",
      personaId: id(101),
    });
  });

  it.each([
    ["an empty note", ""],
    ["a blank note", "   "],
    ["a note with a line break", "two\nlines"],
    ["a note with a control character", "bell\u0007"],
    [
      "a note over the limit",
      "n".repeat(autonomousSourcingRolePersonaRetireNoteLength + 1),
    ],
  ])("refuses %s without a call", async (_name, note) => {
    const fake = port();
    expect(
      await retireAutonomousSourcingRolePersona(fake, { ...change, note }),
    ).toEqual({ outcome: "refused", path: "note", reason: "note_invalid" });
    expect(fake.retireAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("accepts a note of exactly the limit", async () => {
    const fake = port();
    const result = await retireAutonomousSourcingRolePersona(fake, {
      ...change,
      note: "n".repeat(autonomousSourcingRolePersonaRetireNoteLength),
    });
    expect(result.outcome).toBe("retired");
  });

  it("checks the ids and the lock version of every command before a call", async () => {
    const fake = port();
    const bad = [
      { ...change, personaId: "x" },
      { ...change, expectedLockVersion: -1n },
      { ...change, idempotencyKey: "x" },
    ];
    for (const command of bad) {
      expect(
        await retireAutonomousSourcingRolePersona(fake, {
          ...command,
          note: "Out",
        }),
      ).toEqual({ outcome: "invalid_request" });
      expect(await restoreAutonomousSourcingRolePersona(fake, command)).toEqual(
        {
          outcome: "invalid_request",
        },
      );
      expect(await releaseAutonomousSourcingRolePersona(fake, command)).toEqual(
        {
          outcome: "invalid_request",
        },
      );
    }
    expect(fake.retireAutonomousSourcingRolePersona).not.toHaveBeenCalled();
    expect(fake.restoreAutonomousSourcingRolePersona).not.toHaveBeenCalled();
    expect(fake.releaseAutonomousSourcingRolePersona).not.toHaveBeenCalled();
  });

  it("restores and releases through the port with the command as given", async () => {
    const fake = port();
    expect(await restoreAutonomousSourcingRolePersona(fake, change)).toEqual({
      held: true,
      lockVersion: 3n,
      outcome: "restored",
      personaStatus: "active",
    });
    expect(await releaseAutonomousSourcingRolePersona(fake, change)).toEqual({
      held: false,
      lockVersion: 2n,
      outcome: "released",
      personaStatus: "active",
    });
    expect(fake.restoreAutonomousSourcingRolePersona).toHaveBeenCalledWith(
      change,
    );
    expect(fake.releaseAutonomousSourcingRolePersona).toHaveBeenCalledWith(
      change,
    );
  });

  it.each([
    "stale",
    "unchanged",
    "last_persona",
    "persona_count",
    "label_duplicate",
    "replayed",
  ] as const)(
    "passes the door's %s through with the persona's state",
    async (outcome) => {
      const fake = port();
      const answer = {
        held: true,
        lockVersion: 7n,
        outcome,
        personaStatus: "active" as const,
      };
      fake.retireAutonomousSourcingRolePersona.mockResolvedValueOnce(
        answer as never,
      );
      fake.restoreAutonomousSourcingRolePersona.mockResolvedValueOnce(
        answer as never,
      );
      fake.releaseAutonomousSourcingRolePersona.mockResolvedValueOnce(
        answer as never,
      );
      expect(
        await retireAutonomousSourcingRolePersona(fake, {
          ...change,
          note: "Out",
        }),
      ).toEqual(answer);
      expect(await restoreAutonomousSourcingRolePersona(fake, change)).toEqual(
        answer,
      );
      expect(await releaseAutonomousSourcingRolePersona(fake, change)).toEqual(
        answer,
      );
    },
  );
});

describe("the edit port", () => {
  it("has no model dependency", () => {
    const fake = port();
    expect(Object.keys(fake).sort()).toEqual([
      "addAutonomousSourcingRolePersona",
      "editAutonomousSourcingRolePersona",
      "loadAutonomousSourcingRolePersonaEditContext",
      "releaseAutonomousSourcingRolePersona",
      "restoreAutonomousSourcingRolePersona",
      "retireAutonomousSourcingRolePersona",
    ]);
  });
});
