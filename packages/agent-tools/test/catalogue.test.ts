import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

import { toolResultKinds } from "@provena/contracts";

import { proposalExecutors } from "../src/confirmation/index.js";
import {
  agentToolCatalogue,
  agentToolNeverCapabilities,
  modelToolSpec,
  runtimeGates,
  selectOfferedTools,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type AgentToolPorts,
  type RuntimeGate,
  type ToolFocus,
} from "../src/index.js";
import { ids } from "./support.js";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));
const applicationIndex = readFileSync(
  fileURLToPath(new URL("../../application/src/index.ts", import.meta.url)),
  "utf8",
);

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(directory, entry.name))
      : entry.name.endsWith(".ts")
        ? [join(directory, entry.name)]
        : [],
  );
}

/**
 * The model-facing input schema of every tool. A change to a hash needs a
 * `version` bump on the tool, and both land in this table in the same change,
 * so a reviewer sees the contract move.
 */
const schemaPins = [
  {
    name: "whoami",
    sha256: "32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e",
    version: 1,
  },
  {
    name: "companies_search",
    sha256: "c918d828ce821dc02a950fff57b9ee5fb6206327ab7451c5d0fc6bd332f30c83",
    version: 1,
  },
  {
    name: "companies_get",
    sha256: "472e414b83acfa4ee0eda09ff581f54564de1974695d754e80ea0a1c15cde79e",
    version: 1,
  },
  {
    name: "companies_get_brain",
    sha256: "0b1e5e31102942643597b426c3797298b7bb2182fac04770cccab7fdabd90f20",
    version: 1,
  },
  {
    name: "company_lookup",
    sha256: "12469d7961049ddcec4c112bb502c263fa04c056e7cced642ad1026dcd375fc1",
    version: 2,
  },
  {
    name: "roles_list",
    sha256: "871af73baf7025bb2079958f66e1342788c206b6ffb734778ebbd633ff95d9a9",
    version: 1,
  },
  {
    name: "roles_list_open",
    sha256: "32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e",
    version: 1,
  },
  {
    name: "roles_get",
    sha256: "7df7fd5737c0ad1286b7565677f96c8b251be76ff7fbcc98bb6714e910716883",
    version: 1,
  },
  {
    name: "roles_get_brief",
    sha256: "e49b231e4ecf6c67fd77f8d498a5121a5582148aae3cb78822fd9e134439b9ef",
    version: 1,
  },
  {
    name: "sourcing_list_packs",
    sha256: "32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e",
    version: 1,
  },
  {
    name: "sourcing_get_pack",
    sha256: "9b5e07829d15408114866dd9ad5909eb2a51b29e84df9a8902c7a77bb9dafcb6",
    version: 1,
  },
  {
    name: "sourcing_explain_run",
    sha256: "9b5e07829d15408114866dd9ad5909eb2a51b29e84df9a8902c7a77bb9dafcb6",
    version: 1,
  },
  {
    name: "sourcing_get_brief",
    sha256: "7df7fd5737c0ad1286b7565677f96c8b251be76ff7fbcc98bb6714e910716883",
    version: 1,
  },
  {
    name: "candidate_get_profile",
    sha256: "c5b41ef1969f62011f9ea8f761c366c08d3db2b4dd6ceffd1287035d5337ebc7",
    version: 1,
  },
  {
    name: "focus_set",
    sha256: "c134eb5daa89f2aabfb8e91b5760b15390ddf8409db44cb06c4c17ea7330fd57",
    version: 1,
  },
  {
    name: "conversation_rename",
    sha256: "4ee581473cde0619d27977a45b11597f013889373bf78420695201b5cda26de7",
    version: 1,
  },
  {
    name: "roles_create_draft",
    sha256: "a2599556dc19009fc353dcc3dddd0e5bbac835c6d2347dbe8a013df49e5e54aa",
    version: 1,
  },
  {
    name: "roles_propose_activation",
    sha256: "de2cbb320a9aefeb2bc95463ee06f5da997c8d5f452c2812bfa96bfc09f34f7a",
    version: 1,
  },
  {
    name: "roles_propose_archive",
    sha256: "af9801a57147f8de2139efe9227eba7cc6bd20ac266efa0e063effc4aaf0cb6d",
    version: 1,
  },
  {
    name: "sourcing_update_brief",
    sha256: "4da5632af0cd4cc8f08efa68dad98c81044cddce416b05d54197400943d70046",
    version: 2,
  },
  {
    name: "sourcing_ask_question",
    sha256: "e6c8858ab87f92a4ae35847ec4de17ca2d46a8b69d22dd70b1a5db2b4120c9e1",
    version: 2,
  },
  {
    name: "sourcing_propose_search",
    sha256: "659d841e0eb97745e78a9237c11b02cd12f3450d29d2233e7f795eab3bbf1ac5",
    version: 2,
  },
  {
    name: "sourcing_get_feedback",
    sha256: "24a16369777f337857f0759f7c13eadd1da51e8c0ca3500902a1278ca25e8d84",
    version: 1,
  },
  {
    name: "sourcing_find_more",
    sha256: "24a16369777f337857f0759f7c13eadd1da51e8c0ca3500902a1278ca25e8d84",
    version: 1,
  },
  {
    name: "sourcing_propose_decisions",
    sha256: "861933a99c043653c5f67a9bdec532f71e4eb46560f24193e837e7acde716612",
    version: 1,
  },
  {
    name: "companies_create",
    sha256: "23787f74544811f148b3db5e99cc209a2ba0fa8cc603722e7284e2151e258b19",
    version: 1,
  },
  {
    name: "roles_request_transcript",
    sha256: "7df7fd5737c0ad1286b7565677f96c8b251be76ff7fbcc98bb6714e910716883",
    version: 1,
  },
] as const;

