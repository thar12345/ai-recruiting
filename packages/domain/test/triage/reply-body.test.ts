import { describe, expect, it } from "vitest";

import {
  normalizeTriageReplyBodyForMatch,
  sanitizeTriageReplyBody,
  triageReplyBodyMaxLength,
} from "../../src/index.js";

describe("triage reply body", () => {
  it("normalises line endings and trims the outer whitespace", () => {
    expect(
      sanitizeTriageReplyBody("\r\n  Hi Dana,\r\n\r\nThursday works.\r\n  "),
    ).toStrictEqual({ ok: true, text: "Hi Dana,\n\nThursday works." });
  });

  it.each([
    ["", "empty"],
    [" \n\t ", "empty"],
    ["Hi <b>Dana</b>", "markup"],
    ["See <a href='https://warp.example'>this</a>", "markup"],
    ["Line one<br/>line two", "markup"],
    ["Fish &amp; chips", "markup"],
    ["Fish &#38; chips", "markup"],
    ["Fish &#38 chips", "markup"],
    ["Fish &#x26 chips", "markup"],
    ["a &lt b", "markup"],
    ["Fish &amp chips", "markup"],
    ["Fish &custom; chips", "markup"],
    ["Hi {first_name},", "variable"],
    ["Hi {compnay_name}", "variable"],
  ])("refuses %j as %s", (text, code) => {
    expect(sanitizeTriageReplyBody(text)).toStrictEqual({ code, ok: false });
  });

  it("keeps ordinary angle brackets and ampersands that are not markup", () => {
    expect(
      sanitizeTriageReplyBody(
        "Comp is < what you have & R&D at AT&T is fine <3",
      ),
    ).toMatchObject({ ok: true });
  });

  it("counts length after trimming, in UTF-16 code units", () => {
    const atBound = "x".repeat(triageReplyBodyMaxLength);
    expect(sanitizeTriageReplyBody(`${atBound}   \n`)).toStrictEqual({
      ok: true,
      text: atBound,
    });
    expect(sanitizeTriageReplyBody(`${atBound}y`)).toStrictEqual({
      code: "too_long",
      ok: false,
    });
    expect(
      sanitizeTriageReplyBody("😀".repeat(triageReplyBodyMaxLength / 2 + 1)),
    ).toStrictEqual({ code: "too_long", ok: false });
  });
});

describe("normalizeTriageReplyBodyForMatch", () => {
  it("preserves punctuation adjacent to inline links for send reconciliation", () => {
    expect(
      normalizeTriageReplyBodyForMatch(
        'Book (<a href="https://example.test/intro">https://example.test/intro</a>).',
      ),
    ).toBe("Book (https://example.test/intro).");
  });

  /**
   * Verbatim from a live Instantly run on 2026-09-17: the document
   * `GET /api/v2/emails` returned as `body.html` for a reply submitted to
   * `POST /api/v2/emails/reply` as `body.text`. The subject sits in `<title>`
   * and the submitted blank line came back as a single space.
   */
  const storedByInstantly = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <title>Re: Provena QA ordinary-day unfinished follow-up</title>
  </head>
  <body>
  Thanks for getting back to me. This is a Provena reply-threading check (run 02755afb, step 2). No action is needed.</body>
</html>`;
  const submittedText =
    "Thanks for getting back to me.\n\nThis is a Provena reply-threading check (run 02755afb, step 2). No action is needed.";

  it("reads the wrapped document back as the text that was submitted", () => {
    expect(normalizeTriageReplyBodyForMatch(storedByInstantly)).toBe(
      "Thanks for getting back to me. This is a Provena reply-threading check (run 02755afb, step 2). No action is needed.",
    );
    expect(normalizeTriageReplyBodyForMatch(storedByInstantly)).toBe(
      normalizeTriageReplyBodyForMatch(submittedText),
    );
  });

  it("matches escaped transport HTML without discarding valid literal angle brackets", () => {
    const plain =
      "R&D uses < and >; \"quoted\" & 'literal'.\n\nSam Lee\nHead of Talent @ Warp";
    const html =
      "R&amp;D uses &lt; and &gt;; &quot;quoted&quot; &amp; &#39;literal&#39;.<br/><br/>Sam Lee<br/>Head of Talent @ Warp";
    expect(sanitizeTriageReplyBody(plain).ok).toBe(true);
    expect(normalizeTriageReplyBodyForMatch(html)).toBe(
      normalizeTriageReplyBodyForMatch(plain),
    );
    expect(normalizeTriageReplyBodyForMatch(html)).not.toBe(
      normalizeTriageReplyBodyForMatch(plain.replace("< and >", "")),
    );
    expect(normalizeTriageReplyBodyForMatch("Value <3 and >1.")).toBe(
      "Value <3 and >1.",
    );
  });

  it("keeps a different body different", () => {
    expect(normalizeTriageReplyBodyForMatch(storedByInstantly)).not.toBe(
      normalizeTriageReplyBodyForMatch(
        "Thanks for getting back to me.\n\nThis is a Provena reply-threading check (run 02755afb, step 4). No action is needed.",
      ),
    );
    expect(
      normalizeTriageReplyBodyForMatch(
        storedByInstantly.replace("No action is needed.", ""),
      ),
    ).not.toBe(normalizeTriageReplyBodyForMatch(submittedText));
  });

  it("does not let a title, a script or a style leak into the body", () => {
    expect(
      normalizeTriageReplyBodyForMatch(
        "<head><title>Re: Subject</title></head><body><script>alert(1)</script><style>p{color:red}</style><p>Hi Dana</p></body>",
      ),
    ).toBe("Hi Dana");
  });

  it("separates what a tag separated and decodes the entities it is given", () => {
    expect(
      normalizeTriageReplyBodyForMatch(
        "<div>Tom &amp; Jerry&nbsp; say hi</div>\r\n\r\n<p>Sam Lee<br/>Head</p>",
      ),
    ).toBe("Tom & Jerry say hi Sam Lee Head");
    expect(normalizeTriageReplyBodyForMatch("a&amp;lt;b")).toBe("a&lt;b");
    expect(normalizeTriageReplyBodyForMatch("  ")).toBe("");
  });
});
