import {
  emptySourcingBrief,
  sourcingBriefPendingQuestionSchema,
  type SourcingBrief,
} from "@provena/contracts";
import { describe, expect, it, vi } from "vitest";

import {
  saveSourcingBrief,
  type LoadAgentSourcingBriefOutcome,
  type SaveSourcingBriefCommand,
  type SourcingBriefPort,
} from "../src/index.ts";
import type {
  AgentRoleBriefOutcome,
  AgentRoleBriefPort,
} from "../src/agent-role-brief.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };

const role: AgentRoleBriefOutcome = {
  brief: {
    companyBrain: {
      itemCount: 0,
      items: [],
      versionId: null,
      versionNumber: null,
    },
    companyId: id(60),
    companyName: "Example Co",
    companySlug: "example-co",
    jobDescription: null,
    roleBrain: {
      itemCount: 0,
      items: [],
      state: "approved",
      versionId: id(50),
      versionNumber: 1,
    },
    roleId: id(4),
    roleStatus: "active",
    roleTitle: "Engineer",
  },
  outcome: "loaded",
};

function ports(stored: SourcingBrief | null = null) {
  const load: LoadAgentSourcingBriefOutcome =
    stored === null
      ? { outcome: "none" }
      : {
          outcome: "loaded",
          record: {
            briefId: id(5),
            briefJson: stored,
            createdAt: new Date("2026-11-14T10:00:00Z"),
            source: "agent",
            versionNumber: 1,
          },
        };
  return {
    loadAgentConversationGroundedCompanies: vi.fn(() =>
      Promise.resolve({
        companies: [
          { name: "Stripe Inc.", providerCompanyId: "stripe-com" },
          { name: "Plaid", providerCompanyId: "plaid-com" },
        ],
        outcome: "loaded" as const,
      }),
    ),
    loadAgentRoleBrief: vi.fn(() => Promise.resolve(role)),
    loadAgentSourcingBrief: vi.fn(() => Promise.resolve(load)),
    saveAgentSourcingBrief: vi.fn<SourcingBriefPort["saveAgentSourcingBrief"]>(
      () =>
        Promise.resolve({
          briefId: id(5),
          outcome: "saved" as const,
          versionNumber: 2,
        }),
    ),
  } satisfies SourcingBriefPort & AgentRoleBriefPort;
}

const command: Omit<SaveSourcingBriefCommand, "briefJson"> = {
  ...actor,
  conversationId: id(3),
  correlationId: id(7),
  expectedVersion: 1,
  roleId: id(4),
  source: "agent",
  toolCallId: id(6),
};

const seniorityAnswer = {
  any: false,
  leadsTeam: null,
  levels: [],
  maxYears: 8,
  minYears: 5,
};

function cardWith(
  overrides: Readonly<{
    companyLabel?: string;
    companyText?: string;
    companyId?: string;
    seniorityAnswer?: Record<string, unknown>;
    seniorityLabel?: string;
  }> = {},
) {
  return sourcingBriefPendingQuestionSchema.parse({
    kind: "card",
    questions: [
      {
        itemKey: "target_companies",
        kind: "companies",
        options: [
          {
            label: overrides.companyLabel ?? "stripe (a guess)",
            providerCompanyId: overrides.companyId ?? "stripe-com",
            recommended: true,
          },
        ],
        quantifier: "any",
        recommendedFrom: { source: "agent" },
        text: overrides.companyText ?? "Which companies should I look at?",
      },
      {
        itemKey: "seniority",
        kind: "choice",
        options: [
          {
            answer: overrides.seniorityAnswer ?? seniorityAnswer,
            label: overrides.seniorityLabel ?? "5-8 years",
            recommended: true,
          },
        ],
        recommendedFrom: { source: "job_description" },
        text: "How many years of experience?",
      },
    ],
    toolCallId: id(6),
    turnId: id(8),
  });
}

function briefWithCard(card: ReturnType<typeof cardWith>): SourcingBrief {
  return { ...emptySourcingBrief(id(50)), pendingQuestion: card };
}

const save = (port: ReturnType<typeof ports>, brief: SourcingBrief) =>
  saveSourcingBrief(port, { ...command, briefJson: brief });

