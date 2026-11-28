// @vitest-environment node

import { describe, expect, it } from "vitest";

import { clarifyingQuestionSchema } from "@/features/v2/chat/parts/clarifying-question/schema";
import { v2ChatPartSchemas } from "@/features/v2/chat/parts/part-schemas";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import {
  clarifyingQuestionProposals,
  clarifyingQuestionSample,
  clarifyingQuestionTurns,
} from "./clarifying-question";
import { v2ChatScriptedTurns } from "./index";

const rejectGrace = clarifyingQuestionTurns.find(
  ({ id }) => id === "clarifying-question.reject-grace",
);

function questionOf(id: string) {
  const turn = clarifyingQuestionTurns.find((candidate) => candidate.id === id);
  const part = turn?.reply.parts.find(
    ({ kind }) => kind === "clarifying-question",
  );

  return clarifyingQuestionSchema.parse(part?.data);
}

describe("the clarifying question sample data", () => {
  it("parses every question it shows", () => {
    expect(
      v2ChatPartSchemas["clarifying-question"].safeParse(
        clarifyingQuestionSample,
      ).success,
    ).toBe(true);
    expect(questionOf("clarifying-question.reject-grace").options).toHaveLength(
      7,
    );
  });

  it("keeps the foundation's turn id and example", () => {
    const numbers = clarifyingQuestionTurns.find(
      ({ id }) => id === "clarifying-question.numbers",
    );

    expect(numbers?.examples[0]).toBe("Show me the numbers");
    expect(matchV2ChatTurn("Show me the numbers")?.id).toBe(numbers?.id);
  });

  it("routes every example to its own turn", () => {
    for (const turn of clarifyingQuestionTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("routes every option of every question to a scripted turn", () => {
    for (const { id } of clarifyingQuestionTurns) {
      const part = clarifyingQuestionTurns
        .find((turn) => turn.id === id)
        ?.reply.parts.find(({ kind }) => kind === "clarifying-question");

      if (part === undefined) continue;
      for (const { prompt } of clarifyingQuestionSchema.parse(part.data)
        .options) {
        expect(matchV2ChatTurn(prompt), prompt).not.toBeNull();
      }
    }
  });

  it("sends the wrong-background option to the confirmation kind's turn", () => {
    const prompt = questionOf("clarifying-question.reject-grace").options.find(
      ({ label }) => label === "Wrong background",
    )?.prompt;

    expect(prompt).toBe("Reject Grace, wrong background");
    expect(matchV2ChatTurn(prompt ?? "")?.id).toBe("confirmation.reject-grace");
  });

  it("answers every other reason with a confirmation it can open", () => {
    const proposalIds = new Set(
      clarifyingQuestionProposals.map(({ id }) => id),
    );
    const options = questionOf("clarifying-question.reject-grace").options;

    for (const { prompt } of options) {
      const turn = matchV2ChatTurn(prompt);

      if (turn?.id === "confirmation.reject-grace") continue;
      expect(
        turn?.id.startsWith("clarifying-question.reject-grace-"),
        prompt,
      ).toBe(true);
      const confirmation = turn?.reply.parts.find(
        ({ kind }) => kind === "confirmation",
      );

      expect(confirmation, prompt).toBeDefined();
      expect(proposalIds.has(turn?.id ?? ""), prompt).toBe(true);
    }
    expect(clarifyingQuestionProposals).toHaveLength(options.length - 1);
    for (const proposal of clarifyingQuestionProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
    }
  });

  it("records the reason, or none for Other", () => {
    const byId = (id: string) =>
      clarifyingQuestionProposals.find((proposal) => proposal.id === id);

    expect(
      byId("clarifying-question.reject-grace-job-hopper")?.confirmation.changes,
    ).toEqual([
      "Grace Liu, Senior Engineer at Ledgerline · reason: job hopper",
    ]);
    expect(
      byId("clarifying-question.reject-grace-no-reason")?.confirmation.changes,
    ).toEqual(["Grace Liu, Senior Engineer at Ledgerline · no reason given"]);
  });

  it("asks about the Grace Liu who is in the merged Founding Engineer queue", () => {
    const grace = sampleSourcingByRole.fe.queue.find(
      ({ name }) => name === "Grace Liu",
    );

    expect(grace?.headline).toBe("Senior Engineer at Ledgerline");
    expect(rejectGrace?.focus).toEqual({ company: "string", role: "fe" });
    for (const proposal of clarifyingQuestionProposals) {
      expect(proposal.confirmation.changes[0]).toContain(
        `${grace?.name}, ${grace?.headline}`,
      );
    }
  });

  it("ships no approvals or spend cap turn", () => {
    for (const { examples, id } of clarifyingQuestionTurns) {
      expect(id).not.toMatch(/approvals|spend/u);
      for (const example of examples) {
        expect(example).not.toMatch(/approvals|spend cap/iu);
      }
    }
  });

  it("is part of the combined scripted turns", () => {
    const ids = new Set(v2ChatScriptedTurns.map(({ id }) => id));

    for (const { id } of clarifyingQuestionTurns)
      expect(ids.has(id), id).toBe(true);
  });
});
