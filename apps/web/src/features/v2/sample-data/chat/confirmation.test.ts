// @vitest-environment node

import { describe, expect, it } from "vitest";

import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";
import { defaultChatFocus } from "@/features/v2/chat/screen/chat-focus";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";

import {
  confirmationProposals,
  confirmationSample,
  confirmationTurns,
} from "./confirmation";
import { v2ChatProposals, v2ChatScriptedTurns } from "./index";

const flow = [
  ["confirmation.approve-strong", "Approve the strong candidates"],
  ["confirmation.approve-tom-aiko", "Approve Tom and Aiko"],
  ["confirmation.reject-grace", "Reject Grace, wrong background"],
  ["confirmation.approve-rahul-stale", "Approve Rahul Mehta"],
  ["confirmation.pause-sourcing", "Pause sourcing for this role"],
  ["confirmation.resume-sourcing", "Resume sourcing for this role"],
  [
    "confirmation.approve-template",
    "Is the Northwind outreach template ready to go?",
  ],
  [
    "confirmation.create-draft-role",
    "Create a role called Founding Designer at Harbor",
  ],
] as const;

/** A different way to ask for each turn, which only that turn's patterns claim. */
const variants: Readonly<Record<string, readonly string[]>> = {
  "confirmation.approve-strong": [
    "Please approve all the strong ones",
    "approve every strong candidate",
  ],
  "confirmation.approve-tom-aiko": [
    "Approve Tom and Aiko please",
    "Can you approve Tom, Aiko",
  ],
  "confirmation.reject-grace": [
    "Please reject Grace, it is the wrong background",
  ],
  "confirmation.approve-rahul-stale": ["Approve Rahul", "approve rahul now"],
  "confirmation.pause-sourcing": [
    "Pause sourcing",
    "Can you pause autonomous sourcing for this role?",
  ],
  "confirmation.resume-sourcing": [
    "Resume sourcing",
    "Unpause sourcing for this role",
  ],
  "confirmation.approve-template": [
    "Approve the outreach template",
    "Is the Northwind template approved?",
  ],
  "confirmation.create-draft-role": [
    "Add a role called Founding Designer",
    "Create a Founding Designer role at Harbor",
  ],
};

