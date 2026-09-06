import { describe, expect, it } from "vitest";

import {
  campaignBodyLines,
  diffCampaignSequenceVersions,
  type CampaignBodyModel,
  type CampaignSequenceDiffStep,
  type CampaignSequenceLineChange,
} from "../src/index.js";

function paragraph(...children: readonly string[]): CampaignBodyModel[number] {
  return Object.freeze({
    children: Object.freeze(
      children.map((text) => Object.freeze({ kind: "text" as const, text })),
    ),
    kind: "paragraph" as const,
  });
}

function linkedParagraph(
  text: string,
  href: string,
  label: string,
): CampaignBodyModel[number] {
  return Object.freeze({
    children: Object.freeze([
      Object.freeze({ kind: "text" as const, text }),
      Object.freeze({
        children: Object.freeze([
          Object.freeze({ kind: "text" as const, text: label }),
        ]),
        href,
        kind: "link" as const,
      }),
    ]),
    kind: "paragraph" as const,
  });
}

function list(...items: readonly string[]): CampaignBodyModel[number] {
  return Object.freeze({
    items: Object.freeze(
      items.map((text) =>
        Object.freeze({
          children: Object.freeze([
            Object.freeze({ kind: "text" as const, text }),
          ]),
        }),
      ),
    ),
    kind: "list" as const,
  });
}

function step(
  dayOffset: number,
  subject: string | null,
  body: CampaignBodyModel,
): CampaignSequenceDiffStep {
  return Object.freeze({ body, dayOffset, subject });
}

function shape(
  changes: readonly CampaignSequenceLineChange[],
): readonly (readonly [string, string])[] {
  return changes.map((entry) => [entry.kind, entry.line.text] as const);
}

const reviewed = [
  step(0, "Two engineers at Warp", [
    paragraph("Hi {first_name},"),
    paragraph("We are hiring two backend engineers."),
  ]),
  step(3, null, [paragraph("Following up on the note above.")]),
] as const;

describe("campaignBodyLines", () => {
  it("reads a paragraph, a bullet and a break as one line each", () => {
    expect(
      campaignBodyLines([
        Object.freeze({
          children: Object.freeze([
            Object.freeze({ kind: "text" as const, text: "One" }),
            Object.freeze({ kind: "break" as const }),
            Object.freeze({ kind: "text" as const, text: "Two" }),
          ]),
          kind: "paragraph" as const,
        }),
        list("Three"),
      ]),
    ).toStrictEqual([
      { bullet: false, links: [], text: "One" },
      { bullet: false, links: [], text: "Two" },
      { bullet: true, links: [], text: "Three" },
    ]);
  });

  it("carries a link's address beside the words it wraps", () => {
    expect(
      campaignBodyLines([
        linkedParagraph("Read ", "https://warp.com/roles", "the role"),
      ]),
    ).toStrictEqual([
      {
        bullet: false,
        links: ["https://warp.com/roles"],
        text: "Read the role",
      },
    ]);
  });

  it("drops a line with no words and no links", () => {
    expect(campaignBodyLines([paragraph("   ")])).toStrictEqual([]);
  });
});

