import { describe, expect, it } from "vitest";

import {
  applyAcceptedRoleBrainDiff,
  decideRoleBrainDiffProposal,
  groundRoleBrainDiff,
  type RoleBrainDiffProviderOutput,
} from "../src/index.ts";

const changeSetId = "00000000-0000-4000-8000-000000000100";
const base = Object.freeze([
  Object.freeze({
    displayText: "Five years of TypeScript",
    ordinal: 0,
    section: "must_have" as const,
    stableKey: "must_have:1",
  }),
  Object.freeze({
    displayText: "Remote in Canada",
    ordinal: 0,
    section: "location_rule" as const,
    stableKey: "location_rule:1",
  }),
]);
const lines = Object.freeze([
  Object.freeze({
    id: "00000000-0000-4000-8000-000000000201",
    lineNumber: 1,
    text: "We now need seven years of TypeScript.",
  }),
  Object.freeze({
    id: "00000000-0000-4000-8000-000000000202",
    lineNumber: 2,
    text: "They must be in Toronto.",
  }),
]);

function output(
  proposals: RoleBrainDiffProviderOutput["proposals"],
): RoleBrainDiffProviderOutput {
  return Object.freeze({ proposals: Object.freeze(proposals) });
}

describe("groundRoleBrainDiff", () => {
  it("grounds add, change, and remove proposals without model-supplied IDs", () => {
    const result = groundRoleBrainDiff(
      changeSetId,
      output([
        {
          evidenceLineNumbers: [1],
          operation: "change",
          proposedDisplayText: "Seven years of TypeScript",
          section: "must_have",
          targetOrdinal: 1,
        },
        {
          evidenceLineNumbers: [2],
          operation: "remove",
          proposedDisplayText: null,
          section: "location_rule",
          targetOrdinal: 1,
        },
        {
          evidenceLineNumbers: [2],
          operation: "add",
          proposedDisplayText: "Toronto based",
          section: "location_rule",
          targetOrdinal: null,
        },
      ]),
      base,
      lines,
    );

    expect(result).toEqual({
      ok: true,
      value: [
        expect.objectContaining({
          beforeDisplayText: "Five years of TypeScript",
          resultStableKey: "must_have:1",
          targetStableKey: "must_have:1",
        }),
        expect.objectContaining({
          beforeDisplayText: "Remote in Canada",
          targetStableKey: "location_rule:1",
        }),
        expect.objectContaining({
          resultStableKey: `location_rule:weekly:${changeSetId}:3`,
          targetStableKey: null,
        }),
      ],
    });
  });

  it.each([
    {
      code: "role_brain_diff_unknown_target",
      proposal: {
        evidenceLineNumbers: [1],
        operation: "change" as const,
        proposedDisplayText: "New",
        section: "must_have" as const,
        targetOrdinal: 2,
      },
    },
    {
      code: "role_brain_diff_noop_change",
      proposal: {
        evidenceLineNumbers: [1],
        operation: "change" as const,
        proposedDisplayText: " Five years of TypeScript ",
        section: "must_have" as const,
        targetOrdinal: 1,
      },
    },
    {
      code: "role_brain_diff_evidence_out_of_range",
      proposal: {
        evidenceLineNumbers: [3],
        operation: "remove" as const,
        proposedDisplayText: null,
        section: "must_have" as const,
        targetOrdinal: 1,
      },
    },
  ])("rejects $code", ({ code, proposal }) => {
    expect(
      groundRoleBrainDiff(changeSetId, output([proposal]), base, lines),
    ).toEqual({ error: { code, kind: "validation" }, ok: false });
  });

  it("rejects duplicate targets and duplicate additions", () => {
    expect(
      groundRoleBrainDiff(
        changeSetId,
        output([
          {
            evidenceLineNumbers: [1],
            operation: "change",
            proposedDisplayText: "Seven years",
            section: "must_have",
            targetOrdinal: 1,
          },
          {
            evidenceLineNumbers: [1],
            operation: "remove",
            proposedDisplayText: null,
            section: "must_have",
            targetOrdinal: 1,
          },
        ]),
        base,
        lines,
      ),
    ).toEqual({
      error: { code: "role_brain_diff_duplicate_target", kind: "validation" },
      ok: false,
    });

    expect(
      groundRoleBrainDiff(
        changeSetId,
        output([
          {
            evidenceLineNumbers: [2],
            operation: "add",
            proposedDisplayText: "Toronto based",
            section: "location_rule",
            targetOrdinal: null,
          },
          {
            evidenceLineNumbers: [2],
            operation: "add",
            proposedDisplayText: "Ｔｏｒｏｎｔｏ ｂａｓｅｄ",
            section: "location_rule",
            targetOrdinal: null,
          },
        ]),
        base,
        lines,
      ),
    ).toEqual({
      error: {
        code: "role_brain_diff_duplicate_addition",
        kind: "validation",
      },
      ok: false,
    });
  });

  it("rejects duplicate evidence even when every line exists", () => {
    expect(
      groundRoleBrainDiff(
        changeSetId,
        output([
          {
            evidenceLineNumbers: [1, 1],
            operation: "change",
            proposedDisplayText: "Seven years of TypeScript",
            section: "must_have",
            targetOrdinal: 1,
          },
        ]),
        base,
        lines,
      ),
    ).toEqual({
      error: {
        code: "role_brain_diff_duplicate_evidence",
        kind: "validation",
      },
      ok: false,
    });
  });
});

