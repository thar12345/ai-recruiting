import { describe, expect, it } from "vitest";

import {
  extractSourcingProfileTextSections,
  scrubSourcingProfileText,
  sourcingProfileTextFromExaMarkdown,
  sourcingProfileTextMaximumLength,
} from "../src/sourcing-profile-text.ts";

const names = Object.freeze({
  firstName: "Jordan",
  fullName: "Jordan Q. Rivera",
  lastName: "Rivera",
});

const markdown = `# Jordan Q. Rivera

Senior outbound sales leader

## About
Jordan builds outbound teams. She loves cold calling and her team hit quota. [Our site](https://example.test/about) has more.
Reach me at jordan.rivera@example.test or www.example.test/jordan.

## Experience
### Sales Development Lead at Example Co
Led twelve SDRs doing cold outreach and outbound calls. He/him pronouns. Promoted twice.

## Education
Graduated from Example University in 2012.

## Social
https://www.linkedin.com/in/jordan-rivera

## Recommendations
"Jordan was a great manager," wrote Alex Smith.
`;

describe("extractSourcingProfileTextSections", () => {
  it("keeps only About and Experience, each by its own body", () => {
    const sections = extractSourcingProfileTextSections(markdown);
    expect(sections?.about).toContain("builds outbound teams");
    expect(sections?.experience).toContain("Sales Development Lead");
    expect(JSON.stringify(sections)).not.toContain("Example University");
    expect(JSON.stringify(sections)).not.toContain("linkedin.com");
    expect(JSON.stringify(sections)).not.toContain("Alex Smith");
    expect(JSON.stringify(sections)).not.toContain("Senior outbound sales");
  });

  it("returns null when the markdown has neither section", () => {
    expect(
      extractSourcingProfileTextSections("# Name\n\n## Education\nSchool"),
    ).toBeNull();
    expect(extractSourcingProfileTextSections("no headings at all")).toBeNull();
    expect(extractSourcingProfileTextSections("")).toBeNull();
  });

  it("matches headings case-insensitively, ends a section at the next heading and keeps sub-headings", () => {
    const sections = extractSourcingProfileTextSections(
      "# N\n## experience\n### Role one\nWork\n#### Detail\nMore\n## about\nHello\n## Skills\nHidden",
    );
    expect(sections?.experience).toBe("### Role one\nWork\n#### Detail\nMore");
    expect(sections?.about).toBe("Hello");
  });

  it("reads the first of a repeated section and ignores a level-three About", () => {
    const sections = extractSourcingProfileTextSections(
      "## About\nFirst\n## About\nSecond\n### About\nDeeper",
    );
    expect(sections?.about).toBe("First");
  });
});

