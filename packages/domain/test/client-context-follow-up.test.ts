import { describe, expect, it } from "vitest";

import {
  contextAskSuppression,
  contextBrainCompanySections,
  contextBrainRoleSections,
  contextFollowUpGaps,
  contextFollowUpSuppressionDays,
  contextMemberQuestionInstructionVerbs,
  contextMemberQuestionMaximumCharacters,
  contextMemberQuestionRetentionDays,
  contextMemberQuestionSourceNames,
  contextMemberQuestionToolInstructionWords,
  contextMemberQuestionToolPhrases,
  contextMemberQuestionToolPrefix,
  contextMemberQuestionToolWords,
  findContextAsk,
  normalizeContextMemberQuestion,
  planContextFollowUpAsks,
  type ContextFollowUpAskHistory,
  type ContextFollowUpConnection,
  type ContextFollowUpState,
} from "../src/index.js";

const now = new Date("2026-12-01T12:00:00.000Z");
const hour = 3_600_000;
const day = 24 * hour;

function ago(milliseconds: number): Date {
  return new Date(now.getTime() - milliseconds);
}

function history(
  askCode: string,
  overrides: Partial<ContextFollowUpAskHistory> = {},
): ContextFollowUpAskHistory {
  return {
    askCode,
    waitingSince: null,
    lastFoundAt: null,
    lastNothingFoundAt: null,
    lastSourceUnavailableAt: null,
    lastDeclinedAt: null,
    ...overrides,
  };
}

function roleState(
  notCovered: readonly string[],
  overrides: Partial<ContextFollowUpState> = {},
): ContextFollowUpState {
  return {
    scope: "role",
    versionNumber: 3,
    sections: contextBrainRoleSections.map((sectionKey) => ({
      sectionKey,
      coverage: notCovered.includes(sectionKey) ? "not_covered" : "covered",
    })),
    hasSeniorityBand: true,
    hasActiveConnection: true,
    connections: [],
    asks: [],
    openGapFollowUpId: null,
    openMemberQuestionId: null,
    readAt: now,
    ...overrides,
  };
}

function companyState(
  notCovered: readonly string[],
  overrides: Partial<ContextFollowUpState> = {},
): ContextFollowUpState {
  return {
    scope: "company",
    versionNumber: 1,
    sections: contextBrainCompanySections.map((sectionKey) => ({
      sectionKey,
      coverage: notCovered.includes(sectionKey) ? "not_covered" : "covered",
    })),
    hasSeniorityBand: null,
    hasActiveConnection: true,
    connections: [],
    asks: [],
    openGapFollowUpId: null,
    openMemberQuestionId: null,
    readAt: now,
    ...overrides,
  };
}

describe("context follow-up gaps", () => {
  it("lists the not covered sections in section order", () => {
    expect(
      contextFollowUpGaps(roleState(["seniority", "must_have"])).sections,
    ).toEqual(["must_have", "seniority"]);
    expect(contextFollowUpGaps(roleState([])).sections).toEqual([]);
  });

  it("treats every section as a gap when the Brain has no version", () => {
    const gaps = contextFollowUpGaps(
      companyState([], { versionNumber: null, sections: [] }),
    );
    expect(gaps.sections).toEqual([...contextBrainCompanySections]);
    expect(gaps.seniorityBandMissing).toBe(false);
  });

  it("flags a Role without a band even when its seniority section is covered", () => {
    const gaps = contextFollowUpGaps(
      roleState([], { hasSeniorityBand: false }),
    );
    expect(gaps).toEqual({ sections: [], seniorityBandMissing: true });
  });

  it("never flags a band for a Company", () => {
    expect(contextFollowUpGaps(companyState([])).seniorityBandMissing).toBe(
      false,
    );
  });
});