describe("Role Brain diff decisions and projection", () => {
  it("makes identical decisions idempotent and conflicting decisions fail", () => {
    expect(decideRoleBrainDiffProposal("pending", "accepted")).toBe("applied");
    expect(decideRoleBrainDiffProposal("accepted", "accepted")).toBe(
      "replayed",
    );
    expect(decideRoleBrainDiffProposal("accepted", "rejected")).toBe(
      "conflict",
    );
  });

  it("applies accepted operations and ignores rejected operations", () => {
    const grounded = groundRoleBrainDiff(
      changeSetId,
      output([
        {
          evidenceLineNumbers: [1],
          operation: "change",
          proposedDisplayText: "Seven years of TypeScript",
          section: "must_have",
          targetOrdinal: 1,
        },
        {
          evidenceLineNumbers: [2],
          operation: "remove",
          proposedDisplayText: null,
          section: "location_rule",
          targetOrdinal: 1,
        },
        {
          evidenceLineNumbers: [2],
          operation: "add",
          proposedDisplayText: "Toronto based",
          section: "location_rule",
          targetOrdinal: null,
        },
      ]),
      base,
      lines,
    );
    if (!grounded.ok) throw new Error("fixture did not ground");

    expect(
      applyAcceptedRoleBrainDiff(base, [
        { ...grounded.value[0]!, decision: "accepted" },
        { ...grounded.value[1]!, decision: "rejected" },
        { ...grounded.value[2]!, decision: "accepted" },
      ]),
    ).toEqual([
      expect.objectContaining({
        displayText: "Seven years of TypeScript",
        stableKey: "must_have:1",
      }),
      expect.objectContaining({
        displayText: "Remote in Canada",
        stableKey: "location_rule:1",
      }),
      expect.objectContaining({
        displayText: "Toronto based",
        stableKey: `location_rule:weekly:${changeSetId}:3`,
      }),
    ]);
  });

  it("leaves the exact base unchanged when every proposal is rejected", () => {
    const grounded = groundRoleBrainDiff(
      changeSetId,
      output([
        {
          evidenceLineNumbers: [1],
          operation: "change",
          proposedDisplayText: "Seven years of TypeScript",
          section: "must_have",
          targetOrdinal: 1,
        },
        {
          evidenceLineNumbers: [2],
          operation: "remove",
          proposedDisplayText: null,
          section: "location_rule",
          targetOrdinal: 1,
        },
      ]),
      base,
      lines,
    );
    if (!grounded.ok) throw new Error("fixture did not ground");

    expect(
      applyAcceptedRoleBrainDiff(
        base,
        grounded.value.map((proposal) => ({
          ...proposal,
          decision: "rejected" as const,
        })),
      ),
    ).toEqual(base);
  });
});
