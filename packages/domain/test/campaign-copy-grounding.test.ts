import { describe, expect, it } from "vitest";

import {
  groundCampaignCopyDraft,
  type CampaignBodyModel,
  type CampaignCopyDraftedStep,
  type CampaignCopyDraftSources,
} from "../src/index.js";

function paragraph(text: string): CampaignBodyModel {
  return [{ children: [{ kind: "text", text }], kind: "paragraph" }];
}

function linked(text: string, href: string): CampaignBodyModel {
  return [
    {
      children: [{ children: [{ kind: "text", text }], href, kind: "link" }],
      kind: "paragraph",
    },
  ];
}

function sources(
  overrides: Partial<CampaignCopyDraftSources> = {},
): CampaignCopyDraftSources {
  return {
    antiPatterns: ["Agency-only background"],
    companyDomain: "warp.example",
    jobDescriptionSourceUrl: "https://boards.example/warp/staff-platform",
    knownText: [
      "Warp",
      "Staff Platform Engineer",
      "Warp builds developer tooling and raised $18M in 2025.",
    ],
    salaryBand: ["220,000 to 260,000 USD"],
    senderNames: ["Alex Morgan", "Jordan Lee"],
    ...overrides,
  };
}

function step(
  model: CampaignBodyModel,
  overrides: Partial<CampaignCopyDraftedStep> = {},
): CampaignCopyDraftedStep {
  return {
    links: [],
    model,
    stepNumber: 1,
    subject: null,
    ...overrides,
  };
}