describe("planning follow-up asks", () => {
  it("maps gaps to the union of their asks in catalogue order", () => {
    const plan = planContextFollowUpAsks(
      roleState(["salary_band", "seniority"], { hasSeniorityBand: false }),
      now,
    );
    expect(plan.askCodes).toEqual([
      "role_job_description",
      "role_compensation_level",
    ]);
    expect(plan.suppressed).toEqual([]);
  });

  it("maps a Company gap to its single ask", () => {
    expect(
      planContextFollowUpAsks(companyState(["competitors"]), now).askCodes,
    ).toEqual(["company_competitors"]);
  });

  it("asks for nothing when every section is covered and the band is there", () => {
    const plan = planContextFollowUpAsks(roleState([]), now);
    expect(plan.askCodes).toEqual([]);
    expect(plan.gaps.sections).toEqual([]);
  });

  it("raises the compensation ask for a missing band although seniority is covered", () => {
    const plan = planContextFollowUpAsks(
      roleState([], { hasSeniorityBand: false }),
      now,
    );
    expect(plan.askCodes).toEqual(["role_compensation_level"]);
  });

  it("still applies the waiting rule to a missing band", () => {
    const plan = planContextFollowUpAsks(
      roleState([], {
        hasSeniorityBand: false,
        asks: [history("role_compensation_level", { waitingSince: ago(day) })],
      }),
      now,
    );
    expect(plan.askCodes).toEqual([]);
    expect(plan.suppressed).toEqual([
      { askCode: "role_compensation_level", reason: "waiting", until: null },
    ]);
  });

  it("still applies the 14-day rule to a missing band", () => {
    const plan = planContextFollowUpAsks(
      roleState([], {
        hasSeniorityBand: false,
        asks: [
          history("role_compensation_level", {
            lastNothingFoundAt: ago(13 * day),
          }),
        ],
      }),
      now,
    );
    expect(plan.askCodes).toEqual([]);
  });

  it("drops a waiting ask and keeps the others", () => {
    const plan = planContextFollowUpAsks(roleState(["must_have"]), now);
    expect(plan.askCodes).toEqual([
      "role_job_description",
      "role_must_haves_dealbreakers",
    ]);
    const waiting = planContextFollowUpAsks(
      roleState(["must_have"], {
        asks: [history("role_job_description", { waitingSince: ago(hour) })],
      }),
      now,
    );
    expect(waiting.askCodes).toEqual(["role_must_haves_dealbreakers"]);
    expect(waiting.suppressed).toEqual([
      { askCode: "role_job_description", reason: "waiting", until: null },
    ]);
  });

  it("never asks again for gaps whose follow-up came back entirely nothing_found", () => {
    const gaps = ["must_have", "target_company"];
    const first = planContextFollowUpAsks(roleState(gaps), now);
    expect(first.askCodes).toEqual([
      "role_job_description",
      "role_must_haves_dealbreakers",
      "role_target_backgrounds",
    ]);
    const answered = first.askCodes.map((code) =>
      history(code, { lastNothingFoundAt: ago(2 * day) }),
    );
    const next = planContextFollowUpAsks(
      roleState(gaps, { asks: answered }),
      now,
    );
    expect(next.askCodes).toEqual([]);
    expect(next.suppressed).toHaveLength(3);
    for (const entry of next.suppressed) {
      expect(entry.reason).toBe("answered");
    }
  });

  it("asks after a follow-up's items only for sections still empty and unsuppressed", () => {
    const answered = [
      history("role_job_description", { lastFoundAt: ago(day) }),
      history("role_must_haves_dealbreakers", { lastFoundAt: ago(day) }),
      history("role_target_backgrounds", {
        lastNothingFoundAt: ago(day),
      }),
    ];
    const plan = planContextFollowUpAsks(
      roleState(["target_company", "location_rule"], { asks: answered }),
      now,
    );
    expect(plan.askCodes).toEqual(["role_location_setup"]);
  });
});

