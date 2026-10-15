import { describe, expect, it } from "vitest";

import {
  groundTriageCandidateReply,
  groundTriageSubmissionNote,
  noteGroundingSpanWords,
  type TriageCandidateReplySources,
  type TriageSubmissionNoteSources,
} from "../../src/index.js";

function noteSources(
  overrides: Partial<TriageSubmissionNoteSources> = {},
): TriageSubmissionNoteSources {
  return {
    candidateMessages: [
      "Thanks for reaching out. I'm open to founding sales roles in the Bay Area.",
      "Happy to chat next week.",
    ],
    profileSnapshotText:
      "Dana Fox. SDR II at Plaid, 2021 to present. Closed enterprise deals with fintech buyers. Previously at Ramp.",
    ...overrides,
  };
}

function replySources(
  overrides: Partial<TriageCandidateReplySources> = {},
): TriageCandidateReplySources {
  return {
    antiPatterns: ["Agency-only background"],
    companyDomain: "warp.example",
    groundingText: [
      "Dana Fox: happy to chat next week.",
      "Warp raised $18M in 2025.",
      "Founding sales team, remote-friendly.",
    ],
    schedulingUrl: "https://cal.example/sarah/intro",
    ...overrides,
  };
}

describe("submission note grounding", () => {
  it("permits editorial labels but still grounds every bullet and factual heading", () => {
    expect(
      groundTriageSubmissionNote("## Relevant experience", noteSources()).ok,
    ).toBe(false);
    expect(
      groundTriageSubmissionNote(
        "## Relevant experience\n- Closed enterprise deals with fintech buyers.",
        noteSources(),
      ).ok,
    ).toBe(true);
    expect(
      groundTriageSubmissionNote(
        "## Managed forty successful salespeople\n- Closed enterprise deals with fintech buyers.",
        noteSources(),
      ).ok,
    ).toBe(false);
    expect(
      groundTriageSubmissionNote(
        "## Relevant experience\n- Managed forty successful salespeople.",
        noteSources(),
      ).ok,
    ).toBe(false);
  });
  it("accepts evidenced career progression and role terminology", () => {
    expect(
      groundTriageSubmissionNote(
        "Dana moved from Sales Development Representative to Senior Sales Development Representative at Example Payments, relevant to outbound prospecting at Nimbus.",
        noteSources({
          candidateMessages: [],
          profileSnapshotText:
            "Dana Fox. Sales Development Representative at Example Payments, 2021–2022. Senior Sales Development Representative at Example Payments, 2022–2024.",
          roleBrainText: "Nimbus requires outbound prospecting experience.",
        }),
      ),
    ).toStrictEqual({ ok: true, unverifiedProperNouns: [] });
  });

  it("does not treat a role requirement as candidate experience", () => {
    expect(
      groundTriageSubmissionNote(
        "Dana managed a team of twelve account executives.",
        noteSources({
          roleBrainText:
            "Must have managed a team of twelve account executives.",
        }),
      ),
    ).toMatchObject({
      ok: false,
      violations: [{ code: "unsupported_sentence" }],
    });
  });

  it("uses a three-word span", () => {
    expect(noteGroundingSpanWords).toBe(3);
  });

  it("accepts a note whose every sentence quotes a run from the profile or a message", () => {
    expect(
      groundTriageSubmissionNote(
        "Dana closed enterprise deals with fintech buyers at Plaid. She is open to founding sales roles.",
        noteSources(),
      ),
    ).toStrictEqual({ ok: true, unverifiedProperNouns: [] });
  });

  it("matches across casing, punctuation and function words", () => {
    expect(
      groundTriageSubmissionNote(
        "Closed ENTERPRISE deals, all with fintech-buyers.",
        noteSources(),
      ),
    ).toMatchObject({ ok: true });
  });

  it("refuses a sentence with no supporting run, naming it", () => {
    expect(
      groundTriageSubmissionNote(
        "Dana closed enterprise deals with fintech buyers. She managed a team of twelve account executives.",
        noteSources(),
      ),
    ).toStrictEqual({
      ok: false,
      violations: [
        {
          code: "unsupported_sentence",
          sentence: "She managed a team of twelve account executives.",
        },
      ],
    });
  });

  it("does not assemble a run across two separate sources", () => {
    expect(
      groundTriageSubmissionNote(
        "Previously at Ramp thanks reaching.",
        noteSources({
          candidateMessages: ["thanks reaching"],
          profileSnapshotText: "Previously at Ramp",
        }),
      ),
    ).toMatchObject({ ok: false });
  });

  it("requires a short sentence to carry all its content words as one run", () => {
    expect(
      groundTriageSubmissionNote("Happy to chat.", noteSources()),
    ).toMatchObject({ ok: true });
    expect(
      groundTriageSubmissionNote("Happy engineer.", noteSources()),
    ).toMatchObject({ ok: false });
  });

  it("refuses an email address, even one on a source", () => {
    expect(
      groundTriageSubmissionNote(
        "Closed enterprise deals with fintech buyers, dana@plaid.example.",
        noteSources(),
      ),
    ).toMatchObject({
      ok: false,
      violations: expect.arrayContaining([
        { code: "link", href: "dana@plaid.example" },
      ]),
    });
  });

  it("refuses a salary band the candidate wrote", () => {
    expect(
      groundTriageSubmissionNote(
        "Open to founding sales roles at 190-230k.",
        noteSources(),
      ),
    ).toMatchObject({
      ok: false,
      violations: [{ code: "compensation_figure", match: "190-230k" }],
    });
  });

  it("refuses any link, even one on a source", () => {
    expect(
      groundTriageSubmissionNote(
        "Closed enterprise deals with fintech buyers, see https://plaid.example/dana.",
        noteSources({
          profileSnapshotText:
            "Closed enterprise deals with fintech buyers, see https://plaid.example/dana",
        }),
      ),
    ).toStrictEqual({
      ok: false,
      violations: [{ code: "link", href: "https://plaid.example/dana" }],
    });
  });

  it("refuses any money figure, even one the candidate wrote", () => {
    const result = groundTriageSubmissionNote(
      "Dana is open to founding sales roles at $180k base.",
      noteSources({
        candidateMessages: ["I'm open to founding sales roles at $180k base."],
      }),
    );
    expect(result).toStrictEqual({
      ok: false,
      violations: [{ code: "compensation_figure", match: "$180k" }],
    });
  });

  it("refuses a claim to know the recipient", () => {
    expect(
      groundTriageSubmissionNote(
        "I saw closed enterprise deals with fintech buyers.",
        noteSources(),
      ),
    ).toMatchObject({
      ok: false,
      violations: [{ code: "recipient_knowledge", phrase: "I saw" }],
    });
  });

  it("records a proper noun the sources lack rather than refusing", () => {
    expect(
      groundTriageSubmissionNote(
        "Dana closed enterprise deals with fintech buyers at Stripe.",
        noteSources(),
      ),
    ).toStrictEqual({ ok: true, unverifiedProperNouns: ["Stripe"] });
  });
});