/**
 * What each tool declares. A tool that returns candidate data is tagged
 * `candidate` and runs only with a Role in focus; every other tool touches no
 * personal data. The confirm-tier tools are declared where they are tested.
 * Changing a row is a decision a reviewer should see.
 */
const declarations = [
  {
    name: "whoami",
    personalData: "none",
    resultKind: "member_identity",
    scope: "none",
    tier: "read",
  },
  {
    name: "companies_search",
    personalData: "none",
    resultKind: "company_list",
    scope: "none",
    tier: "read",
  },
  {
    name: "companies_get",
    personalData: "none",
    resultKind: "company_detail",
    scope: "none",
    tier: "read",
  },
  {
    name: "companies_get_brain",
    personalData: "none",
    resultKind: "company_brain",
    scope: "none",
    tier: "read",
  },
  {
    name: "company_lookup",
    personalData: "none",
    resultKind: "company_lookup_results",
    scope: "none",
    tier: "ai_work",
  },
  {
    name: "roles_list",
    personalData: "none",
    resultKind: "role_list",
    scope: "none",
    tier: "read",
  },
  {
    name: "roles_list_open",
    personalData: "none",
    resultKind: "role_choice",
    scope: "company",
    tier: "read",
  },
  {
    name: "roles_get",
    personalData: "none",
    resultKind: "role_detail",
    scope: "none",
    tier: "read",
  },
  {
    name: "roles_get_brief",
    personalData: "none",
    resultKind: "role_brief",
    scope: "none",
    tier: "read",
  },
  {
    name: "sourcing_list_packs",
    personalData: "none",
    resultKind: "sourcing_pack_list",
    scope: "role",
    tier: "read",
  },
  {
    name: "sourcing_get_pack",
    personalData: "candidate",
    resultKind: "sourcing_pack",
    scope: "role",
    tier: "read",
  },
  {
    name: "sourcing_explain_run",
    personalData: "none",
    resultKind: "sourcing_run_verdicts",
    scope: "role",
    tier: "read",
  },
  {
    name: "sourcing_get_brief",
    personalData: "none",
    resultKind: "sourcing_brief",
    scope: "role",
    tier: "read",
  },
  {
    name: "candidate_get_profile",
    personalData: "candidate",
    resultKind: "candidate_profile",
    scope: "role",
    tier: "read",
  },
  {
    name: "focus_set",
    personalData: "none",
    resultKind: "conversation_focus",
    scope: "none",
    tier: "internal_edit",
  },
  {
    name: "conversation_rename",
    personalData: "none",
    resultKind: "conversation_title",
    scope: "none",
    tier: "internal_edit",
  },
  {
    name: "roles_create_draft",
    personalData: "none",
    resultKind: "role_draft",
    scope: "company",
    tier: "internal_edit",
  },
  {
    name: "sourcing_update_brief",
    personalData: "none",
    resultKind: "sourcing_brief",
    scope: "role",
    tier: "internal_edit",
  },
  {
    name: "sourcing_ask_question",
    personalData: "none",
    resultKind: "sourcing_question",
    scope: "role",
    tier: "internal_edit",
  },
  {
    name: "sourcing_get_feedback",
    personalData: "none",
    resultKind: "sourcing_feedback",
    scope: "role",
    tier: "read",
  },
  {
    name: "roles_request_transcript",
    personalData: "none",
    resultKind: "role_transcript_request",
    scope: "role",
    tier: "read",
  },
] as const;