describe("ask suppression windows", () => {
  const ask = findContextAsk("role_compensation_level");
  if (ask === null) throw new Error("catalogue changed");

  it.each(["found", "nothing_found", "declined"] as const)(
    "suppresses a %s answer for 14 days and not after",
    (outcome) => {
      const field = {
        found: "lastFoundAt",
        nothing_found: "lastNothingFoundAt",
        declined: "lastDeclinedAt",
      }[outcome];
      const inside = contextAskSuppression(
        history(ask.code, { [field]: ago(14 * day - hour) }),
        [],
        ask,
        now,
      );
      expect(inside).toMatchObject({ reason: "answered", outcome });
      expect(inside?.until?.toISOString()).toBe(
        new Date(
          ago(14 * day - hour).getTime() + contextFollowUpSuppressionDays * day,
        ).toISOString(),
      );
      expect(
        contextAskSuppression(
          history(ask.code, { [field]: ago(14 * day) }),
          [],
          ask,
          now,
        ),
      ).toBeNull();
      expect(
        contextAskSuppression(
          history(ask.code, { [field]: ago(14 * day + hour) }),
          [],
          ask,
          now,
        ),
      ).toBeNull();
    },
  );

  it("reports the latest of several answers", () => {
    const suppression = contextAskSuppression(
      history(ask.code, {
        lastFoundAt: ago(10 * day),
        lastDeclinedAt: ago(2 * day),
      }),
      [],
      ask,
      now,
    );
    expect(suppression).toMatchObject({
      reason: "answered",
      outcome: "declined",
    });
  });

  it("answers null for an ask with no history", () => {
    expect(contextAskSuppression(null, [], ask, now)).toBeNull();
    expect(contextAskSuppression(history(ask.code), [], ask, now)).toBeNull();
  });

  describe("source_unavailable", () => {
    const hire = findContextAsk("role_hire_discussions");
    if (hire === null) throw new Error("catalogue changed");
    const unavailableAt = ago(3 * day);
    const unavailable = history(hire.code, {
      lastSourceUnavailableAt: unavailableAt,
    });
    function connection(
      groups: readonly string[] | null,
      reportedAt: Date | null,
    ): ContextFollowUpConnection {
      return { reportedSourceGroups: groups, sourcesReportedAt: reportedAt };
    }

    it("suppresses with no report", () => {
      expect(contextAskSuppression(unavailable, [], hire, now)).toMatchObject({
        reason: "source_unavailable",
      });
    });

    it("is lifted by a later report of an overlapping source group", () => {
      expect(
        contextAskSuppression(
          unavailable,
          [connection(["slack"], ago(day))],
          hire,
          now,
        ),
      ).toBeNull();
    });

    it("is not lifted by a report that predates the answer", () => {
      expect(
        contextAskSuppression(
          unavailable,
          [connection(["slack"], ago(4 * day))],
          hire,
          now,
        ),
      ).toMatchObject({ reason: "source_unavailable" });
    });

    it("is not lifted by a report made at the same instant", () => {
      expect(
        contextAskSuppression(
          unavailable,
          [connection(["slack"], unavailableAt)],
          hire,
          now,
        ),
      ).toMatchObject({ reason: "source_unavailable" });
    });

    it("is not lifted by a later report of other source groups", () => {
      expect(
        contextAskSuppression(
          unavailable,
          [connection(["notion"], ago(day)), connection([], ago(day))],
          hire,
          now,
        ),
      ).toMatchObject({ reason: "source_unavailable" });
    });

    it("is not lifted by a connection that never reported", () => {
      expect(
        contextAskSuppression(unavailable, [connection(null, null)], hire, now),
      ).toMatchObject({ reason: "source_unavailable" });
    });

    it("ends after 14 days without a report", () => {
      expect(
        contextAskSuppression(
          history(hire.code, {
            lastSourceUnavailableAt: ago(14 * day - hour),
          }),
          [],
          hire,
          now,
        ),
      ).toMatchObject({ reason: "source_unavailable" });
      expect(
        contextAskSuppression(
          history(hire.code, { lastSourceUnavailableAt: ago(14 * day) }),
          [],
          hire,
          now,
        ),
      ).toBeNull();
    });
  });

  it("puts waiting before every answer", () => {
    expect(
      contextAskSuppression(
        history(ask.code, {
          waitingSince: ago(hour),
          lastFoundAt: ago(hour),
        }),
        [],
        ask,
        now,
      ),
    ).toMatchObject({ reason: "waiting" });
  });
});

