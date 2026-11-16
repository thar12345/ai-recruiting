import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
} from "@provena/agent-tools";
import { toolResultDataSchemas } from "@provena/contracts";
import { companyBrainSections, findPersonalDataMatches } from "@provena/domain";

import {
  FakeAgentToolPorts,
  agentToolContext,
  agentToolFakeCompanies,
  agentToolFakeIds as ids,
  syntheticPersonalData,
  syntheticPersonalDataValues,
  testUuid,
  type AgentToolFakeCompanyBrain,
  type AgentToolFakeOptions,
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "companies_get_brain",
)!;

const noFocus = { companyId: null, roleId: null };
const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

function read(
  options: AgentToolFakeOptions = {},
  input: unknown = { companyId: ids.companyA, section: null },
  scope: { companyId: string | null; roleId: string | null } = noFocus,
) {
  const ports = new FakeAgentToolPorts(options);
  const context = agentToolContext({ ports, scope });
  return {
    outcome: tool.execute(context, input, { openGates: runtimeGates }),
    ports,
  };
}

const brain = (
  items: AgentToolFakeCompanyBrain["items"],
  jobStatus: AgentToolFakeCompanyBrain["jobStatus"] = null,
): AgentToolFakeOptions => ({
  companyBrains: [{ companyId: ids.companyA, items, jobStatus }],
});

const warp = {
  ...(agentToolFakeCompanies[0] as (typeof agentToolFakeCompanies)[number]),
  name: "Warp Synthetic",
  slug: "warp-synthetic",
};

