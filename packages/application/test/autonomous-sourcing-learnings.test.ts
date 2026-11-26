import {
  autonomousSourcingProtectedAttributeCategories,
  type AutonomousSourcingProtectedAttributeCategory,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  editAutonomousSourcingLearnings,
  loadAutonomousSourcingLearnings,
  type EditAutonomousSourcingLearningsCommand,
  type EditAutonomousSourcingLearningsPortResult,
  type LoadAutonomousSourcingLearningsPortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(8), actorMemberId: id(7) };

function command(
  texts: readonly string[],
  overrides: Partial<EditAutonomousSourcingLearningsCommand> = {},
): EditAutonomousSourcingLearningsCommand {
  return {
    ...actor,
    correlationId: id(11),
    expectedLockVersion: 3n,
    expectedVersionId: id(21),
    idempotencyKey: id(12),
    lines: texts.map((text) => ({ sourceLineId: null, text })),
    roleId: id(9),
    ...overrides,
  };
}

function answer(
  overrides: Partial<EditAutonomousSourcingLearningsPortResult> = {},
): EditAutonomousSourcingLearningsPortResult {
  return {
    lineLimit: 15,
    lockVersion: 4n,
    outcome: "edited",
    versionId: id(22),
    versionNumber: 4,
    wasReplayed: false,
    ...overrides,
  };
}

describe("loading a Role's learnings", () => {
  it("hands the actor and the Role to the port and returns what it reads", async () => {
    const loaded: LoadAutonomousSourcingLearningsPortResult = {
      outcome: "loaded",
      view: {
        createdAt: null,
        createdByName: null,
        examples: [],
        limits: { examples: 10, lineMaxLength: 300, lines: 15 },
        lines: [],
        lockVersion: 0n,
        source: null,
        versionId: null,
        versionNumber: null,
      },
    };
    const read = vi.fn(async () => loaded);
    expect(
      await loadAutonomousSourcingLearnings(
        { loadAutonomousSourcingLearnings: read },
        actor,
        id(9),
      ),
    ).toBe(loaded);
    expect(read).toHaveBeenCalledWith(actor, id(9));
  });
});

