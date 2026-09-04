import { describe, expect, it } from "vitest";

import { composeSenderClosing } from "../src/index.js";

const sender = Object.freeze({
  companyName: "Warp",
  firstName: "Sarah",
  lastName: "Chen",
  title: "Head of Talent",
});

describe("composeSenderClosing", () => {
  // The contract: the name, then the title and the Company as one fact about
  // the sender. Three stacked lines read as a corporate footer; two read as a
  // person.
  it("puts the name on one line and the title beside the Company on the next", () => {
    expect(composeSenderClosing(sender)).toBe(
      "Sarah Chen\nHead of Talent @ Warp",
    );
  });

  // Provena writes no closing word. The drafting owns how the body ends, and a
  // formal closing reads stiff on a short follow-up.
  it("composes no closing word", () => {
    const closing = composeSenderClosing(sender);

    expect(closing.startsWith("Sarah")).toBe(true);
    expect(closing).not.toMatch(/best|thanks|regards|cheers/iu);
    expect(closing.split("\n")).toHaveLength(2);
  });

  it("trims and collapses a title typed with stray whitespace", () => {
    expect(
      composeSenderClosing({ ...sender, title: "  Head  of\tTalent  " }),
    ).toBe("Sarah Chen\nHead of Talent @ Warp");
  });

  it("collapses a title pasted with a line break in it", () => {
    expect(
      composeSenderClosing({ ...sender, title: "Head of Talent\nEMEA" }),
    ).toBe("Sarah Chen\nHead of Talent EMEA @ Warp");
  });

  // The composer never sees the body, so it cannot and must not decide that a
  // sender named in the copy needs no closing: the closing carries the title,
  // which the body does not.
  it("emits the same closing whether or not the body already names the sender", () => {
    const body = "…Sarah is hiring one senior SDR. Worth a look?\n\nSarah";

    expect(composeSenderClosing(sender)).toBe(
      "Sarah Chen\nHead of Talent @ Warp",
    );
    expect(body).toContain("Sarah");
  });

  // A Company name is the operator's own text. An '@' inside one is left alone
  // rather than escaped or rejected.
  it("leaves an @ inside a Company name where the operator put it", () => {
    expect(
      composeSenderClosing({ ...sender, companyName: "Warp @ Home" }),
    ).toBe("Sarah Chen\nHead of Talent @ Warp @ Home");
  });
});