describe("scrubSourcingProfileText", () => {
  it("replaces markdown links with their label and drops bare and schemeless URLs", () => {
    const scrubbed = scrubSourcingProfileText(
      "See [the post](https://example.test/p?id=1) and https://example.test/x or www.example.test/y, also linkedin.com/in/someone and ![logo](https://example.test/l.png) and <https://example.test/z>.",
      { firstName: null, fullName: null, lastName: null },
    );
    expect(scrubbed).toBe("See the post and or, also and logo and.");
    expect(scrubbed).not.toMatch(/https?:|www\.|linkedin\.com/u);
  });

  it("keeps a company domain that is not a link", () => {
    expect(
      scrubSourcingProfileText("Worked at example.com for years.", {
        firstName: null,
        fullName: null,
        lastName: null,
      }),
    ).toBe("Worked at example.com for years.");
  });

  it("drops email addresses", () => {
    expect(
      scrubSourcingProfileText("Write to jo.doe@example.test today.", {
        firstName: null,
        fullName: null,
        lastName: null,
      }),
    ).toBe("Write to today.");
  });

  it("replaces the full, first and last name case-insensitively on word boundaries", () => {
    const scrubbed = scrubSourcingProfileText(
      "JORDAN Q. RIVERA joined. rivera led it. Jordan's team. Riverair and Jordans stay.",
      names,
    );
    expect(scrubbed).toBe(
      "this person joined. this person led it. this person's team. Riverair and Jordans stay.",
    );
  });

  it("replaces a middle name token and a name split across lines", () => {
    const scrubbed = scrubSourcingProfileText("Mary\nAnne  Okafor ran it.", {
      firstName: "Mary",
      fullName: "Mary Anne Okafor",
      lastName: "Okafor",
    });
    expect(scrubbed).toBe("this person ran it.");
  });

  it("neutralizes gendered pronouns, keeping capitals and choosing possessive or object forms", () => {
    const scrubbed = scrubSourcingProfileText(
      "She manages her team. He promoted him and his peers. They trusted hers. She told herself and he told himself. Everyone promoted her.",
      { firstName: null, fullName: null, lastName: null },
    );
    expect(scrubbed).toBe(
      "They manages their team. They promoted them and their peers. They trusted theirs. They told themselves and they told themselves. Everyone promoted them.",
    );
    expect(scrubbed).not.toMatch(
      /\b(he|she|him|her|his|hers|himself|herself)\b/iu,
    );
  });

  it("removes he/him-style pairs, and turns a contracted subject into the subject itself", () => {
    const scrubbed = scrubSourcingProfileText(
      "Based in Austin (she/her). Pronouns: he/him/his. She's led it and he'll lead more.",
      { firstName: null, fullName: null, lastName: null },
    );
    expect(scrubbed).toBe(
      "Based in Austin. Pronouns:. This person's led it and this person'll lead more.",
    );
  });

  it("removes control characters and invisible marks but keeps line breaks", () => {
    const scrubbed = scrubSourcingProfileText(
      "Line\u0000 one‮​\nLine\ttwo\u0007﻿\u0085",
      { firstName: null, fullName: null, lastName: null },
    );
    expect(scrubbed).toBe("Line one\nLine two");
  });

  it("drops a sentence that says when someone graduated and keeps other years", () => {
    const scrubbed = scrubSourcingProfileText(
      "Graduated from Example University in 2012. Closed 40 deals in 2019. Class of 2010 alumna. Led a team.",
      { firstName: null, fullName: null, lastName: null },
    );
    expect(scrubbed).toBe("Closed 40 deals in 2019. Led a team.");
  });

  it("scrubs a hundred pathological twelve-thousand-character results in well under a second", () => {
    const none = { firstName: null, fullName: null, lastName: null };
    const inputs = [
      "a".repeat(12_000),
      "[".repeat(12_000),
      "a.".repeat(6_000),
      "![x](".repeat(2_000),
      "a@".repeat(6_000),
      "http://".repeat(1_700),
      " ".repeat(12_000),
    ];
    const started = performance.now();
    for (let round = 0; round < 15; round += 1) {
      for (const input of inputs) scrubSourcingProfileText(input, none);
    }
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("collapses blank runs", () => {
    expect(
      scrubSourcingProfileText("a\n\n\n\n\nb   c", {
        firstName: null,
        fullName: null,
        lastName: null,
      }),
    ).toBe("a\n\nb c");
  });
});

describe("sourcingProfileTextFromExaMarkdown", () => {
  it("stores only the scrubbed About and Experience, in that order", () => {
    const text = sourcingProfileTextFromExaMarkdown(markdown, names)!;
    expect(text.startsWith("## About\n")).toBe(true);
    expect(text.indexOf("## About")).toBeLessThan(
      text.indexOf("## Experience"),
    );
    expect(text).toContain("this person builds outbound teams");
    expect(text).toContain("They loves cold calling and their team hit quota");
    expect(text).toContain("Our site has more.");
    expect(text).toContain("Led twelve SDRs doing cold outreach");
    expect(text).not.toMatch(
      /Jordan|Rivera|example\.test|Example University/iu,
    );
    expect(text).not.toMatch(/\b(he|she|him|her|his)\b/iu);
    expect(text).not.toContain("Recommendations");
    expect(text).not.toContain("Alex Smith");
    expect(text).not.toContain("2012");
  });

  it("is null for no text, a format it does not recognise, or nothing left", () => {
    expect(sourcingProfileTextFromExaMarkdown(null, names)).toBeNull();
    expect(sourcingProfileTextFromExaMarkdown(undefined, names)).toBeNull();
    expect(sourcingProfileTextFromExaMarkdown("   ", names)).toBeNull();
    expect(
      sourcingProfileTextFromExaMarkdown(
        "Plain paragraph, no headings.",
        names,
      ),
    ).toBeNull();
    expect(
      sourcingProfileTextFromExaMarkdown(
        "# Name\n## About\nhttps://example.test\n",
        names,
      ),
    ).toBeNull();
  });

  it("caps the whole text at 4,000 characters cut at a whitespace boundary, and keeps room for Experience", () => {
    const words = (word: string, count: number) =>
      Array.from({ length: count }, () => word).join(" ");
    const text = sourcingProfileTextFromExaMarkdown(
      `# N\n## About\n${words("alpha", 1000)}\n## Experience\n${words("beta", 2000)}`,
      names,
    )!;
    expect(text.length).toBeLessThanOrEqual(sourcingProfileTextMaximumLength);
    expect(text).toContain("## Experience\nbeta");
    expect(text.endsWith("beta")).toBe(true);
    expect(text).not.toMatch(/alph$|bet$/u);
    const about = text.slice(0, text.indexOf("## Experience"));
    expect(about.length).toBeLessThanOrEqual(1_500 + "## About\n\n\n".length);
  });

  it("never splits a word or a surrogate pair at the cut", () => {
    const emoji = "\u{1F600}";
    const text = sourcingProfileTextFromExaMarkdown(
      `## Experience\n${Array.from({ length: 3000 }, () => `${emoji}${emoji}`).join(" ")}`,
      names,
    )!;
    expect(text.length).toBeLessThanOrEqual(sourcingProfileTextMaximumLength);
    expect(text.endsWith(`${emoji}${emoji}`)).toBe(true);
    // oxlint-disable-next-line no-control-regex
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u.test(text)).toBe(false);
  });

  it("is deterministic", () => {
    expect(sourcingProfileTextFromExaMarkdown(markdown, names)).toBe(
      sourcingProfileTextFromExaMarkdown(markdown, names),
    );
  });
});