describe("campaign copy grounding", () => {
  it.each([
    "I'm Alex Morgan and we're hiring.",
    "I’m Jordan Lee and we're hiring.",
    "My name is Alex and we're hiring.",
    "I'm reaching out about the role. My name is Jordan Lee.",
  ])("refuses a fixed mailbox identity in machine copy: %s", (text) => {
    expect(
      groundCampaignCopyDraft([step(paragraph(text))], sources()),
    ).toMatchObject({
      ok: false,
      violations: [{ code: "fixed_sender_identity", stepNumber: 1 }],
    });
  });

  it.each([
    "Best,\nAlex Morgan\nHead of Talent @ Warp",
    "Kind regards,\nJordan Lee",
    "Alex Morgan",
    "Best, Alex Morgan",
    "{sender_first_name}",
  ])("refuses a terminal machine signature: %s", (signature) => {
    expect(
      groundCampaignCopyDraft(
        [step(paragraph(`Would you like to talk?\n${signature}`))],
        sources(),
      ),
    ).toMatchObject({
      ok: false,
      violations: [{ code: "sender_signature_in_body", stepNumber: 1 }],
    });
  });

  it("detects a signature split across paragraphs, line breaks and link text", () => {
    const model: CampaignBodyModel = [
      ...paragraph("Would you like to talk?"),
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Best," },
          { kind: "break" },
          {
            kind: "link",
            href: "https://warp.example",
            children: [{ kind: "text", text: "Alex Morgan" }],
          },
          { kind: "break" },
          { kind: "text", text: "Head of Talent @ Warp" },
        ],
      },
    ];
    expect(groundCampaignCopyDraft([step(model)], sources())).toMatchObject({
      ok: false,
      violations: [{ code: "sender_signature_in_body" }],
    });
  });

  it.each([
    "Hi {first_name}, I'm {sender_first_name}. Would you like to talk?",
    "I'm reaching out about the role. Thanks for considering it.",
    "Alex Morgan leads the team. Would you like to meet them?",
    "This is Alex Morgan's team. Would you like to meet them?",
    "The best candidates enjoy building tools. Is this interesting?",
  ])(
    "preserves variable introductions and ordinary grounded prose: %s",
    (text) => {
      expect(
        groundCampaignCopyDraft([step(paragraph(text))], sources()),
      ).toMatchObject({ ok: true });
    },
  );

  it("accepts copy whose every claim the sources carry", () => {
    const result = groundCampaignCopyDraft(
      [
        step(linked("The brief", "https://warp.example/careers"), {
          links: ["https://warp.example/careers"],
          subject: "Staff Platform Engineer at Warp",
        }),
        step(paragraph("Warp builds developer tooling."), { stepNumber: 2 }),
      ],
      sources(),
    );

    expect(result).toStrictEqual({ ok: true, unverifiedSpans: [] });
  });

  it("accepts the exact job description URL and any address on the Company's domain", () => {
    for (const href of [
      "https://boards.example/warp/staff-platform",
      "https://warp.example/careers/platform",
      "https://jobs.warp.example/apply",
    ]) {
      expect(
        groundCampaignCopyDraft(
          [step(linked("Here", href), { links: [href] })],
          sources(),
        ),
      ).toMatchObject({ ok: true });
    }
  });

  it.each([
    ["another host", "https://unconsulted.example/role"],
    [
      "a job board page the description did not name",
      "https://boards.example/other",
    ],
    ["an address on no scheme it may use", "mailto:someone@warp.example"],
  ])("refuses a link to %s", (_label, href) => {
    const result = groundCampaignCopyDraft(
      [step(linked("Here", href), { links: [href] })],
      sources(),
    );

    expect(result).toMatchObject({
      ok: false,
      violations: [{ code: "link_not_in_sources", href, stepNumber: 1 }],
    });
  });

  it("refuses the salary band however it is phrased, and any figure lifted from it", () => {
    expect(
      groundCampaignCopyDraft(
        [step(paragraph("The band is 220,000 to 260,000 USD."))],
        sources(),
      ),
    ).toMatchObject({ ok: false });

    expect(
      groundCampaignCopyDraft(
        [step(paragraph("Base lands around 260,000 for this one."))],
        sources(),
      ),
    ).toMatchObject({
      ok: false,
      violations: expect.arrayContaining([
        { code: "compensation_disclosed", match: "260,000", stepNumber: 1 },
      ]),
    });
  });

  it("refuses an invented money figure and quotes one the sources carry", () => {
    expect(
      groundCampaignCopyDraft(
        [step(paragraph("They just closed a $40M round."))],
        sources(),
      ),
    ).toMatchObject({
      ok: false,
      violations: expect.arrayContaining([
        { code: "compensation_disclosed", match: "$40M", stepNumber: 1 },
      ]),
    });

    // The Company Brain records this one, so quoting it is grounded rather
    // than invented, and the CPL reads a fact the client gave us.
    expect(
      groundCampaignCopyDraft(
        [step(paragraph("They raised $18M in 2025."))],
        sources(),
      ),
    ).toMatchObject({ ok: true });
  });

  it("refuses an anti-pattern however it is cased or punctuated", () => {
    const result = groundCampaignCopyDraft(
      [step(paragraph("No agency only background, please."))],
      sources(),
    );

    expect(result).toMatchObject({
      ok: false,
      violations: [
        {
          code: "anti_pattern_mentioned",
          stepNumber: 1,
          text: "Agency-only background",
        },
      ],
    });
  });

  it.each([
    ["I saw your recent talk.", "I saw"],
    ["Noticed your work at another company.", "your work at"],
    ["I've been following the team for a while.", "I've been following"],
  ])("refuses %s as claimed knowledge of the recipient", (text, phrase) => {
    expect(
      groundCampaignCopyDraft([step(paragraph(text))], sources()),
    ).toMatchObject({
      ok: false,
      violations: expect.arrayContaining([
        { code: "recipient_knowledge_claimed", phrase, stepNumber: 1 },
      ]),
    });
  });

  it("checks the subject as well as the body", () => {
    expect(
      groundCampaignCopyDraft(
        [step(paragraph("A grounded body."), { subject: "I saw your post" })],
        sources(),
      ),
    ).toMatchObject({ ok: false });
  });

  it("records a proper noun the sources lack rather than refusing the draft", () => {
    const result = groundCampaignCopyDraft(
      [step(paragraph("They are backed by Synthetic Ventures today."))],
      sources(),
    );

    expect(result).toStrictEqual({
      ok: true,
      unverifiedSpans: [{ stepNumber: 1, text: "Synthetic Ventures" }],
    });
  });

  it("does not report a capitalised word that only opens a sentence", () => {
    expect(
      groundCampaignCopyDraft(
        [step(paragraph("Teams here own the toolchain. Scope is broad."))],
        sources(),
      ),
    ).toStrictEqual({ ok: true, unverifiedSpans: [] });
  });

  it("reports every violation in one pass, across every step", () => {
    const result = groundCampaignCopyDraft(
      [
        step(linked("Here", "https://unconsulted.example"), {
          links: ["https://unconsulted.example"],
        }),
        step(paragraph("I saw your work at another firm."), { stepNumber: 2 }),
      ],
      sources(),
    );

    expect(result).toMatchObject({ ok: false });
    if (result.ok) throw new Error("expected a refusal");
    expect(
      result.violations.map(({ code, stepNumber }) => [code, stepNumber]),
    ).toEqual(
      expect.arrayContaining([
        ["link_not_in_sources", 1],
        ["recipient_knowledge_claimed", 2],
      ]),
    );
  });

  it("reports no provenance when anything hard-fails, because nothing is persisted", () => {
    const result = groundCampaignCopyDraft(
      [
        step(
          paragraph("Backed by Synthetic Ventures. I saw your recent talk."),
        ),
      ],
      sources(),
    );

    expect(result).toMatchObject({ ok: false });
    expect(result).not.toHaveProperty("unverifiedSpans");
  });
});
