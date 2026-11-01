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

const unnamed = { firstName: null, fullName: null, lastName: null };

describe("age and gender statements are dropped whole", () => {
  const removed: readonly (readonly [string, string])[] = [
    ["a stated age", "52-year-old sales leader."],
    ["a spaced age", "A 41 year old rep."],
    ["aged", "Aged 34 and quota-carrying."],
    ["age of", "At the age of 29 I moved into sales."],
    ["years young", "Fifty is wrong: 40 years young and selling."],
    ["decade of life", "In my early forties I started cold calling."],
    ["decade of life, hyphenated", "I was a rep in my mid-30s."],
    ["born in a year", "Born in 1979, raised in Ohio."],
    ["born on", "Born on a farm."],
    ["born with a year later in the sentence", "Born in Ohio in 1981."],
    ["a birthday", "Birthday: May 1. Birthdate on file."],
    ["date of birth", "Date of birth: 1980."],
    ["a title", "Ms. Quill runs the team."],
    ["a title without a stop", "Mr Quill runs the team"],
    ["Mrs", "Mrs Quill leads outbound."],
    ["Sir", "Thank you, Sir, for the intro."],
    ["Miss before a name", "Miss Quill joined in 2020."],
    ["mother", "Mother of two, and a closer."],
    ["father", "Proud father who sells."],
    ["wife", "Wife and sales manager."],
    ["husband", "Married to a husband in tech."],
    ["son and daughter", "A son and a daughter."],
    ["woman", "A woman in tech."],
    ["women as a program", "Women in Sales lead"],
    ["a possessive", "Led the women's network."],
    ["men", "Mentored men and others."],
    ["chairwoman", "Chairwoman of the board."],
    ["chairman", "Chairman of the club."],
    ["businesswoman", "A businesswoman at heart."],
    ["salesman", "Top salesman 2021."],
    ["saleswoman", "Saleswoman of the year."],
    ["waitress", "Started as a waitress."],
    ["lady", "The lady who closes."],
    ["gentleman", "A gentleman of the old school."],
    ["female", "Female founder."],
    ["male", "Male-dominated industry."],
    ["guys", "Managed a team of guys."],
    ["uppercase", "MOTHER OF TWO."],
  ];

  it.each(removed)("removes %s", (_name, input) => {
    expect(scrubSourcingProfileText(input, unnamed)).not.toMatch(/\S/u);
  });

  it("drops only the sentence that states it, keeping the others", () => {
    expect(
      scrubSourcingProfileText(
        "Closed 40 deals a quarter. Mother of two. Built the SDR team.",
        unnamed,
      ),
    ).toBe("Closed 40 deals a quarter. Built the SDR team.");
  });

  it("drops a whole bullet line, and no more", () => {
    expect(
      scrubSourcingProfileText(
        "- Cold calling\n- Women in Sales lead\n- Outbound sequences",
        unnamed,
      ),
    ).toBe("- Cold calling\n\n- Outbound sequences");
  });

  it("does not split a sentence at a title's stop", () => {
    expect(
      scrubSourcingProfileText("Dr. Smith praised the pipeline.", unnamed),
    ).toBe("Dr. Smith praised the pipeline.");
    expect(
      scrubSourcingProfileText(
        "Ms. Quill praised it. Closed 12 deals.",
        unnamed,
      ),
    ).toBe("Closed 12 deals.");
  });

  const kept: readonly (readonly [string, string])[] = [
    ["a length of cold calling", "5 years of cold calling."],
    ["a length of experience", "Ten years' experience in outbound."],
    ["a length with a number", "10+ years in B2B sales."],
    ["a team size", "Managed a team of 12 SDRs."],
    ["call volume", "Made 200 calls a day."],
    ["a quota", "Hit 120% of quota."],
    ["a verb that looks like a title", "Never miss quota. Miss nothing."],
    ["MS as a degree, not a title", "MS in computer science teaching."],
    ["Manager and mentor", "Manager and mentor of reps."],
    ["a manhattan office", "Opened the Manhattan office."],
    ["a work date range", "Senior SDR, 2019-2022."],
    ["a year in an unrelated sentence", "Closed 40 deals in 2019."],
    ["a tenure", "Three years at Northwind."],
  ];

  it.each(kept)("keeps %s", (_name, input) => {
    expect(scrubSourcingProfileText(input, unnamed)).toBe(input);
  });

  /**
   * What a word list and a few patterns cannot see. Each of these still says
   * something about an age or a gender, and each passes through; the judge may
   * read them, and the stated residual in the file header is exactly this.
   */
  it("known residual: implied age or gender with no listed word passes through", () => {
    const passes = [
      "Raised two kids while building the team.",
      "Maternity leave in 2018, then back as team lead.",
      "Proud Latina founder of the SDR program.",
      "Retired after thirty years in sales and now consulting.",
      "Just finished college and started as an SDR.",
      "Nana to six grandchildren.",
      "Class clown turned closer.",
      "A seasoned veteran of the pipeline.",
      "Boomer-era sales methods, modernised.",
      "Pregnancy did not slow the quota.",
    ];
    for (const sentence of passes) {
      expect(scrubSourcingProfileText(sentence, unnamed)).toBe(sentence);
    }
  });
});

