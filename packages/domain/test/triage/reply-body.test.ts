import { describe, expect, it } from "vitest";

import {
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
