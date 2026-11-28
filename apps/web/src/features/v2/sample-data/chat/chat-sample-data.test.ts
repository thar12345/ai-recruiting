// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  isV2ChatPartKind,
  v2ChatPartKinds,
} from "@/features/v2/chat/parts/kinds";
import { v2ChatAssistantMessageSchema } from "@/features/v2/chat/parts/message";
import { v2ChatPartSchemas } from "@/features/v2/chat/parts/part-schemas";
import { normaliseV2ChatPrompt } from "@/features/v2/chat/parts/script";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";

import {
  v2ChatFallbackReply,
  v2ChatProposals,
  v2ChatSamplePayloads,
  v2ChatScriptedTurns,
} from "./index";

const slugs = v2ChatPartKinds.map(({ slug }) => slug);

function prefix(id: string): string {
  return id.slice(0, id.indexOf("."));
}

describe("the chat sample data", () => {
  it("has a valid sample for every kind", () => {
    for (const slug of slugs) {
      expect(
        v2ChatPartSchemas[slug].safeParse(v2ChatSamplePayloads[slug]).success,
        slug,
      ).toBe(true);
    }
  });

  it("has every message, and every part in it, parse", () => {
    const replies = [
      ...v2ChatScriptedTurns.map(({ reply }) => reply),
      v2ChatFallbackReply,
    ];

    for (const reply of replies) {
      expect(v2ChatAssistantMessageSchema.safeParse(reply).success).toBe(true);
      for (const part of reply.parts) {
        expect(resolveV2ChatPart(part).status, part.kind).toBe("ok");
      }
    }
  });

  it("gives every kind a turn of its own, or a part that shows it", () => {
    for (const slug of slugs) {
      const shown = v2ChatScriptedTurns.some(
        ({ id, reply }) =>
          prefix(id) === slug || reply.parts.some((part) => part.kind === slug),
      );

      expect(shown, slug).toBe(true);
    }
    for (const slug of slugs.filter((kind) => kind !== "confirmation")) {
      expect(
        v2ChatScriptedTurns.some(({ id }) => prefix(id) === slug),
        slug,
      ).toBe(true);
    }
  });

  it("prefixes unique turn and proposal ids with an existing kind", () => {
    for (const ids of [
      v2ChatScriptedTurns.map(({ id }) => id),
      v2ChatProposals.map(({ id }) => id),
    ]) {
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) {
        expect(isV2ChatPartKind(prefix(id)), id).toBe(true);
        expect(id).toMatch(/^[a-z-]+\.[a-z-]+$/u);
      }
    }
  });

  it("keeps normalised examples unique across turns", () => {
    const examples = v2ChatScriptedTurns.flatMap(({ examples: list }) =>
      list.map(normaliseV2ChatPrompt),
    );

    expect(new Set(examples).size).toBe(examples.length);
  });

  it("gives every turn case-insensitive, unicode patterns", () => {
    for (const { id, patterns } of v2ChatScriptedTurns) {
      for (const pattern of patterns) {
        expect(pattern.flags, id).toBe("iu");
      }
    }
  });

  it("points every confirmation and reply draft at a proposal", () => {
    const ids = new Set(v2ChatProposals.map(({ id }) => id));
    const proposalIds = [
      ...v2ChatScriptedTurns.flatMap(({ reply }) => reply.parts),
      ...v2ChatProposals.map((proposal) => ({
        kind: "confirmation",
        data: proposal.confirmation,
      })),
      { kind: "reply-draft", data: v2ChatSamplePayloads["reply-draft"] },
      { kind: "confirmation", data: v2ChatSamplePayloads.confirmation },
    ].flatMap((part) => {
      const resolved = resolveV2ChatPart(part);
      if (resolved.status !== "ok") return [];
      return "proposalId" in resolved.data &&
        typeof resolved.data.proposalId === "string"
        ? [resolved.data.proposalId]
        : [];
    });

    expect(proposalIds.length).toBeGreaterThan(0);
    for (const id of proposalIds) expect(ids.has(id), id).toBe(true);
    for (const proposal of v2ChatProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
    }
  });

  it("ships the flow turns and proposals the chat screen relies on", () => {
    const turnIds = v2ChatScriptedTurns.map(({ id }) => id);
    const proposalIds = v2ChatProposals.map(({ id }) => id);

    expect(turnIds).toEqual(
      expect.arrayContaining([
        "needs-you-digest.today",
        "review-batch.waiting",
        "confirmation.approve-strong",
        "confirmation.approve-tom-aiko",
        "confirmation.reject-grace",
        "confirmation.approve-rahul-stale",
        "reply-draft.held-priya",
        "confirmation.pause-sourcing",
        "confirmation.resume-sourcing",
        "confirmation.approve-template",
        "confirmation.create-draft-role",
        "metric-tiles.role-health",
        "result-list.talent-updates",
      ]),
    );
    expect(proposalIds).toEqual(
      expect.arrayContaining([
        "confirmation.approve-strong",
        "confirmation.approve-tom-aiko",
        "confirmation.reject-grace",
        "confirmation.approve-rahul-stale",
        "confirmation.pause-sourcing",
        "confirmation.resume-sourcing",
        "confirmation.approve-template",
        "confirmation.create-draft-role",
        "reply-draft.held-priya",
      ]),
    );
  });

  it("fails the stale proposal first and succeeds on the retry", () => {
    const stale = v2ChatProposals.find(
      ({ id }) => id === "confirmation.approve-rahul-stale",
    );

    expect(stale?.outcomes.map(({ status }) => status)).toEqual([
      "failed",
      "done",
    ]);
  });

  it("toasts when the draft role is created", () => {
    const created = v2ChatProposals.find(
      ({ id }) => id === "confirmation.create-draft-role",
    );
    const outcome = created?.outcomes[0];

    expect(outcome?.status === "done" ? outcome.toast : undefined).toEqual(
      expect.any(String),
    );
  });

  it("switches the pickers for the Northwind template turn", () => {
    const turn = v2ChatScriptedTurns.find(
      ({ id }) => id === "confirmation.approve-template",
    );

    expect(turn?.focus).toEqual({ company: "northwind", role: "ae" });
    expect(turn?.examples[0]).toBe(
      "Is the Northwind outreach template ready to go?",
    );
  });

  it("offers the approve follow-up after the review batch", () => {
    const turn = v2ChatScriptedTurns.find(
      ({ id }) => id === "review-batch.waiting",
    );

    expect(turn?.reply.followUps).toEqual(["Approve the strong candidates"]);
  });

  it("lists the six suggestions and two more in the fallback reply", () => {
    const list = v2ChatFallbackReply.parts[0];
    const resolved = list === undefined ? undefined : resolveV2ChatPart(list);
    const asks =
      resolved?.status === "ok" && "items" in resolved.data
        ? resolved.data.items.flatMap((item) =>
            "ask" in item ? [item.ask] : [],
          )
        : [];

    expect(asks).toEqual(
      expect.arrayContaining([
        "What needs my attention today?",
        "Who's waiting for review?",
        "Reply to the held message",
        "How is this role doing?",
        "Which tracked companies picked up new signals?",
        "Create a role called Founding Designer at Harbor",
        "Approve the strong candidates",
        "Pause sourcing for this role",
      ]),
    );
    for (const ask of asks) {
      expect(
        v2ChatScriptedTurns.some(({ examples }) =>
          examples.some(
            (example) =>
              normaliseV2ChatPrompt(example) ===
              normaliseV2ChatPrompt(ask ?? ""),
          ),
        ),
        ask,
      ).toBe(true);
    }
  });
});