/** The tools that propose a paid or irreversible action for a Member to confirm. */
const confirmTierTools = [
  "roles_propose_activation",
  "roles_propose_archive",
  "companies_create",
  "sourcing_find_more",
  "sourcing_propose_search",
  "sourcing_propose_decisions",
];
const confirmTiers = [
  "spend",
  "reach_people",
  "hard_to_undo",
  "candidate_decision",
];

describe("the agent tool catalogue", () => {
  it("has unique, well-formed names and known result kinds", () => {
    const names = agentToolCatalogue.map((tool) => tool.name);

    expect(new Set(names).size).toBe(names.length);
    for (const tool of agentToolCatalogue) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]{2,63}$/u);
      expect(toolResultKinds).toContain(tool.resultKind);
      expect(Number.isInteger(tool.version) && tool.version >= 1).toBe(true);
      expect(tool.description.length).toBeGreaterThan(20);
    }
    expect(Object.isFrozen(agentToolCatalogue)).toBe(true);
  });

  it("declares every other tool with its gates, scope, kind and personal data, gate-free unless it names one", () => {
    expect(
      agentToolCatalogue
        .filter((tool) => !confirmTierTools.includes(tool.name))
        .map((tool) => ({
          gates: tool.gates,
          name: tool.name,
          personalData: tool.personalData,
          resultKind: tool.resultKind,
          scope: tool.scope,
          tier: tool.tier,
        })),
    ).toEqual(
      declarations.map((declaration) => ({ gates: [], ...declaration })),
    );
  });

  it("offers the sourcing and candidate tools only with a Role in focus", () => {
    const names = (focus: ToolFocus) =>
      selectOfferedTools({
        catalogue: agentToolCatalogue,
        focus,
        gates: [],
      }).map((tool) => tool.name);
    const sourcing = [
      "sourcing_list_packs",
      "sourcing_get_pack",
      "sourcing_explain_run",
      "sourcing_get_brief",
      "sourcing_update_brief",
      "sourcing_ask_question",
      "candidate_get_profile",
    ];

    for (const focus of [
      { companyId: null, roleId: null },
      { companyId: ids.companyA, roleId: null },
    ]) {
      expect(names(focus)).toContain("roles_get_brief");
      for (const name of sourcing) expect(names(focus)).not.toContain(name);
    }
    for (const focus of [
      { companyId: null, roleId: ids.roleA },
      { companyId: ids.companyA, roleId: ids.roleA },
    ]) {
      for (const name of ["roles_get_brief", ...sourcing]) {
        expect(names(focus)).toContain(name);
      }
    }
  });

  it("offers the Company Brain read in every focus, with no Role and no gate open", () => {
    for (const focus of [
      { companyId: null, roleId: null },
      { companyId: ids.companyA, roleId: null },
      { companyId: null, roleId: ids.roleA },
      { companyId: ids.companyA, roleId: ids.roleA },
    ]) {
      expect(
        selectOfferedTools({
          catalogue: agentToolCatalogue,
          focus,
          gates: [],
        }).map((tool) => tool.name),
      ).toContain("companies_get_brain");
    }
  });

  it("offers the Role picker and the draft Role tool only with a Company in focus", () => {
    const names = (focus: ToolFocus) =>
      selectOfferedTools({
        catalogue: agentToolCatalogue,
        focus,
        gates: [],
      }).map((tool) => tool.name);
    const companyTools = ["roles_list_open", "roles_create_draft"];

    for (const name of companyTools) {
      expect(names({ companyId: null, roleId: null })).not.toContain(name);
      expect(names({ companyId: null, roleId: ids.roleA })).not.toContain(name);
      expect(names({ companyId: ids.companyA, roleId: null })).toContain(name);
      expect(names({ companyId: ids.companyA, roleId: ids.roleA })).toContain(
        name,
      );
    }
  });

  it("declares sourcing_propose_search as a Role-scoped spend tool behind the exa_search gate", () => {
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === "sourcing_propose_search",
    );

    expect(tool).toMatchObject({
      gates: ["exa_search"],
      personalData: "none",
      resultKind: "sourcing_search_proposal",
      scope: "role",
      tier: "spend",
    });
  });

  it("declares sourcing_find_more as a Role-scoped spend tool behind the exa_search gate", () => {
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === "sourcing_find_more",
    );

    expect(tool).toMatchObject({
      gates: ["exa_search"],
      personalData: "none",
      resultKind: "sourcing_find_more_proposal",
      scope: "role",
      tier: "spend",
    });
  });

  it.each([
    ["roles_propose_activation", "role_activation_proposal"],
    ["roles_propose_archive", "role_archive_proposal"],
  ])(
    "declares %s as a Role-scoped hard-to-undo tool with no gate",
    (name, resultKind) => {
      const tool = agentToolCatalogue.find(
        (candidate) => candidate.name === name,
      );

      expect(tool).toMatchObject({
        gates: [],
        personalData: "none",
        resultKind,
        scope: "role",
        tier: "hard_to_undo",
      });
    },
  );

  it("offers the Role status proposals only with a Role in focus, whatever the gates", () => {
    const names = (focus: ToolFocus, gates: readonly RuntimeGate[]) =>
      selectOfferedTools({ catalogue: agentToolCatalogue, focus, gates }).map(
        (tool) => tool.name,
      );

    for (const gates of [[], runtimeGates]) {
      for (const name of [
        "roles_propose_activation",
        "roles_propose_archive",
      ]) {
        expect(names({ companyId: null, roleId: null }, gates)).not.toContain(
          name,
        );
        expect(
          names({ companyId: ids.companyA, roleId: null }, gates),
        ).not.toContain(name);
        expect(
          names({ companyId: ids.companyA, roleId: ids.roleA }, gates),
        ).toContain(name);
      }
    }
  });

  it("declares sourcing_propose_decisions as a Role-scoped candidate-decision tool with no gate", () => {
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === "sourcing_propose_decisions",
    );

    expect(tool).toMatchObject({
      gates: [],
      personalData: "candidate",
      resultKind: "candidate_decision_proposal",
      scope: "role",
      tier: "candidate_decision",
    });
  });

  it("offers sourcing_propose_decisions only with a Role in focus, whatever the gates", () => {
    const names = (focus: ToolFocus, gates: readonly RuntimeGate[]) =>
      selectOfferedTools({ catalogue: agentToolCatalogue, focus, gates }).map(
        (tool) => tool.name,
      );

    for (const gates of [[], runtimeGates]) {
      expect(names({ companyId: null, roleId: null }, gates)).not.toContain(
        "sourcing_propose_decisions",
      );
      expect(
        names({ companyId: ids.companyA, roleId: null }, gates),
      ).not.toContain("sourcing_propose_decisions");
      expect(
        names({ companyId: ids.companyA, roleId: ids.roleA }, gates),
      ).toContain("sourcing_propose_decisions");
    }
  });

  it("declares companies_create as a gate-free hard-to-undo tool that needs no focus", () => {
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === "companies_create",
    );

    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "company_create_proposal",
      scope: "none",
      tier: "hard_to_undo",
    });
    expect(tool?.description.length).toBeLessThan(200);
  });

  it("offers companies_create with any focus and every runtime gate closed or open", () => {
    const focuses: readonly ToolFocus[] = [
      { companyId: null, roleId: null },
      { companyId: ids.companyA, roleId: null },
      { companyId: null, roleId: ids.roleA },
      { companyId: ids.companyA, roleId: ids.roleA },
    ];
    for (const focus of focuses) {
      for (const gates of [[], runtimeGates]) {
        expect(
          selectOfferedTools({
            catalogue: agentToolCatalogue,
            focus,
            gates,
          }).map((tool) => tool.name),
        ).toContain("companies_create");
      }
    }
  });

  it("declares roles_request_transcript as a gate-free Role-scoped read tool that is offered only with a Role in focus", () => {
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === "roles_request_transcript",
    );

    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "role_transcript_request",
      scope: "role",
      tier: "read",
    });
    expect(tool?.description.length).toBeLessThan(300);

    for (const gates of [[], runtimeGates]) {
      for (const [focus, offered] of [
        [{ companyId: null, roleId: null }, false],
        [{ companyId: ids.companyA, roleId: null }, false],
        [{ companyId: null, roleId: ids.roleA }, true],
        [{ companyId: ids.companyA, roleId: ids.roleA }, true],
      ] as const) {
        expect(
          selectOfferedTools({
            catalogue: agentToolCatalogue,
            focus,
            gates,
          }).map((candidate) => candidate.name),
        ).toEqual(
          offered
            ? expect.arrayContaining(["roles_request_transcript"])
            : expect.not.arrayContaining(["roles_request_transcript"]),
        );
      }
    }
  });

  it("offers company_lookup with every runtime gate closed, and withholds the paid search tools", () => {
    const names = selectOfferedTools({
      catalogue: agentToolCatalogue,
      focus: { companyId: ids.companyA, roleId: ids.roleA },
      gates: [],
    }).map((tool) => tool.name);

    expect(names).toContain("company_lookup");
    expect(names).not.toContain("sourcing_propose_search");
    expect(names).not.toContain("sourcing_find_more");
  });

  it("gives every confirm-tier tool an executor of its name, version and gates, and every executor a tool", () => {
    const confirmTools = agentToolCatalogue.filter((tool) =>
      confirmTiers.includes(tool.tier),
    );

    expect(confirmTools.map((tool) => tool.name).toSorted()).toEqual(
      confirmTierTools.toSorted(),
    );
    expect(Object.keys(proposalExecutors).toSorted()).toEqual(
      confirmTierTools.toSorted(),
    );
    for (const tool of confirmTools) {
      const executor = Object.entries(proposalExecutors).find(
        ([name]) => name === tool.name,
      )?.[1];

      expect(executor?.name, tool.name).toBe(tool.name);
      expect(executor?.version, tool.name).toBe(tool.version);
      expect(executor?.gates, tool.name).toEqual(tool.gates);
    }
  });

  it("keeps the confirmation out of everything but its own subpath", () => {
    const confirmationRoot = join(sourceRoot, "confirmation");
    const names = [
      "activateRole",
      "activateRoleForSourcing",
      "archiveRole",
      "beginAgentProposedAction",
      "loadAgentProposedActionOrigin",
      "settleAgentProposedAction",
      "AgentProposalConfirmationPort",
      "agent-proposal-confirmation",
      "approveAndRunSourcingProposal",
      "continueExaSourcingSearch",
      "requestExaSourcingRun",
      "requestSourcingRun",
      "executeProposedAction",
      "proposalExecutors",
      "approveReviewedCandidate",
      "rejectReviewedCandidate",
      "confirmation/",
    ];

    for (const file of sourceFiles(sourceRoot)) {
      if (file.startsWith(confirmationRoot)) continue;
      const text = readFileSync(file, "utf8");

      for (const name of names) {
        expect(text, `${file} mentions ${name}`).not.toContain(name);
      }
    }
    const packageJson = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../package.json", import.meta.url)),
        "utf8",
      ),
    ) as { exports: Record<string, string> };

    expect(packageJson.exports).toEqual({
      ".": "./src/index.ts",
      "./confirmation": "./src/confirmation/index.ts",
    });
  });

  it("gives a tool no way to reach the confirmation through its ports", () => {
    expectTypeOf<
      Extract<
        keyof AgentToolPorts,
        | "beginAgentProposedAction"
        | "loadAgentProposedActionOrigin"
        | "settleAgentProposedAction"
        | "dismissAgentProposedAction"
      >
    >().toBeNever();
    expectTypeOf<AgentToolPorts>().not.toHaveProperty(
      "beginAgentProposedAction",
    );
    expectTypeOf<AgentToolPorts>().not.toHaveProperty(
      "settleAgentProposedAction",
    );
    expectTypeOf<AgentToolPorts>().not.toHaveProperty(
      "createAgentProposedAction",
    );
  });

  it("gives every tool a strict-compatible model schema", () => {
    for (const tool of agentToolCatalogue) {
      const schema = toModelJsonSchema(tool);

      expect(strictModelSchemaProblems(schema), tool.name).toEqual([]);
      expect(schema).not.toHaveProperty("$schema");
      expect(schema).toMatchObject({
        additionalProperties: false,
        type: "object",
      });
    }
  });

  it("detects a schema that strict mode would reject", () => {
    const loose = z.toJSONSchema(
      z.object({
        optional: z.string().optional(),
        rows: z.array(z.string()).nullable(),
      }),
      { io: "input" },
    );

    expect(strictModelSchemaProblems(loose)).not.toEqual([]);
  });

  it("rejects the keywords strict mode does not support and allows anyOf", () => {
    const strict = (extra: Record<string, unknown>) => ({
      additionalProperties: false,
      properties: { value: { type: "string", ...extra } },
      required: ["value"],
      type: "object",
    });
    const twoPatterns = z.toJSONSchema(
      z.strictObject({ value: z.string().regex(/^a/u).regex(/b$/u) }),
      { io: "input" },
    );
    const union = z.toJSONSchema(
      z.strictObject({
        value: z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("a") }),
          z.strictObject({ kind: z.literal("b") }),
        ]),
      }),
      { io: "input" },
    );

    expect(JSON.stringify(twoPatterns)).toContain("allOf");
    expect(strictModelSchemaProblems(twoPatterns)).toEqual([
      "$.properties.value: allOf is rejected by strict mode",
    ]);
    expect(strictModelSchemaProblems(union).join()).toContain(
      "oneOf is rejected by strict mode",
    );
    for (const keyword of [
      "allOf",
      "oneOf",
      "not",
      "if",
      "then",
      "else",
      "dependentSchemas",
      "dependentRequired",
      "patternProperties",
    ]) {
      expect(strictModelSchemaProblems(strict({ [keyword]: {} }))).toEqual([
        `$.properties.value: ${keyword} is rejected by strict mode`,
      ]);
    }
    expect(
      strictModelSchemaProblems(
        z.toJSONSchema(z.strictObject({ value: z.string().nullable() }), {
          io: "input",
        }),
      ),
    ).toEqual([]);
  });

  it("does not mistake a property named like a keyword for the keyword", () => {
    const schema = {
      additionalProperties: false,
      properties: { not: { type: "string" }, if: { type: "string" } },
      required: ["if", "not"],
      type: "object",
    };

    expect(strictModelSchemaProblems(schema)).toEqual([]);
  });

  it("pins each tool's schema to a version", () => {
    expect(agentToolCatalogue.map((tool) => tool.name)).toEqual(
      schemaPins.map((pin) => pin.name),
    );
    for (const tool of agentToolCatalogue) {
      const pin = schemaPins.find((candidate) => candidate.name === tool.name);
      const sha256 = createHash("sha256")
        .update(JSON.stringify(toModelJsonSchema(tool)))
        .digest("hex");

      expect(
        { name: tool.name, sha256, version: tool.version },
        `${tool.name}: the model schema changed; bump its version and update the pin`,
      ).toEqual(pin);
    }
  });

  it("never imports a never capability or the whole application namespace", () => {
    for (const file of sourceFiles(sourceRoot)) {
      const text = readFileSync(file, "utf8");
      if (file.endsWith("never-capabilities.ts")) continue;

      expect(text, file).not.toMatch(/import\s+\*\s+as/u);
      expect(text, file).not.toMatch(/export\s+\*\s+from/u);
      for (const name of agentToolNeverCapabilities) {
        expect(text, `${file} mentions ${name}`).not.toMatch(
          new RegExp(`\\b${name}\\b`, "u"),
        );
      }
    }
  });

  it("names only exports the application barrel really has", () => {
    expect(new Set(agentToolNeverCapabilities).size).toBe(
      agentToolNeverCapabilities.length,
    );
    for (const name of agentToolNeverCapabilities) {
      expect(applicationIndex, name).toMatch(new RegExp(`\\b${name}\\b`, "u"));
    }
  });

  it("stays within the offered-tool budget for every focus and gate set", () => {
    const focuses: readonly ToolFocus[] = [
      { companyId: null, roleId: null },
      { companyId: ids.companyA, roleId: null },
      { companyId: null, roleId: ids.roleA },
      { companyId: ids.companyA, roleId: ids.roleA },
    ];
    let combinations = 0;
    for (const focus of focuses) {
      for (let mask = 0; mask < 2 ** runtimeGates.length; mask += 1) {
        const gates: RuntimeGate[] = runtimeGates.filter(
          (_gate, index) => (mask >> index) % 2 === 1,
        );
        const offered = selectOfferedTools({
          catalogue: agentToolCatalogue,
          focus,
          gates,
        });
        const specs = JSON.stringify(offered.map(modelToolSpec));

        expect(offered.length).toBeLessThanOrEqual(27);
        // 20,000: the owner raised the cap from 16,000 for the rest of milestone 3 when
        // sourcing_propose_search took the offered tools to 16,047 characters;
        // sourcing_find_more and sourcing_get_feedback took the worst case (Company
        // and Role in focus, only the exa_search gate open) to 17,698;
        // sourcing_propose_decisions took that worst case to 19,318.
        // 24,000 and 27 tools: the owner raised the caps on 2026-11-16 for the chat follow-ups PRO-595, PRO-596 and PRO-600.
        // 25,000: the owner raised the cap on 2026-11-16 for the question card tool (PRO-605).
        expect(specs.length).toBeLessThanOrEqual(25_000);
        combinations += 1;
      }
    }
    expect(combinations).toBe(256);
  });
});
