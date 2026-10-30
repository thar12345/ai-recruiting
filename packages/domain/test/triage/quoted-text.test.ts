import { describe, expect, it } from "vitest";

import { splitTriageQuotedText } from "../../src/index.ts";

describe("splitTriageQuotedText", () => {
  it("leaves a body with no quotation whole", () => {
    const body = "Thanks Sarah, this sounds interesting.\n\nDana";

    expect(splitTriageQuotedText(body)).toEqual({
      quoted: null,
      visible: body,
    });
  });

  it("collapses everything from an attribution line", () => {
    const body = [
      "Happy to talk this week.",
      "",
      "On Tue, Sep 2, 2026 at 9:14 AM Sarah Chen <sarah@warpcareers.com> wrote:",
      "> Hi Dana, I'm building out the founding team.",
      ">",
      "> Sarah",
    ].join("\n");

    expect(splitTriageQuotedText(body)).toEqual({
      quoted: [
        "On Tue, Sep 2, 2026 at 9:14 AM Sarah Chen <sarah@warpcareers.com> wrote:",
        "> Hi Dana, I'm building out the founding team.",
        ">",
        "> Sarah",
      ].join("\n"),
      visible: "Happy to talk this week.",
    });
  });

  it("recognises an attribution wrapped across two lines", () => {
    const body = [
      "Yes, please send times.",
      "On Tue, Sep 2, 2026 at 9:14 AM Sarah Chen <",
      "sarah@warpcareers.com> wrote:",
      "> Hi Dana",
    ].join("\n");

    expect(splitTriageQuotedText(body)).toEqual({
      quoted: [
        "On Tue, Sep 2, 2026 at 9:14 AM Sarah Chen <",
        "sarah@warpcareers.com> wrote:",
        "> Hi Dana",
      ].join("\n"),
      visible: "Yes, please send times.",
    });
  });

  it("collapses a trailing run of quoted lines with no attribution", () => {
    const body = "Not right now, thanks.\n\n> Hi Lena\n\n> Sarah\n";

    expect(splitTriageQuotedText(body)).toEqual({
      quoted: "> Hi Lena\n\n> Sarah",
      visible: "Not right now, thanks.",
    });
  });

  it("keeps an inline quote the candidate answered beneath", () => {
    const body = [
      "> What is the comp range?",
      "Around 180 base would work.",
      "> Remote?",
      "Yes, remote is a must.",
    ].join("\n");

    expect(splitTriageQuotedText(body)).toEqual({
      quoted: null,
      visible: body,
    });
  });

  it("collapses only the trailing run after inline answers", () => {
    const body = [
      "> Remote?",
      "Yes, remote is a must.",
      "",
      "> Hi Dana, I'm building out the founding team.",
      "> Sarah",
    ].join("\n");

    expect(splitTriageQuotedText(body)).toEqual({
      quoted: "> Hi Dana, I'm building out the founding team.\n> Sarah",
      visible: "> Remote?\nYes, remote is a must.",
    });
  });

  it("does not treat a sentence mentioning wrote as an attribution", () => {
    const body = "On reflection, I wrote: no thanks for now.";

    expect(splitTriageQuotedText(body).quoted).toBeNull();
  });

  it("shows a body that is only quotation whole", () => {
    const body = "On Tue, Sep 2, 2026 Sarah Chen wrote:\n> Hi Dana";

    expect(splitTriageQuotedText(body)).toEqual({
      quoted: null,
      visible: body,
    });
  });

  it("reads CRLF line endings", () => {
    const body = "Sounds good.\r\n\r\n> Hi Dana\r\n> Sarah";

    expect(splitTriageQuotedText(body)).toEqual({
      quoted: "> Hi Dana\n> Sarah",
      visible: "Sounds good.",
    });
  });

  it("collapses an attributed quoted tail in flattened provider text", () => {
    const visible = "No thanks Sent from my phone";
    const quoted =
      "> On Oct 25, 2026, at 11:17 AM, Alex <alex@example.test> wrote: > Following up. > Earlier message.";
    expect(splitTriageQuotedText(`${visible} ${quoted}`)).toEqual({
      visible,
      quoted,
    });
  });

  it("does not collapse an inline comparison or a sentence about writing", () => {
    for (const body of [
      "My target is > 200. On reflection, I wrote: no thanks.",
      "You wrote: > Is this interesting? Yes, please send details.",
      "> On reflection, I wrote: no thanks for now.",
      "> On Oct 25, 2026, at 11:17 AM, Alex <alex@example.test> wrote: > Earlier message.",
      "My response\n> On Oct 25, 2026, Alex <alex@example.test> wrote: > Question\nAn inline answer.",
    ]) {
      expect(splitTriageQuotedText(body)).toEqual({
        visible: body,
        quoted: null,
      });
    }
  });
});