describe("names are replaced in any Unicode form", () => {
  const person = {
    firstName: "José",
    fullName: "José María O'Brien-García",
    lastName: "O'Brien-García",
  };

  it.each([
    ["precomposed", "José met O'Brien-García."],
    ["decomposed", "José met O'Brien-García."],
    ["without marks", "Jose met O'Brien-Garcia."],
    ["curly apostrophe", "Jose met O’Brien-Garcia."],
    ["a part of the hyphenated name", "Garcia led the team and Brien helped."],
    ["a soft hyphen inside", "Jo­sé led the team."],
    ["a zero-width space inside", "Jos​é led the team."],
    ["upper case", "JOSÉ MARÍA O'BRIEN-GARCÍA led the team."],
  ])("replaces the name written %s", (_name, text) => {
    const scrubbed = scrubSourcingProfileText(text, person);
    expect(scrubbed).not.toMatch(/jos|brien|garc/iu);
    expect(scrubbed).toContain("this person");
  });

  it("reads the first and last name from the full name when the provider gave none", () => {
    const fromFull = scrubSourcingProfileText(
      "Li Wu closed deals. Wu led. Li won.",
      {
        firstName: null,
        fullName: "Li Wu",
        lastName: null,
      },
    );
    const fromFields = scrubSourcingProfileText(
      "Li Wu closed deals. Wu led. Li won.",
      {
        firstName: "Li",
        fullName: "Li Wu",
        lastName: "Wu",
      },
    );
    expect(fromFull).toBe(fromFields);
    expect(fromFull).toBe(
      "this person closed deals. this person led. this person won.",
    );
  });

  it("treats a short middle name the same with or without the other fields", () => {
    const text = "Ana Bo Quill, Bo, and Ana. Do it.";
    const withFields = scrubSourcingProfileText(text, {
      firstName: "Ana",
      fullName: "Ana Bo Quill",
      lastName: "Quill",
    });
    const withoutFields = scrubSourcingProfileText(text, {
      firstName: null,
      fullName: "Ana Bo Quill",
      lastName: null,
    });
    expect(withFields).toBe(withoutFields);
    // A two-letter middle name is not replaced alone, so "Bo" and "Do" stay.
    expect(withFields).toBe("this person, Bo, and this person. Do it.");
  });

  it("does not replace a longer word that merely contains the name", () => {
    expect(scrubSourcingProfileText("Joséphine and Garciaville.", person)).toBe(
      "Joséphine and Garciaville.",
    );
  });

  it("leaves a nickname alone, which is a stated residual", () => {
    expect(scrubSourcingProfileText("Everyone calls him Pepe.", person)).toBe(
      "Everyone calls them Pepe.",
    );
  });
});

describe("contact details and links are removed", () => {
  it.each([
    ["a US phone", "Call +1 (415) 555-0100 any time.", "Call any time."],
    ["a plain phone", "Phone: 415-555-0100.", "Phone:."],
    ["an international phone", "Reach me on +44 20 7946 0958.", "Reach me on."],
    ["a handle", "Follow @quillsells for tips.", "Follow for tips."],
    ["a handle with a dot", "DM @avery.quill today.", "DM today."],
    ["about.me", "Profile: about.me/avery-quill.", "Profile:."],
    [
      "a schemeless link on any TLD",
      "See quill.xyz/portfolio and linktr.ee/avery.",
      "See and.",
    ],
    [
      "a link with a path and query",
      "More at example.studio/a/b?c=d here.",
      "More at here.",
    ],
  ])("removes %s", (_name, input, expected) => {
    expect(scrubSourcingProfileText(input, unnamed)).toBe(expected);
  });

  it("keeps what only looks like one", () => {
    for (const input of [
      "Senior SDR, 2019 - 2022.",
      "Closed 1,200 deals and 45 renewals.",
      "Worked at example.com for years.",
      "Handled B2B/SaaS accounts and and/or channels.",
      "Sold to the U.S. market, 300 accounts.",
    ]) {
      expect(scrubSourcingProfileText(input, unnamed)).toBe(input);
    }
  });
});
