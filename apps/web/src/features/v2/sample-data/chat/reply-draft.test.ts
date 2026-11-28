// @vitest-environment node

import { describe, expect, it } from "vitest";

import { v2ChatAssistantMessageSchema } from "@/features/v2/chat/parts/message";
import { v2ChatPartSchemas } from "@/features/v2/chat/parts/part-schemas";
import type { ChatFocus } from "@/features/v2/chat/screen/chat-focus";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";

import { v2ChatProposals } from "./index";
import {
  replyDraftDanielSample,
  replyDraftProposals,
  replyDraftSample,
  replyDraftTurns,
} from "./reply-draft";
import { sampleHeldReplies } from "../triage";

const focuses: readonly ChatFocus[] = [
  { companyId: "string", roleId: "fe" },
  { companyId: "northwind", roleId: "ae" },
  { companyId: "harbor", roleId: null },
];

describe("the reply-draft sample data", () => {
  it("parses both draft payloads and every turn", () => {
    for (const sample of [replyDraftSample, replyDraftDanielSample]) {
      expect(v2ChatPartSchemas["reply-draft"].safeParse(sample).success).toBe(
        true,
      );
    }
    for (const { reply } of replyDraftTurns) {
      expect(v2ChatAssistantMessageSchema.safeParse(reply).success).toBe(true);
      for (const part of reply.parts) {
        expect(resolveV2ChatPart(part).status, part.kind).toBe("ok");
      }
    }
  });

  it("drafts exactly what the Triage screen holds for each reply", () => {
    const [priya, daniel] = sampleHeldReplies;

    expect(replyDraftSample.draft).toBe(priya?.draft);
    expect(replyDraftSample.candidateName).toBe(priya?.candidate.name);
    expect(replyDraftSample.roleId).toBe(priya?.roleId);
    expect(replyDraftDanielSample.draft).toBe(daniel?.draft);
    expect(replyDraftDanielSample.candidateName).toBe(daniel?.candidate.name);
    expect(replyDraftDanielSample.roleId).toBe(daniel?.roleId);
  });

  it("has a proposal for every draft a turn shows, keyed by the draft's proposal id", () => {
    const proposalIds = replyDraftProposals.map(({ id }) => id);
    const shown = replyDraftTurns.flatMap(({ reply }) =>
      reply.parts.flatMap((part) => {
        const resolved = resolveV2ChatPart(part);

        return resolved.status === "ok" && part.kind === "reply-draft"
          ? [(resolved.data as { proposalId: string }).proposalId]
          : [];
      }),
    );

    expect(shown.length).toBe(2);
    for (const id of shown) {
      expect(proposalIds, id).toContain(id);
      expect(v2ChatProposals.map((proposal) => proposal.id)).toContain(id);
    }
    for (const proposal of replyDraftProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
    }
  });

  it("sends Priya's reply once and fails Daniel's first, then sends it", () => {
    const outcomes = (id: string) =>
      replyDraftProposals
        .find((proposal) => proposal.id === id)
        ?.outcomes.map(({ status }) => status);

    expect(outcomes("reply-draft.held-priya")).toEqual(["done"]);
    expect(outcomes("reply-draft.held-daniel")).toEqual(["failed", "done"]);
  });

  it("routes every example of each turn to that turn, under every focus", () => {
    for (const turn of replyDraftTurns) {
      for (const example of turn.examples) {
        for (const focus of focuses) {
          expect(matchV2ChatTurn(example, focus)?.id, example).toBe(turn.id);
        }
      }
    }
  });

  it("never sends the next held message to Priya's turn", () => {
    for (const prompt of [
      "Reply to the next held message",
      "reply to the NEXT held message!",
      "Reply to the next held reply",
    ]) {
      expect(matchV2ChatTurn(prompt)?.id, prompt).toBe(
        "reply-draft.held-daniel",
      );
    }
  });

  it("answers a held reply when the member asks in other words", () => {
    expect(matchV2ChatTurn("Can you reply to the held reply?")?.id).toBe(
      "reply-draft.held-priya",
    );
    expect(matchV2ChatTurn("Reply to Priya Raman")?.id).toBe(
      "reply-draft.held-priya",
    );
  });

  it("opens Triage's held view on the focus each turn switches to", () => {
    for (const { focus, reply } of replyDraftTurns) {
      expect(reply.openIn).toEqual([
        {
          screen: "triage",
          company: focus?.company,
          role: focus?.role,
          view: "held",
        },
      ]);
    }
  });

  it("offers no follow-up that could miss a turn", () => {
    for (const { reply } of replyDraftTurns) {
      expect(reply.followUps).toEqual([]);
    }
  });
});
