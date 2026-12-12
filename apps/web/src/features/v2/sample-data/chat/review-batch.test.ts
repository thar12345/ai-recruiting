// @vitest-environment node

import { describe, expect, it } from "vitest";

import { reviewBatchProposalId } from "@/features/v2/chat/parts/review-batch/proposal-id";
import { reviewBatchSchema } from "@/features/v2/chat/parts/review-batch/schema";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";
import { confirmationSchema } from "@/features/v2/chat/parts/confirmation/schema";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import {
  reviewBatchEmptySample,
  reviewBatchProposals,
  reviewBatchSample,
  reviewBatchTurns,
} from "./review-batch";

const shown = reviewBatchTurns.flatMap(({ reply }) =>
  reply.parts.filter(({ kind }) => kind === "review-batch"),
);

describe("the review batch sample", () => {
  it("is the Founding Engineer queue, strongest first, with the screen's counts", () => {
    expect(reviewBatchSchema.safeParse(reviewBatchSample).success).toBe(true);
    expect(
      reviewBatchSample.candidates.map(
        ({ name, mustHavesMet, mustHavesTotal, verdict }) =>
          `${name} ${mustHavesMet}/${mustHavesTotal} ${verdict}`,
      ),
    ).toEqual([
      "Tom Okafor 3/3 strong",
      "Aiko Tanaka 3/3 strong",
      "Rahul Mehta 2/3 maybe",
      "Grace Liu 2/3 secondLook",
    ]);
    expect(reviewBatchSample.candidates).toHaveLength(
      sampleSourcingByRole.fe.queue.length,
    );
  });

  it("has an empty sample for the role whose queue is empty", () => {
    expect(sampleSourcingByRole.pe.queue).toEqual([]);
    expect(reviewBatchSchema.safeParse(reviewBatchEmptySample).success).toBe(
      true,
    );
    expect(reviewBatchEmptySample.candidates).toEqual([]);
  });
});

describe("the review batch turns", () => {
  it("keeps the turn id and example the foundation shipped", () => {
    const waiting = reviewBatchTurns.find(
      ({ id }) => id === "review-batch.waiting",
    );

    expect(waiting?.examples[0]).toBe("Who's waiting for review?");
    expect(waiting?.reply.followUps).toContain("Approve the strong candidates");
  });

  it("shows only payloads that parse as review batches", () => {
    expect(shown).toHaveLength(2);
    for (const part of shown) {
      expect(resolveV2ChatPart(part).status).toBe("ok");
    }
  });

  it("routes every example to its own turn through the real matcher", () => {
    for (const turn of reviewBatchTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("routes the wording variants without letting one turn take the other's", () => {
    const focused = { companyId: "string", roleId: "fe" } as const;

    expect(matchV2ChatTurn("Who is waiting for my review", focused)?.id).toBe(
      "review-batch.waiting",
    );
    expect(matchV2ChatTurn("Show me the review queue", focused)?.id).toBe(
      "review-batch.waiting",
    );
    expect(
      matchV2ChatTurn("Who's waiting for review on Product Engineer", focused)
        ?.id,
    ).toBe("review-batch.product-engineer-empty");
    expect(
      matchV2ChatTurn("Anyone in the Product Engineer review queue?", focused)
        ?.id,
    ).toBe("review-batch.product-engineer-empty");
  });

  it("offers only follow-ups that route to a scripted turn", () => {
    for (const { reply } of reviewBatchTurns) {
      for (const prompt of reply.followUps) {
        expect(matchV2ChatTurn(prompt), prompt).not.toBeNull();
      }
    }
  });

  it("counts the queue in its answer", () => {
    const waiting = reviewBatchTurns.find(
      ({ id }) => id === "review-batch.waiting",
    );

    expect(waiting?.reply.text).toContain("4 candidates are waiting");
  });
});

describe("the review batch proposals", () => {
  const ids = reviewBatchSample.candidates.map(({ id }) => id);
  const subsets = Array.from({ length: 2 ** ids.length - 1 }, (_, index) =>
    ids.filter((_id, position) => ((index + 1) >> position) % 2 === 1),
  );

  it("has an approve and a reject proposal for every selection the part can open", () => {
    expect(reviewBatchProposals).toHaveLength(subsets.length * 2);
    const known = new Set(reviewBatchProposals.map(({ id }) => id));

    for (const decision of ["approve", "reject"] as const) {
      for (const subset of subsets) {
        expect(
          known.has(reviewBatchProposalId("fe", decision, subset)),
          `${decision} ${subset.join(",")}`,
        ).toBe(true);
      }
    }
  });

  it("parses every confirmation and points it at its own id", () => {
    for (const proposal of reviewBatchProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
      expect(confirmationSchema.safeParse(proposal.confirmation).success).toBe(
        true,
      );
      expect(proposal.id).toMatch(/^review-batch\.[a-z-]+$/u);
    }
  });

  it("titles and lists the two strong candidates the way the chat shows them", () => {
    const proposal = reviewBatchProposals.find(
      ({ id }) => id === "review-batch.approve-fe-tom-aiko",
    );

    expect(proposal?.confirmation.title).toBe(
      "Approve 2 candidates for Founding Engineer · String",
    );
    expect(proposal?.confirmation.changes).toEqual([
      "Tom Okafor, Product Engineer at Quillpay · strong, 3 of 3 must-haves met",
      "Aiko Tanaka, Full-stack Engineer at Corvid Labs · strong, 3 of 3 must-haves met",
    ]);
    expect(proposal?.lead).toBe(
      "Both meet every must-have, with quoted evidence from their profiles.",
    );
    expect(proposal?.outcomes[0]).toMatchObject({
      status: "done",
      summary:
        "Approved Tom Okafor and Aiko Tanaka. They are queued for outreach.",
    });
  });

  it("warns before approving someone who misses a must-have", () => {
    const proposal = reviewBatchProposals.find(
      ({ id }) => id === "review-batch.approve-fe-tom-grace",
    );

    expect(proposal?.lead).toBe(
      "Not everyone selected meets every must-have, so check the list before you confirm.",
    );
  });

  it("says one candidate in the singular and joins three names", () => {
    expect(
      reviewBatchProposals.find(
        ({ id }) => id === "review-batch.reject-fe-grace",
      )?.confirmation.title,
    ).toBe("Reject 1 candidate for Founding Engineer · String");
    expect(
      reviewBatchProposals.find(
        ({ id }) => id === "review-batch.approve-fe-tom-aiko-rahul",
      )?.outcomes[0],
    ).toMatchObject({
      summary:
        "Approved Tom Okafor, Aiko Tanaka and Rahul Mehta. They are queued for outreach.",
    });
  });
});