describe("saving a Role's learnings", () => {
  it("normalises every line and hands the whole command to the port", async () => {
    const edit = vi.fn(async () => answer());
    const result = await editAutonomousSourcingLearnings(
      { editAutonomousSourcingLearnings: edit },
      command(["  Prefers  founders  ", "Likes consulting"], {
        lines: [
          { sourceLineId: id(31), text: "  Prefers  founders  " },
          { sourceLineId: null, text: "Likes\tconsulting" },
        ],
      }),
    );
    expect(result).toEqual({
      lockVersion: 4n,
      outcome: "edited",
      versionId: id(22),
      versionNumber: 4,
      wasReplayed: false,
    });
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit).toHaveBeenCalledWith({
      ...command([]),
      lines: [
        { sourceLineId: id(31), text: "Prefers founders" },
        { sourceLineId: null, text: "Likes consulting" },
      ],
    });
  });

  it("passes the door's outcomes through with the version now in force", async () => {
    for (const outcome of [
      "replayed",
      "unchanged",
      "stale",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "idempotency_conflict",
    ] as const) {
      const edit = vi.fn(async () =>
        answer({ outcome, wasReplayed: outcome === "replayed" }),
      );
      expect(
        await editAutonomousSourcingLearnings(
          { editAutonomousSourcingLearnings: edit },
          command(["One line"]),
        ),
      ).toEqual({
        lockVersion: 4n,
        outcome,
        versionId: id(22),
        versionNumber: 4,
        wasReplayed: outcome === "replayed",
      });
    }
  });

  it("answers too_many_lines with the limit the door read", async () => {
    const edit = vi.fn(async () =>
      answer({
        lineLimit: 3,
        lockVersion: null,
        outcome: "too_many_lines",
        versionId: null,
        versionNumber: null,
      }),
    );
    expect(
      await editAutonomousSourcingLearnings(
        { editAutonomousSourcingLearnings: edit },
        command(["a", "b", "c", "d"]),
      ),
    ).toEqual({ limit: 3, outcome: "too_many_lines" });
  });

  it("refuses more lines than the table ceiling without calling the port", async () => {
    const edit = vi.fn(async () => answer());
    expect(
      await editAutonomousSourcingLearnings(
        { editAutonomousSourcingLearnings: edit },
        command(Array.from({ length: 51 }, (_, index) => `Line ${index}`)),
      ),
    ).toEqual({ limit: 50, outcome: "too_many_lines" });
    expect(edit).not.toHaveBeenCalled();
  });

  it.each([
    [["One", "  "], { index: 1, outcome: "empty_line" }],
    [["x".repeat(301)], { index: 0, outcome: "line_too_long" }],
    [
      ["Same line", "Other", "same  LINE"],
      { firstIndex: 0, index: 2, outcome: "duplicate_line" },
    ],
  ] as const)(
    "refuses %j without calling the port",
    async (texts, expected) => {
      const edit = vi.fn(async () => answer());
      expect(
        await editAutonomousSourcingLearnings(
          { editAutonomousSourcingLearnings: edit },
          command(texts),
        ),
      ).toEqual(expected);
      expect(edit).not.toHaveBeenCalled();
    },
  );

  const examples: Record<AutonomousSourcingProtectedAttributeCategory, string> =
    {
      age_or_gender: "Prefers women under 35",
      disability: "Avoids anyone with a disability",
      marital_or_family_status: "Prefers candidates without children",
      pregnancy: "Avoid candidates who are pregnant",
      race_or_ethnicity: "Wants people of colour only",
      religion: "Should be religious",
      sexual_orientation: "Prefers gay candidates",
    };

  it.each(autonomousSourcingProtectedAttributeCategories)(
    "names %s and never calls the port",
    async (category) => {
      const edit = vi.fn(async () => answer());
      expect(
        await editAutonomousSourcingLearnings(
          { editAutonomousSourcingLearnings: edit },
          command(["Has run a payments team", examples[category]]),
        ),
      ).toEqual({
        findings: [{ category, index: 1 }],
        outcome: "protected_attribute",
      });
      expect(edit).not.toHaveBeenCalled();
    },
  );

  it("screens every line, including one the Member did not change", async () => {
    const edit = vi.fn(async () => answer());
    expect(
      await editAutonomousSourcingLearnings(
        { editAutonomousSourcingLearnings: edit },
        command(["Should be religious", "Fine line", "Has kids at home"], {
          lines: [
            { sourceLineId: id(31), text: "Should be religious" },
            { sourceLineId: id(32), text: "Fine line" },
            { sourceLineId: null, text: "Has kids at home" },
          ],
        }),
      ),
    ).toEqual({
      findings: [
        { category: "religion", index: 0 },
        { category: "marital_or_family_status", index: 2 },
      ],
      outcome: "protected_attribute",
    });
    expect(edit).not.toHaveBeenCalled();
  });

  it("screens the normalised line, not the raw one", async () => {
    const edit = vi.fn(async () => answer());
    expect(
      await editAutonomousSourcingLearnings(
        { editAutonomousSourcingLearnings: edit },
        command(["Prefers   gay\n  candidates"]),
      ),
    ).toEqual({
      findings: [{ category: "sexual_orientation", index: 0 }],
      outcome: "protected_attribute",
    });
  });

  it("saves a line about a language, a nationality or a place", async () => {
    const edit = vi.fn(async () => answer());
    const texts = [
      "Must speak fluent German and be based in Berlin",
      "Needs a Canadian work permit",
      "Native English speaker",
    ];
    expect(
      (
        await editAutonomousSourcingLearnings(
          { editAutonomousSourcingLearnings: edit },
          command(texts),
        )
      ).outcome,
    ).toBe("edited");
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it("saves an empty list, which deletes every line", async () => {
    const edit = vi.fn(async () => answer());
    expect(
      (
        await editAutonomousSourcingLearnings(
          { editAutonomousSourcingLearnings: edit },
          command([]),
        )
      ).outcome,
    ).toBe("edited");
    expect(edit).toHaveBeenCalledTimes(1);
  });
});
