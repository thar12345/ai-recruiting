// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import { corvidLabsVersion1, personaSample, personaTurns } from "./persona";

const personas = sampleSourcingByRole.fe.personas;

function fieldsOf(persona: (typeof personas)[number]) {
  return {
    titles: persona.titles.join(", "),
    experience: `${persona.experience.minYears}–${persona.experience.maxYears} years`,
    tenure: `${persona.minTenureMonths} months`,
    locations: persona.locations.join(", "),
  };
}

function partOf(id: string) {
  const turn = personaTurns.find((candidate) => candidate.id === id);

  return turn?.reply.parts[0];
}

describe("the persona sample", () => {
  it("mirrors the Corvid Labs persona in the sourcing sample", () => {
    const [corvid] = personas;

    expect(corvid).toBeDefined();
    expect(personaSample.name).toBe(corvid?.company);
    expect(personaSample.version).toBe(corvid?.version);
    expect(personaSample.rationale).toBe(corvid?.rationale);
    expect(
      personaSample.fields.find(({ label }) => label === "titles")?.value,
    ).toBe(corvid?.titles.join(", "));
    expect(personaSample.origin).toEqual({
      kind: "agent",
      cycle: 3,
      roleBrainVersion: 3,
    });
  });

  it("changes exactly the fields that differ from the stored version 1", () => {
    const now = fieldsOf(personas[0]!);
    const before = fieldsOf(corvidLabsVersion1);
    const differing = (Object.keys(now) as (keyof typeof now)[]).filter(
      (field) => now[field] !== before[field],
    );

    expect(corvidLabsVersion1.version).toBe(1);
    expect(personaSample.changes.map(({ field }) => field).toSorted()).toEqual(
      differing.toSorted(),
    );
    for (const change of personaSample.changes) {
      const field = change.field as keyof typeof now;

      expect(change.before).toBe(before[field]);
      expect(change.after).toBe(now[field]);
    }
  });

  it("shows Quillpay on its first version, minimum tenure included", () => {
    const part = partOf("persona.first-version");

    expect(part).toMatchObject({
      kind: "persona",
      data: { name: "Quillpay", version: 1, changes: [] },
    });
    expect(JSON.stringify(part)).toContain("12 months");
  });

  it("counts the personas in the in-chat answer", () => {
    const turn = personaTurns.find(({ id }) => id === "persona.ranked-first");

    expect(turn?.reply.text).toBe(
      `${personas.length} personas for Founding Engineer · String. Here's the one ranked first:`,
    );
    expect(turn?.reply.checked).toEqual(["Sourcing › Personas"]);
  });

  it("routes every example prompt to its own turn", () => {
    for (const turn of personaTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("keeps the Quillpay phrasing off the ranked-first answer", () => {
    expect(matchV2ChatTurn("Show the Quillpay persona")?.id).toBe(
      "persona.first-version",
    );
    expect(matchV2ChatTurn("Show the personas")?.id).toBe(
      "persona.ranked-first",
    );
  });
});