describe("candidate reply grounding", () => {
  it("accepts a reply with the scheduling page and a Company link", () => {
    expect(
      groundTriageCandidateReply(
        "Great to hear, Dana. Pick a time at https://cal.example/sarah/intro?utm=triage and read https://jobs.warp.example/founding-sales.",
        replySources(),
      ),
    ).toStrictEqual({ ok: true, unverifiedProperNouns: [] });
  });

  it.each([
    ["another host", "https://elsewhere.example/role"],
    ["another page on the scheduler", "https://cal.example/sarah/other"],
    ["plain http on the Company domain", "http://warp.example/careers"],
    ["an email address on another domain", "sarah@elsewhere.example"],
    ["a mailto link on another domain", "mailto:sarah@elsewhere.example"],
    ["an email address on a lookalike domain", "sarah@notwarp.example"],
    ["a bare host with a path", "evil.example/x"],
  ])("refuses %s", (_label, href) => {
    expect(
      groundTriageCandidateReply(`Details: ${href}.`, replySources()),
    ).toStrictEqual({
      ok: false,
      violations: [{ code: "link_not_allowed", href }],
    });
  });

  it.each([
    ["an underscore", "x_https://evil.example/x", "https://evil.example/x"],
    ["a digit", "1https://evil.example/x", "https://evil.example/x"],
    ["markdown link syntax", "[here](evil.io/x)", "evil.io/x"],
  ])("finds a link glued to %s", (_label, text, href) => {
    expect(
      groundTriageCandidateReply(`See ${text} today.`, replySources()),
    ).toStrictEqual({
      ok: false,
      violations: [{ code: "link_not_allowed", href }],
    });
  });

  it("does not read technology names, abbreviations or versions as links", () => {
    expect(
      groundTriageCandidateReply(
        "The stack is Node.js/React and ASP.NET, e.g. version 1.2.3 and v2.0/beta.",
        replySources(),
      ),
    ).toMatchObject({ ok: true });
  });

  it.each([
    ["on the Company domain", "sarah@warp.example"],
    ["on a Company subdomain", "sarah@talent.warp.example"],
    ["as mailto on the Company domain", "mailto:sarah@warp.example"],
  ])("allows an email address %s", (_label, address) => {
    expect(
      groundTriageCandidateReply(
        `Write to ${address} anytime.`,
        replySources(),
      ),
    ).toMatchObject({ ok: true });
  });

  it("allows a bare Company host with a path", () => {
    expect(
      groundTriageCandidateReply(
        "The brief is at jobs.warp.example/founding-sales today.",
        replySources(),
      ),
    ).toMatchObject({ ok: true });
  });

  it("reads a www. address as https", () => {
    expect(
      groundTriageCandidateReply(
        "More at www.warp.example/about.",
        replySources(),
      ),
    ).toMatchObject({ ok: true });
  });

  it.each([
    ["a symbol figure", "Base is $200k.", ["$200k"]],
    ["a figure the sources carry", "Warp raised $18M last year.", ["$18M"]],
    ["a bare k band", "The band is 190-230k.", ["190-230k"]],
    ["a symbol band", "Think $190k–$230k.", ["$190k–$230k"]],
    ["a code-first figure", "Around USD 250,000 base.", ["USD 250,000"]],
    ["a code-last figure", "Around 250,000 EUR base.", ["250,000 EUR"]],
    ["a pound figure", "Roughly £95k.", ["£95k"]],
  ])("refuses every compensation figure: %s", (_label, body, matches) => {
    expect(groundTriageCandidateReply(body, replySources())).toStrictEqual({
      ok: false,
      violations: matches.map((match) => ({
        code: "compensation_figure",
        match,
      })),
    });
  });

  it("does not read counts, durations or dates as money", () => {
    expect(
      groundTriageCandidateReply(
        "Warp has 1500 staff, the role needs 2 years, and it starts March 2026 with 3 kids-friendly perks.",
        replySources({
          groundingText: [
            "Warp has 1500 staff, the role needs 2 years, and it starts March 2026 with 3 kids-friendly perks.",
          ],
        }),
      ),
    ).toStrictEqual({ ok: true, unverifiedProperNouns: [] });
  });

  it("refuses an anti-pattern and a claim to know the recipient together", () => {
    expect(
      groundTriageCandidateReply(
        "I noticed your agency only background.",
        replySources(),
      ),
    ).toStrictEqual({
      ok: false,
      violations: [
        { code: "anti_pattern", text: "Agency-only background" },
        { code: "recipient_knowledge", phrase: "I noticed" },
      ],
    });
  });

  it("allows no link when neither source is known", () => {
    expect(
      groundTriageCandidateReply(
        "See https://warp.example.",
        replySources({ companyDomain: null, schedulingUrl: null }),
      ),
    ).toMatchObject({ ok: false });
  });

  it("records a proper noun the sources lack", () => {
    expect(
      groundTriageCandidateReply(
        "The team works closely with Acme Capital.",
        replySources(),
      ),
    ).toStrictEqual({ ok: true, unverifiedProperNouns: ["Acme Capital"] });
  });
});
