// @vitest-environment node

import { describe, expect, it } from "vitest";

import { clarifyingQuestionSchema } from "@/features/v2/chat/parts/clarifying-question/schema";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";

import { v2ChatScriptedTurns } from ".";
import {
  sourcingSettingsApprovalsQuestion,
  sourcingSettingsPausedSample,
  sourcingSettingsProposals,
  sourcingSettingsSample,
  sourcingSettingsSpendCapQuestion,
  sourcingSettingsTurns,
} from "./sourcing-settings";

const questions = [
  sourcingSettingsApprovalsQuestion,
  sourcingSettingsSpendCapQuestion,
];

function lower(values: readonly string[]) {
  return values.map((value) => value.toLowerCase());
}

describe("sourcing settings sample data", () => {
  it("routes every example to its own turn through the real matcher", () => {
    for (const turn of sourcingSettingsTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("routes every clarifying option to the turn that answers it", () => {
    const answers = new Set(
      sourcingSettingsTurns.flatMap(({ examples }) => examples),
    );

    for (const question of questions) {
      for (const { prompt } of question.options) {
        expect(answers.has(prompt), prompt).toBe(true);
        expect(
          matchV2ChatTurn(prompt)?.id.startsWith("sourcing-settings."),
        ).toBe(true);
      }
    }
  });

  it("keeps each inline clarifying question valid under the question schema", () => {
    for (const question of questions) {
      expect(clarifyingQuestionSchema.safeParse(question).success).toBe(true);
      expect(question.options.length).toBeGreaterThanOrEqual(2);
      expect(question.options.length).toBeLessThanOrEqual(8);
      expect(
        new Set(lower(question.options.map(({ label }) => label))).size,
      ).toBe(question.options.length);
      expect(
        new Set(lower(question.options.map(({ prompt }) => prompt))).size,
      ).toBe(question.options.length);
    }
  });

  it("claims only phrasing about approvals per cycle, the weekly spend cap and the settings", () => {
    for (const phrase of [
      "Change approvals per cycle",
      "Change the weekly spend cap",
      "Show the sourcing settings",
      "Set approvals per cycle to 16",
      "Set the weekly spend cap to $80",
    ]) {
      expect(matchV2ChatTurn(phrase)?.id.startsWith("sourcing-settings.")).toBe(
        true,
      );
    }
    for (const phrase of [
      "Pause sourcing for this role",
      "Resume sourcing for this role",
      "Approve the strong candidates",
      "Is the Northwind outreach template ready to go?",
    ]) {
      expect(
        matchV2ChatTurn(phrase)?.id.startsWith("sourcing-settings."),
        phrase,
      ).toBe(false);
    }
  });

  it("keeps the turn and proposal the foundation shipped", () => {
    expect(
      matchV2ChatTurn("What are the sourcing settings for this role?")?.id,
    ).toBe("sourcing-settings.fe");
    expect(
      sourcingSettingsProposals.some(
        ({ id }) => id === "sourcing-settings.raise-spend-cap",
      ),
    ).toBe(true);
  });

  it("resolves every proposal a part or a turn opens", () => {
    const ids = new Set(sourcingSettingsProposals.map(({ id }) => id));
    const opened = [
      sourcingSettingsSample.proposalId,
      sourcingSettingsPausedSample.proposalId,
      ...sourcingSettingsTurns.flatMap(({ reply }) =>
        reply.parts.flatMap(({ kind, data }) => {
          const resolved = resolveV2ChatPart({ kind, data });

          return resolved.status === "ok" && "proposalId" in resolved.data
            ? [resolved.data.proposalId]
            : [];
        }),
      ),
    ];

    expect(opened.length).toBeGreaterThan(2);
    for (const id of opened) expect(ids.has(id ?? ""), id).toBe(true);
    for (const { confirmation, id } of sourcingSettingsProposals) {
      expect(confirmation.proposalId).toBe(id);
    }
  });

  it("matches the change prompts to turns of this kind", () => {
    for (const data of [sourcingSettingsSample]) {
      for (const prompt of Object.values(data.changePrompts ?? {})) {
        expect(
          matchV2ChatTurn(prompt)?.id.startsWith("sourcing-settings."),
        ).toBe(true);
      }
    }
  });

  it("changes every value from the current one and takes effect from the next cycle", () => {
    const changes = sourcingSettingsProposals.filter(
      ({ id }) => !/\.(pause|resume)-/u.test(id),
    );

    expect(changes).toHaveLength(5);
    for (const { confirmation } of changes) {
      const [change] = confirmation.changes;
      const [from, to] = (change ?? "").split(": ")[1]?.split(" → ") ?? [];

      expect(from).not.toBe(to);
      expect(confirmation.changes).toContain(
        "Takes effect from the next cycle",
      );
    }
    for (const { id } of changes.filter(({ id: name }) =>
      name.includes("approvals"),
    )) {
      expect(
        sourcingSettingsProposals.find((proposal) => proposal.id === id)
          ?.confirmation.changes[0],
      ).toMatch(/^Approvals per cycle: 10 → (8|12|16)$/u);
    }
  });

  it("is shipped in the scripted turns the chat uses", () => {
    const ids = new Set(v2ChatScriptedTurns.map(({ id }) => id));

    for (const { id } of sourcingSettingsTurns) expect(ids.has(id)).toBe(true);
  });

  it("opens the settings view for the role each turn is about", () => {
    const show = sourcingSettingsTurns.find(
      ({ id }) => id === "sourcing-settings.fe",
    );
    const paused = sourcingSettingsTurns.find(
      ({ id }) => id === "sourcing-settings.show-paused",
    );

    expect(show?.reply.openIn).toEqual([
      { screen: "sourcing", company: "string", role: "fe", view: "settings" },
    ]);
    expect(paused?.reply.openIn).toEqual([
      { screen: "sourcing", company: "string", role: "pe", view: "settings" },
    ]);
  });
});
