// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { v2ChatScriptedTurns } from "@/features/v2/sample-data/chat";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import {
  candidateComparisonProposals,
  candidateComparisonSample,
  candidateComparisonTurns,
} from "./candidate-comparison";

describe("the candidate comparison sample", () => {
  it("quotes the Sourcing sample's evidence, and notes where it has none", () => {
    if (candidateComparisonSample.state !== "compared") {
      throw new Error("The sample compares candidates");
    }

    const queue = sampleSourcingByRole.fe.queue;
    const { rows } = candidateComparisonSample;

    candidateComparisonSample.candidates.forEach((candidate, column) => {
      const person = queue.find(({ id }) => id === candidate.id);

      expect(person?.name).toBe(candidate.name);
      expect(person?.company).toBe(candidate.company);
      expect(person?.verdict).toBe(candidate.verdict);

      rows.forEach((row) => {
        const check = person?.checks.find(
          ({ mustHave }) => mustHave === row.mustHave,
        );
        const cell = row.cells[column];

        expect(cell?.status).toBe(check?.reading);
        if (check?.evidence === null) {
          expect(cell?.evidence).toBe("note");
        } else {
          expect(cell?.quote).toBe(check?.evidence);
          expect(cell?.evidence).toBeUndefined();
        }
      });
    });
  });

  it("routes every example to its own turn through the matcher", () => {
    for (const turn of candidateComparisonTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("routes other phrasings of each comparison to the right turn", () => {
    expect(matchV2ChatTurn("compare Rahul with Tom please")?.id).toBe(
      "candidate-comparison.tom-rahul",
    );
    expect(matchV2ChatTurn("Compare Tom and Chris on the role")?.id).toBe(
      "candidate-comparison.different-roles",
    );
    expect(matchV2ChatTurn("Compare Grace, Aiko and Rahul")?.id).toBe(
      "candidate-comparison.three-way",
    );
    expect(matchV2ChatTurn("Tom vs Aiko")?.id).toBe(
      "candidate-comparison.tom-aiko",
    );
  });

  it("has every follow-up resolve to a turn", () => {
    for (const turn of candidateComparisonTurns) {
      for (const followUp of turn.reply.followUps) {
        expect(matchV2ChatTurn(followUp), followUp).not.toBeNull();
      }
    }
  });

  it("offers Rahul's profile after comparing Tom and Rahul", () => {
    expect(matchV2ChatTurn("Show Rahul's profile")?.id).toBe(
      "candidate-profile.rahul",
    );
  });

  it("keeps the turn the foundation shipped", () => {
    expect(v2ChatScriptedTurns.map(({ id }) => id)).toContain(
      "candidate-comparison.tom-aiko",
    );
    expect(matchV2ChatTurn("Compare Tom and Aiko")?.id).toBe(
      "candidate-comparison.tom-aiko",
    );
  });

  it("makes every part in a turn valid", () => {
    for (const turn of candidateComparisonTurns) {
      for (const part of turn.reply.parts) {
        expect(resolveV2ChatPart(part).status, turn.id).toBe("ok");
      }
    }
  });

  it("opens only proposals it ships, each with a matching id", () => {
    const ids = new Set(candidateComparisonProposals.map(({ id }) => id));

    for (const proposal of candidateComparisonProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
    }
    for (const turn of candidateComparisonTurns) {
      for (const part of turn.reply.parts) {
        const resolved = resolveV2ChatPart(part);

        if (
          resolved.status === "ok" &&
          "proposalId" in resolved.data &&
          typeof resolved.data.proposalId === "string"
        ) {
          expect(ids.has(resolved.data.proposalId)).toBe(true);
        }
      }
    }
    expect(matchV2ChatTurn("Approve Tom")?.id).toBe(
      "candidate-comparison.approve-tom",
    );
  });
});