describe("companies_get_brain", () => {
  it("is strict-mode compatible, a read tool with no gate, scope or personal data", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "company_brain",
      scope: "none",
      tier: "read",
      version: 1,
    });
  });

  it("reads the Brain of a Company that has no Roles", async () => {
    const { outcome, ports } = read({
      companies: [warp],
      ...brain([
        { section: "what_they_do", text: "Builds developer terminals." },
        { section: "competitor", text: "Competes with Fabrikam Synthetic." },
        { section: "competitor", text: "Also competes with Tailspin." },
      ]),
      roles: [],
    });

    const result = await outcome;

    expect(ports.calls).toEqual([
      "loadCompanyIdentityById",
      "loadCompanyBrain",
    ]);
    expect(result.result).toMatchObject({
      data: {
        company: {
          companyId: ids.companyA,
          name: "Warp Synthetic",
          slug: "warp-synthetic",
        },
        contentState: "partial",
        itemCount: 3,
        research: "idle",
        section: null,
        truncated: false,
        versionNumber: 1,
      },
      replayed: false,
      status: "ok",
    });
    expect(result.model).toEqual({
      company: { companyId: ids.companyA, name: "Warp Synthetic" },
      contentState: "partial",
      itemCount: 3,
      items: [
        { section: "what_they_do", text: "Builds developer terminals." },
        { section: "competitor", text: "Competes with Fabrikam Synthetic." },
        { section: "competitor", text: "Also competes with Tailspin." },
      ],
      research: "idle",
      section: null,
      sections: companyBrainSections.map((section) => ({
        coverage:
          section === "what_they_do" || section === "competitor"
            ? "supported"
            : "unknown",
        itemCount:
          section === "competitor" ? 2 : section === "what_they_do" ? 1 : 0,
        section,
      })),
      truncated: false,
      versionNumber: 1,
    });
    expect(result.result.status === "ok" && result.result.data).toSatisfy(
      (data) => toolResultDataSchemas.company_brain.safeParse(data).success,
    );
  });

  it("reads a Company with no Brain as absent, with no research started", async () => {
    const { outcome } = read({}, { companyId: ids.companyB, section: null });

    const result = await outcome;

    expect(result.model).toEqual({
      company: { companyId: ids.companyB, name: "Contoso Synthetic" },
      contentState: "absent",
      itemCount: 0,
      items: [],
      research: "not_started",
      section: null,
      sections: [],
      truncated: false,
      versionNumber: null,
    });
  });

  it.each([
    ["pending", "pending"],
    ["processing", "processing"],
    ["failed", "failed"],
    ["dead_lettered", "dead_lettered"],
    ["succeeded", "idle"],
  ] as const)(
    "reports a %s research job as %s",
    async (jobStatus, research) => {
      const { outcome } = read(
        brain(
          [{ section: "what_they_do", text: "Builds terminals." }],
          jobStatus,
        ),
      );

      expect((await outcome).model).toMatchObject({ research });
    },
  );

  it("reports research that is running for a Company with no Brain yet", async () => {
    const { outcome } = read({
      companyBrains: [
        { companyId: ids.companyA, items: [], jobStatus: "pending" },
      ],
    });

    expect((await outcome).model).toMatchObject({
      contentState: "empty",
      research: "pending",
    });
  });

  it("gives every section's count but only the asked section's text", async () => {
    const { outcome } = read(
      brain([
        { section: "what_they_do", text: "Builds terminals." },
        { section: "competitor", text: "Competes with Fabrikam Synthetic." },
        { section: "competitor", text: "Also competes with Tailspin." },
        { section: "selling_point", text: "Series B." },
      ]),
      { companyId: ids.companyA, section: "competitor" },
    );

    const result = await outcome;

    expect(result.model).toMatchObject({
      itemCount: 4,
      items: [
        { section: "competitor", text: "Competes with Fabrikam Synthetic." },
        { section: "competitor", text: "Also competes with Tailspin." },
      ],
      section: "competitor",
      truncated: false,
    });
    const sections = (result.model as { sections: { itemCount: number }[] })
      .sections;
    expect(sections.map((entry) => entry.itemCount)).toEqual([
      1, 0, 2, 0, 0, 0, 0, 1, 0,
    ]);
  });

  it("takes the first item of every section before the second of any", async () => {
    const items = companyBrainSections.flatMap((section) => [
      { section, text: `${section} first` },
      { section, text: `${section} second` },
    ]);
    const { outcome } = read(brain(items));

    const model = (await outcome).model as {
      items: { text: string }[];
      truncated: boolean;
    };

    expect(model.items.slice(0, companyBrainSections.length)).toEqual(
      companyBrainSections.map((section) => ({
        section,
        text: `${section} first`,
      })),
    );
    expect(model.items).toHaveLength(items.length);
  });

  it("masks personal data in Brain text and keeps sources and ids out of every result", async () => {
    const { outcome } = read(
      brain([
        {
          section: "founders_and_team",
          text: `Reach ${syntheticPersonalData.emailAddress} or ${syntheticPersonalData.phoneNumber} via ${syntheticPersonalData.linkedInUrl}`,
        },
      ]),
    );

    const result = await outcome;

    const serialized = JSON.stringify(result);
    for (const value of syntheticPersonalDataValues) {
      expect(serialized).not.toContain(value);
    }
    expect(serialized).toContain("[redacted]");
    expect(findPersonalDataMatches(JSON.stringify(result.model))).toEqual([]);
    for (const leaked of [
      "sources.example.test",
      "Synthetic source title",
      "Synthetic Source",
      testUuid(9711),
      testUuid(9811),
      testUuid(9701),
      testUuid(9702),
      "stableKey",
      "sourceId",
      "itemId",
    ]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it("masks text that straddles the 600-character cut", async () => {
    const text = `${"w".repeat(590)} ${syntheticPersonalData.emailAddress} end`;
    const { outcome } = read(brain([{ section: "what_they_do", text }]));

    const result = await outcome;

    for (const value of syntheticPersonalDataValues) {
      expect(JSON.stringify(result)).not.toContain(value);
    }
    expect(result.model).toMatchObject({ truncated: true });
  });

  it("keeps 90 items of 1,500 characters inside 4 KiB and says it cut them", async () => {
    const items = companyBrainSections.flatMap((section) =>
      Array.from({ length: 10 }, () => ({
        section,
        text: "界".repeat(1_500),
      })),
    );
    const { outcome } = read(brain(items));

    const result = await outcome;

    expect(result.result.status).toBe("ok");
    expect(bytes(result.model)).toBeLessThanOrEqual(4_096);
    expect(result.model).toMatchObject({ itemCount: 90, truncated: true });
    if (result.result.status === "ok") {
      expect(
        toolResultDataSchemas.company_brain.safeParse(result.result.data)
          .success,
      ).toBe(true);
      expect(result.result.data).toMatchObject({
        itemCount: 90,
        truncated: true,
      });
    }
    expect(bytes(result.result)).toBeLessThan(16 * 1024);
  });

  it("keeps a long Company name inside the limit", async () => {
    const { outcome } = read({
      companies: [{ ...warp, name: "N".repeat(300) }],
      ...brain(
        companyBrainSections.flatMap((section) =>
          Array.from({ length: 10 }, () => ({
            section,
            text: "x".repeat(600),
          })),
        ),
      ),
    });

    const result = await outcome;

    expect(result.result.status).toBe("ok");
    expect(bytes(result.model)).toBeLessThanOrEqual(4_096);
  });

  describe("fails closed", () => {
    it("refuses a revoked Member pair without reading the Brain", async () => {
      const { outcome, ports } = read({
        scenarios: { loadCompanyIdentityById: "actor_forbidden" },
      });

      expect((await outcome).result).toEqual({
        code: "actor_forbidden",
        reason: "company_forbidden",
        status: "refused",
      });
      expect(ports.calls).toEqual(["loadCompanyIdentityById"]);
    });

    it("refuses a revoked Member pair at the Brain read", async () => {
      const { outcome } = read({
        scenarios: { loadCompanyBrain: "actor_forbidden" },
      });

      expect((await outcome).result).toEqual({
        code: "actor_forbidden",
        reason: "company_forbidden",
        status: "refused",
      });
    });

    it("refuses an unknown or archived Company", async () => {
      const unknown = await read(
        {},
        { companyId: testUuid(9999), section: null },
      ).outcome;
      const archived = await read({
        scenarios: { loadCompanyIdentityById: "not_found" },
      }).outcome;
      const archivedAtBrain = await read({
        scenarios: { loadCompanyBrain: "not_found" },
      }).outcome;

      for (const outcome of [unknown, archived, archivedAtBrain]) {
        expect(outcome.result).toEqual({
          code: "not_found",
          reason: "company_not_found",
          status: "refused",
        });
      }
    });

    it("refuses a Company outside the conversation's focus before any read", async () => {
      const { outcome, ports } = read(
        {},
        { companyId: ids.companyB, section: null },
        { companyId: ids.companyA, roleId: null },
      );

      expect((await outcome).result).toEqual({
        code: "scope_mismatch",
        reason: "company_outside_focus",
        status: "refused",
      });
      expect(ports.calls).toEqual([]);
    });

    it("refuses a section that is not one of the nine and a missing section", async () => {
      for (const input of [
        { companyId: ids.companyA, section: "pricing" },
        { companyId: ids.companyA },
        { companyId: "not-a-uuid", section: null },
      ]) {
        const { outcome, ports } = read({}, input);

        expect((await outcome).result).toMatchObject({
          code: "invalid_input",
          status: "refused",
        });
        expect(ports.calls).toEqual([]);
      }
    });

    it("reports a port that throws as unavailable without its message", async () => {
      const { outcome } = read({
        scenarios: { loadCompanyBrain: "throws" },
        thrownMessage: syntheticPersonalData.messageBody,
      });

      const result = await outcome;

      expect(result.result).toEqual({
        reason: "tool_failed",
        retryable: false,
        status: "unavailable",
      });
      expect(JSON.stringify(result)).not.toContain(
        syntheticPersonalData.messageBody,
      );
    });
  });
});