describe("diffCampaignSequenceVersions", () => {
  it("reports nothing changed when the copy is identical", () => {
    const diff = diffCampaignSequenceVersions(reviewed, reviewed);
    expect(diff.changed).toBe(false);
    expect(diff.steps.map((entry) => entry.kind)).toStrictEqual([
      "unchanged",
      "unchanged",
    ]);
  });

  it("names the one changed line and leaves the rest alone", () => {
    const diff = diffCampaignSequenceVersions(reviewed, [
      step(0, "Two engineers at Warp", [
        paragraph("Hi {first_name},"),
        paragraph("We are hiring three backend engineers."),
      ]),
      reviewed[1],
    ]);

    expect(diff.changed).toBe(true);
    expect(diff.steps[0]?.kind).toBe("changed");
    expect(shape(diff.steps[0]!.lines)).toStrictEqual([
      ["unchanged", "Hi {first_name},"],
      ["removed", "We are hiring two backend engineers."],
      ["added", "We are hiring three backend engineers."],
    ]);
    expect(diff.steps[1]?.kind).toBe("unchanged");
  });

  it("reads a changed address as a changed line even when the words are the same", () => {
    const diff = diffCampaignSequenceVersions(
      [
        step(0, "Subject", [
          linkedParagraph("Read ", "https://warp.com", "us"),
        ]),
      ],
      [
        step(0, "Subject", [
          linkedParagraph("Read ", "https://warp.com/about", "us"),
        ]),
      ],
    );

    expect(diff.changed).toBe(true);
    expect(shape(diff.steps[0]!.lines)).toStrictEqual([
      ["removed", "Read us"],
      ["added", "Read us"],
    ]);
    expect(diff.steps[0]!.lines[0]?.line.links).toStrictEqual([
      "https://warp.com",
    ]);
  });

  it("keeps an inserted paragraph to one addition rather than rewriting the step", () => {
    const diff = diffCampaignSequenceVersions(
      [step(0, "Subject", [paragraph("One"), paragraph("Three")])],
      [
        step(0, "Subject", [
          paragraph("One"),
          paragraph("Two"),
          paragraph("Three"),
        ]),
      ],
    );

    expect(shape(diff.steps[0]!.lines)).toStrictEqual([
      ["unchanged", "One"],
      ["added", "Two"],
      ["unchanged", "Three"],
    ]);
  });

  it("tells a bullet apart from a paragraph carrying the same words", () => {
    const diff = diffCampaignSequenceVersions(
      [step(0, "Subject", [paragraph("Remote-first")])],
      [step(0, "Subject", [list("Remote-first")])],
    );

    expect(diff.changed).toBe(true);
    expect(shape(diff.steps[0]!.lines)).toStrictEqual([
      ["removed", "Remote-first"],
      ["added", "Remote-first"],
    ]);
  });

  it("reports a moved day and a changed subject as changes of their own", () => {
    const diff = diffCampaignSequenceVersions(
      [step(0, "Two engineers at Warp", [paragraph("Hello")])],
      [step(2, "Two backend engineers", [paragraph("Hello")])],
    );

    expect(diff.steps[0]?.kind).toBe("changed");
    expect(diff.steps[0]?.dayOffset).toStrictEqual({
      changed: true,
      previous: 0,
      value: 2,
    });
    expect(diff.steps[0]?.subject).toStrictEqual({
      changed: true,
      previous: "Two engineers at Warp",
      value: "Two backend engineers",
    });
    expect(shape(diff.steps[0]!.lines)).toStrictEqual([["unchanged", "Hello"]]);
  });

  it("reports an added step as added and a removed one as removed", () => {
    const third = step(7, null, [paragraph("Last note.")]);

    const added = diffCampaignSequenceVersions(reviewed, [...reviewed, third]);
    expect(added.steps.map((entry) => entry.kind)).toStrictEqual([
      "unchanged",
      "unchanged",
      "added",
    ]);
    expect(shape(added.steps[2]!.lines)).toStrictEqual([
      ["added", "Last note."],
    ]);

    const removed = diffCampaignSequenceVersions(
      [...reviewed, third],
      reviewed,
    );
    expect(removed.steps.map((entry) => entry.kind)).toStrictEqual([
      "unchanged",
      "unchanged",
      "removed",
    ]);
    expect(shape(removed.steps[2]!.lines)).toStrictEqual([
      ["removed", "Last note."],
    ]);
  });

  it("keeps an unchanged field free of a previous value", () => {
    const diff = diffCampaignSequenceVersions(reviewed, reviewed);
    expect(diff.steps[0]?.subject).toStrictEqual({
      changed: false,
      value: "Two engineers at Warp",
    });
  });

  it("falls back to a wholesale replacement past the alignment budget", () => {
    const many = (word: string): CampaignBodyModel =>
      Object.freeze(
        Array.from({ length: 201 }, (_unused, index) =>
          paragraph(`${word} ${index}`),
        ),
      );

    const diff = diffCampaignSequenceVersions(
      [step(0, "Subject", many("before"))],
      [step(0, "Subject", many("before"))],
    );

    expect(diff.changed).toBe(true);
    expect(diff.steps[0]?.lines).toHaveLength(402);
    expect(
      diff.steps[0]?.lines.every(
        (entry, index) => entry.kind === (index < 201 ? "removed" : "added"),
      ),
    ).toBe(true);
  });
});