describe("the confirmation sample data", () => {
  it("ships the eight flows with the ids and first examples the screen relies on", () => {
    expect(confirmationTurns.map(({ id }) => id)).toEqual(
      flow.map(([id]) => id),
    );
    expect(confirmationTurns.map(({ examples }) => examples[0])).toEqual(
      flow.map(([, example]) => example),
    );
    expect(confirmationProposals.map(({ id }) => id)).toEqual(
      flow.map(([id]) => id),
    );
  });

  it("shows exactly one confirmation per reply, opening its own proposal", () => {
    for (const { id, reply } of confirmationTurns) {
      const [part] = reply.parts;
      const resolved = resolveV2ChatPart(
        part ?? { kind: "missing", data: null },
      );
      const proposal = confirmationProposals.find(
        (candidate) => candidate.id === id,
      );

      expect(reply.parts, id).toHaveLength(1);
      expect(part?.kind, id).toBe("confirmation");
      expect(resolved.status, id).toBe("ok");
      expect(
        resolved.status === "ok" && "proposalId" in resolved.data
          ? resolved.data.proposalId
          : undefined,
        id,
      ).toBe(id);
      expect(proposal?.confirmation, id).toEqual(
        resolved.status === "ok" ? resolved.data : undefined,
      );
      expect(reply.followUps, id).toEqual([]);
    }
  });

  it("has every proposal parse, with its id inside the combined proposals", () => {
    const known = new Set(v2ChatProposals.map(({ id }) => id));

    for (const proposal of confirmationProposals) {
      expect(known.has(proposal.id), proposal.id).toBe(true);
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
      expect(
        resolveV2ChatPart({ kind: "confirmation", data: proposal.confirmation })
          .status,
        proposal.id,
      ).toBe("ok");
    }
    expect(
      resolveV2ChatPart({ kind: "confirmation", data: confirmationSample })
        .status,
    ).toBe("ok");
    expect(confirmationSample.proposalId).toBe("confirmation.approve-tom-aiko");
  });

  it("fails Rahul's approval first and succeeds on the retry", () => {
    const stale = confirmationProposals.find(
      ({ id }) => id === "confirmation.approve-rahul-stale",
    );

    expect(stale?.outcomes.map(({ status }) => status)).toEqual([
      "failed",
      "done",
    ]);
    expect(
      stale?.outcomes[0]?.status === "failed" && stale.outcomes[0].reason,
    ).toContain("review state changed");
  });

  it("settles every other proposal as done on the first attempt", () => {
    for (const proposal of confirmationProposals) {
      if (proposal.id === "confirmation.approve-rahul-stale") continue;
      expect(
        proposal.outcomes.map(({ status }) => status),
        proposal.id,
      ).toEqual(["done"]);
    }
  });

  it("toasts and links to the Draft roles view once the draft role is created", () => {
    const created = confirmationProposals.find(
      ({ id }) => id === "confirmation.create-draft-role",
    );
    const outcome = created?.outcomes[0];

    expect(outcome?.status === "done" ? outcome.toast : undefined).toBe(
      "Draft role created",
    );
    expect(outcome?.status === "done" ? outcome.openIn : undefined).toEqual({
      screen: "clients",
      company: "harbor",
      view: "draft",
    });
  });

  it("quotes the pitch only for the Northwind template", () => {
    for (const { confirmation, id } of confirmationProposals) {
      expect(confirmation.quote !== undefined, id).toBe(
        id === "confirmation.approve-template",
      );
    }

    const template = confirmationProposals.find(
      ({ id }) => id === "confirmation.approve-template",
    );

    expect(template?.confirmation.quote).toContain("Northwind");
    expect(template?.confirmation.quote).not.toMatch(/[{}]/u);
  });

  it("proposes the strong candidates the review queue actually holds", () => {
    const strong = confirmationProposals.find(
      ({ id }) => id === "confirmation.approve-strong",
    );

    expect(strong?.confirmation.title).toBe("Approve 2 strong candidates");
    expect(strong?.confirmation.changes.join(" ")).toContain("Tom Okafor");
    expect(strong?.confirmation.changes.join(" ")).toContain("Aiko Tanaka");
  });

  it("moves the pickers for the Northwind template, the pause pair and Harbor", () => {
    const focusOf = (id: string) =>
      confirmationTurns.find((turn) => turn.id === id)?.focus;

    expect(focusOf("confirmation.approve-template")).toEqual({
      company: "northwind",
      role: "ae",
    });
    expect(focusOf("confirmation.resume-sourcing")).toEqual({
      company: "string",
      role: "pe",
    });
    expect(focusOf("confirmation.create-draft-role")).toEqual({
      company: "harbor",
    });
  });
});

describe("routing the confirmation turns", () => {
  it("sends every example to its own turn, with and without the default focus", () => {
    for (const { examples, id } of confirmationTurns) {
      for (const example of examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(id);
        expect(matchV2ChatTurn(example, defaultChatFocus)?.id, example).toBe(
          id,
        );
      }
    }
  });

  it("sends a variant phrasing to the same turn", () => {
    for (const [id, phrasings] of Object.entries(variants)) {
      for (const phrasing of phrasings) {
        expect(matchV2ChatTurn(phrasing, defaultChatFocus)?.id, phrasing).toBe(
          id,
        );
      }
    }
  });

  it("claims no example of another kind", () => {
    const mine = new Set<string>(confirmationTurns.map(({ id }) => id));

    for (const { examples, id } of v2ChatScriptedTurns) {
      if (mine.has(id)) continue;
      for (const example of examples) {
        const routed = matchV2ChatTurn(example, defaultChatFocus)?.id;

        expect(routed === undefined || !mine.has(routed), example).toBe(true);
      }
    }
  });

  it("leaves the clarifying Reject Grace question and a bare spend cap alone", () => {
    for (const prompt of [
      "Reject Grace",
      "Reject Grace, too junior",
      "Set the weekly spend cap to $80",
      "Set approvals per cycle to 16",
    ]) {
      const routed = matchV2ChatTurn(prompt, defaultChatFocus)?.id;

      expect(routed?.startsWith("confirmation."), prompt).not.toBe(true);
    }
  });

  it("gives every pattern the case-insensitive unicode flags", () => {
    for (const { id, patterns } of confirmationTurns) {
      for (const pattern of patterns) expect(pattern.flags, id).toBe("iu");
    }
  });
});