describe("saveSourcingBrief with a pending question card", () => {
  it("grounds the companies a card offers and writes the lookups' own names as labels", async () => {
    const port = ports();
    const result = await save(port, briefWithCard(cardWith()));

    expect(result.ok).toBe(true);
    const sent = port.saveAgentSourcingBrief.mock.calls[0]?.[0].briefJson as
      SourcingBrief | undefined;
    const card = sent?.pendingQuestion;
    expect(card?.kind === "card" && card.questions[0]).toMatchObject({
      options: [{ label: "Stripe Inc.", providerCompanyId: "stripe-com" }],
    });
    expect(port.loadAgentConversationGroundedCompanies).toHaveBeenCalledTimes(
      1,
    );
  });

  it("cuts a lookup's name to the length of an option label", async () => {
    const long = `Stripe ${"x".repeat(120)}`;
    const port = ports();
    port.loadAgentConversationGroundedCompanies.mockResolvedValue({
      companies: [{ name: long, providerCompanyId: "stripe-com" }],
      outcome: "loaded",
    });
    const result = await save(port, briefWithCard(cardWith()));
    expect(result.ok).toBe(true);
    const sent = port.saveAgentSourcingBrief.mock.calls[0]?.[0].briefJson as
      SourcingBrief | undefined;
    const pending = sent?.pendingQuestion;
    const label =
      pending?.kind === "card" && pending.questions[0]?.kind === "companies"
        ? pending.questions[0].options[0]?.label
        : undefined;
    expect(label).toBe(long.slice(0, 100).trim());
    expect(label?.length).toBeLessThanOrEqual(100);
  });

  it("refuses a card that offers a company no lookup in the chat returned", async () => {
    const port = ports();
    const result = await save(
      port,
      briefWithCard(cardWith({ companyId: "invented-com" })),
    );
    expect(result).toMatchObject({
      error: {
        code: "sourcing_brief_company_ungrounded",
        companyIds: ["invented-com"],
      },
      ok: false,
    });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("trusts a company the stored brief's card already offered without another lookup", async () => {
    const stored = briefWithCard(cardWith({ companyLabel: "Stripe Inc." }));
    const port = ports(stored);
    const result = await save(port, {
      ...stored,
      pendingQuestion: cardWith({ companyLabel: "Stripe Inc." }),
    });
    expect(result.ok).toBe(true);
    expect(port.loadAgentConversationGroundedCompanies).not.toHaveBeenCalled();
  });

  it.each([
    ["the question text", { companyText: "Younger founders only?" }],
    ["an option label", { seniorityLabel: "Men with 5-8 years" }],
  ] as const)(
    "refuses age or gender wording in %s, however the write is sourced",
    async (_where, overrides) => {
      for (const source of ["agent", "member"] as const) {
        const port = ports();
        const result = await saveSourcingBrief(port, {
          ...command,
          briefJson: briefWithCard(cardWith(overrides)),
          memberMessage: "Younger founders only? Men with 5-8 years",
          source,
          toolCallId: source === "agent" ? id(6) : null,
        });
        expect(result).toMatchObject({
          error: { code: "sourcing_brief_protected_attribute" },
          ok: false,
        });
        expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
      }
    },
  );

  it("refuses protected wording in the free text of a company type answer on a card", async () => {
    const card = sourcingBriefPendingQuestionSchema.parse({
      kind: "card",
      questions: [
        {
          itemKey: "company_type",
          kind: "choice",
          options: [
            {
              answer: {
                any: false,
                description: "Companies run by young founders",
                fundingStages: [],
                highGrowth: null,
                industries: [],
                minTotalRaisedUsd: null,
              },
              label: "Fresh startups",
              recommended: true,
            },
          ],
          recommendedFrom: { source: "agent" },
          text: "What kind of companies?",
        },
      ],
      toolCallId: id(6),
      turnId: id(8),
    });
    const port = ports();
    const result = await save(port, briefWithCard(card));
    expect(result).toMatchObject({
      error: {
        code: "sourcing_brief_protected_attribute",
        findings: [
          {
            itemKey: "company_type",
            path: "pendingQuestion.options[0].answer.description",
          },
        ],
      },
      ok: false,
    });
    expect(port.saveAgentSourcingBrief).not.toHaveBeenCalled();
  });

  it("does not screen again a card the stored brief already holds", async () => {
    const card = sourcingBriefPendingQuestionSchema.parse({
      kind: "card",
      questions: [
        {
          itemKey: "seniority",
          kind: "choice",
          options: [
            {
              answer: seniorityAnswer,
              label: "Men with 5-8 years",
              recommended: true,
            },
          ],
          recommendedFrom: { source: "agent" },
          text: "How senior?",
        },
      ],
      toolCallId: id(6),
      turnId: id(8),
    });
    const stored = briefWithCard(card);
    const port = ports(stored);
    expect((await save(port, stored)).ok).toBe(true);
  });
});