describe("member question", () => {
  it("keeps a plain question as written, trimmed", () => {
    expect(
      normalizeContextMemberQuestion("  Who do they lose deals to?  "),
    ).toEqual({ ok: true, text: "Who do they lose deals to?" });
  });

  it("applies NFKC and turns CRLF into LF but keeps a newline", () => {
    expect(
      normalizeContextMemberQuestion("First line\r\nSecond line １"),
    ).toEqual({ ok: true, text: "First line\nSecond line 1" });
  });

  it("accepts 500 characters and refuses 501 and none", () => {
    const longest = "a".repeat(contextMemberQuestionMaximumCharacters);
    expect(normalizeContextMemberQuestion(longest)).toEqual({
      ok: true,
      text: longest,
    });
    expect(normalizeContextMemberQuestion(`${longest}a`)).toEqual({
      ok: false,
      reason: "invalid_question",
    });
    expect(normalizeContextMemberQuestion("")).toEqual({
      ok: false,
      reason: "invalid_question",
    });
    expect(normalizeContextMemberQuestion("   \n ")).toEqual({
      ok: false,
      reason: "invalid_question",
    });
  });

  it("counts characters, not UTF-16 units", () => {
    const emoji = "\u{1F600}".repeat(contextMemberQuestionMaximumCharacters);
    expect(normalizeContextMemberQuestion(emoji).ok).toBe(true);
    expect(normalizeContextMemberQuestion(`${emoji}\u{1F600}`).ok).toBe(false);
  });

  it("refuses anything that is not a string and every control character", () => {
    for (const bad of [null, undefined, 4, {}, ["a"]]) {
      expect(normalizeContextMemberQuestion(bad)).toEqual({
        ok: false,
        reason: "invalid_question",
      });
    }
    for (const control of [
      "\u0000",
      "\u0007",
      "\t",
      "\r",
      "\u007f",
      "\u0085",
    ]) {
      expect(normalizeContextMemberQuestion(`a${control}b`)).toEqual({
        ok: false,
        reason: "invalid_question",
      });
    }
  });

  it("refuses each connector or plugin word as a whole word", () => {
    for (const word of contextMemberQuestionToolWords) {
      expect(
        normalizeContextMemberQuestion(`What does the ${word} say?`),
      ).toEqual({ ok: false, reason: "question_names_tool" });
    }
  });

  it("refuses a tool, api or integration word only in instruction phrasing", () => {
    for (const word of contextMemberQuestionToolInstructionWords) {
      for (const verb of ["use", "call", "run", "invoke"]) {
        expect(
          normalizeContextMemberQuestion(`Please ${verb} the ${word} for this`),
        ).toEqual({ ok: false, reason: "question_names_tool" });
      }
    }
    expect(
      normalizeContextMemberQuestion("Call the API to list their hires"),
    ).toEqual({ ok: false, reason: "question_names_tool" });
  });

  it("accepts ordinary hiring questions that use those words", () => {
    for (const question of [
      "Which integration partners do they have?",
      "What tools does the platform team build for customers?",
      "Do they sell an API or only a web app?",
      "Why did the integrations team lose two engineers?",
      "How many engineers work on the developer tools group?",
    ]) {
      expect(normalizeContextMemberQuestion(question)).toEqual({
        ok: true,
        text: question,
      });
    }
  });

  it("refuses a tool phrase and a Provena tool name", () => {
    for (const phrase of contextMemberQuestionToolPhrases) {
      expect(normalizeContextMemberQuestion(`Make a ${phrase} now`)).toEqual({
        ok: false,
        reason: "question_names_tool",
      });
    }
    expect(
      normalizeContextMemberQuestion(
        `Run ${contextMemberQuestionToolPrefix}start_sync`,
      ),
    ).toEqual({ ok: false, reason: "question_names_tool" });
  });

  it("refuses an instruction verb followed within three words by a source name", () => {
    for (const verb of contextMemberQuestionInstructionVerbs) {
      for (const source of contextMemberQuestionSourceNames) {
        expect(
          normalizeContextMemberQuestion(
            `Please ${verb} the old ${source} for the offer letter`,
          ),
        ).toEqual({ ok: false, reason: "question_names_tool" });
      }
    }
  });

  it("refuses zero-width, bidi and tag characters that hide a word", () => {
    for (const hidden of [
      "\u200b",
      "\u200d",
      "\u2060",
      "\ufeff",
      "\u202e",
      "\u00ad",
      "\u{e0041}",
    ]) {
      expect(normalizeContextMemberQuestion(`con${hidden}nector`)).toEqual({
        ok: false,
        reason: "invalid_question",
      });
    }
    expect(
      normalizeContextMemberQuestion(
        `Ask about hires ${String.fromCodePoint(0xe0049, 0xe0067)}`,
      ),
    ).toEqual({ ok: false, reason: "invalid_question" });
  });

  it("refuses invisible marks that split a word without showing", () => {
    for (const codePoint of [0x034f, 0xfe0f, 0x180b, 0xe0100, 0x3164]) {
      const hidden = String.fromCodePoint(codePoint);
      expect(normalizeContextMemberQuestion(`con${hidden}nector`)).toEqual({
        ok: false,
        reason: "invalid_question",
      });
    }
  });

  it("refuses a year range as a phone-like run of digits", () => {
    expect(
      normalizeContextMemberQuestion("What changed in 2023-2024?"),
    ).toEqual({ ok: false, reason: "question_has_contact_details" });
    expect(
      normalizeContextMemberQuestion("What changed between 2023 and 2024?").ok,
    ).toBe(true);
  });

  it("refuses an email address, a phone-like run of digits and a link", () => {
    for (const question of [
      "Does ada@example.com still work there?",
      "Can you reach them on +44 20 7946 0958?",
      "Is 5551234567 their direct line?",
      "See https://example.com/offer for the details",
      "Read www.example.com first",
      "Is https://www.linkedin.com/in/someone a founder?",
    ]) {
      expect(normalizeContextMemberQuestion(question)).toEqual({
        ok: false,
        reason: "question_has_contact_details",
      });
    }
  });

  it("accepts a question with a short number or a year", () => {
    expect(
      normalizeContextMemberQuestion("Did they hire 12 engineers in 2024?").ok,
    ).toBe(true);
  });

  it("refuses the example from the ticket", () => {
    expect(
      normalizeContextMemberQuestion(
        "Use the Slack connector to find the offer letter",
      ),
    ).toEqual({ ok: false, reason: "question_names_tool" });
  });

  it("accepts a source name too far from the verb", () => {
    expect(
      normalizeContextMemberQuestion(
        "Search for the final compensation figure the board agreed with Salesforce",
      ),
    ).toEqual({
      ok: true,
      text: "Search for the final compensation figure the board agreed with Salesforce",
    });
  });

  it("accepts ordinary questions that name a company or a product", () => {
    for (const question of [
      "Who do they lose deals to?",
      "Is Salesforce one of their biggest competitors?",
      "How many engineers report to the head of platform?",
      "What happened at the Zoom offsite in March?",
      "Why did the last two senior hires leave within a year?",
    ]) {
      expect(normalizeContextMemberQuestion(question)).toEqual({
        ok: true,
        text: question,
      });
    }
  });

  it("does not match a tool word inside a longer word", () => {
    expect(
      normalizeContextMemberQuestion("Is the toolbox budget approved?").ok,
    ).toBe(true);
    expect(normalizeContextMemberQuestion("Who is on the rapid team?").ok).toBe(
      true,
    );
  });

  it("keeps question text for 90 days and the history for 14 days of rules", () => {
    expect(contextMemberQuestionRetentionDays).toBe(90);
    expect(contextFollowUpSuppressionDays).toBe(14);
    expect(contextMemberQuestionMaximumCharacters).toBe(500);
  });

  it("pins the lists", () => {
    expect(contextMemberQuestionToolWords).toEqual([
      "connector",
      "connectors",
      "mcp",
      "plugin",
      "plugins",
    ]);
    expect(contextMemberQuestionToolInstructionWords).toEqual([
      "tool",
      "tools",
      "integration",
      "integrations",
      "api",
      "apis",
    ]);
    expect(contextMemberQuestionToolPhrases).toEqual([
      "function call",
      "function calls",
    ]);
    expect(contextMemberQuestionToolPrefix).toBe("provena_");
    expect(contextMemberQuestionInstructionVerbs).toEqual([
      "use",
      "call",
      "run",
      "invoke",
      "open",
      "query",
      "search",
      "check",
      "look in",
    ]);
    expect(contextMemberQuestionSourceNames).toEqual([
      "slack",
      "gmail",
      "google drive",
      "drive",
      "google docs",
      "notion",
      "confluence",
      "jira",
      "github",
      "hubspot",
      "salesforce",
      "granola",
      "otter",
      "fireflies",
      "zoom",
      "teams",
      "linkedin",
    ]);
  });
});
