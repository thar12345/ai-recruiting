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
    ["a spelled age", "Fifty-two-year-old sales leader."],
    [
      "a spelled age in words with a space",
      "Thirty four years old and selling.",
    ],
    ["yrs old", "34 yrs old and quota-carrying."],
    ["yo", "52yo SDR manager."],
    ["years of age", "34 years of age, in outbound."],
    ["a spelled years of age", "Forty years of age."],
    ["fiancée", "Engaged to my fiancée."],
    ["fiance", "Meet my fiance Sam."],
    ["grandson", "Proud of my grandson."],
    ["granddaughter", "A granddaughter on the way."],
    ["grandmother", "Learned selling from my grandmother."],
    ["grandfather", "Learned selling from my grandfather."],
    ["aunt", "My aunt ran a shop."],
    ["uncle", "My uncle ran a shop."],
    ["niece", "Hired my niece."],
    ["nephew", "Hired my nephew."],
    ["motherhood", "Balancing motherhood and quota."],
    ["fatherhood", "Balancing fatherhood and quota."],
    ["MR with a stop", "MR. Quill runs the team."],
    ["MRS", "MRS Quill leads outbound."],
    ["Ma'am with a curly apostrophe", "Yes, Ma\u2019am, closed."],
    ["Ma'am with a straight apostrophe", "Yes, Ma'am, closed."],
    ["Mom", "Mom of two."],
    ["MOM", "MOM OF TWO."],
    ["mum", "Mum of three."],
    ["a brother alone", "Brothers in arms."],
    ["a hyphenated gendered term that is not exempt", "Women-led teams."],
  ];

  it.each(removed)("removes %s", (_name, input) => {
    expect(scrubSourcingProfileText(input, unnamed)).not.toMatch(/\S/u);
  });

  it("ends a sentence at a company suffix when a capital follows, so the clause before it stays", () => {
    expect(
      scrubSourcingProfileText(
        "Led sales at Acme Inc. Mother of two. Built the team.",
        unnamed,
      ),
    ).toBe("Led sales at Acme Inc. Built the team.");
  });

  it("keeps a company suffix's stop inside the sentence when a lowercase word follows", () => {
    expect(
      scrubSourcingProfileText(
        "Acme Inc. is hiring SDRs. Mother of two.",
        unnamed,
      ),
    ).toBe("Acme Inc. is hiring SDRs.");
  });

  it("keeps a title's stop inside the sentence even before a capital", () => {
    expect(scrubSourcingProfileText("Sr. SDR at Northwind.", unnamed)).toBe(
      "Sr. SDR at Northwind.",
    );
    expect(
      scrubSourcingProfileText("Sr. SDR at Northwind. Mother of two.", unnamed),
    ).toBe("Sr. SDR at Northwind.");
  });

  it("replaces the name before judging, so a person named for a listed word keeps their sentences", () => {
    for (const name of ["Guy", "Gal", "Son", "Man"]) {
      expect(
        scrubSourcingProfileText(`${name} led the SDR team. Mother of two.`, {
          firstName: name,
          fullName: `${name} Quill`,
          lastName: "Quill",
        }),
      ).toBe("this person led the SDR team.");
    }
  });

  it("still catches a title in front of a replaced name", () => {
    expect(
      scrubSourcingProfileText("Ms. Rivera praised it. Closed 12 deals.", {
        firstName: "Jordan",
        fullName: "Jordan Rivera",
        lastName: "Rivera",
      }),
    ).toBe("Closed 12 deals.");
    expect(
      scrubSourcingProfileText("Miss Rivera joined. Closed 12 deals.", {
        firstName: "Jordan",
        fullName: "Jordan Rivera",
        lastName: "Rivera",
      }),
    ).toBe("Closed 12 deals.");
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
    ["month over month", "Grew pipeline 12% MoM."],
    ["month over month in a sentence", "Hit 8% MoM growth for a year."],
    ["a mom-and-pop shop", "Sold to mom-and-pop shops."],
    ["man-hours", "Saved 400 man-hours a quarter."],
    ["man-days", "Budgeted 90 man-days."],
    ["a sister company", "Sold into a sister company."],
    ["sister companies", "Sold into sister companies."],
    ["a company name with Brothers", "Led sales at Lehman Brothers."],
    ["a company name with Sons", "Supplied Smith & Sons."],
    ["a company age", "Joined a 5-year-old startup and built outbound."],
    ["a company age spelled", "Joined a five-year-old company."],
    [
      "a company age with one word between",
      "Joined a 5-year-old fast-growing startup.",
    ],
    ["an age of invoices", "Collected invoices aged 90 days."],
    ["an age range of invoices", "Collected invoices aged 30-60 days."],
    ["a title that is a degree in capitals", "Earned an MS."],
    ["a degree and a company name", "MS in computer science."],
    ["MR as an imaging term", "Sold MR imaging systems."],
    ["a title-like name at a company", "Head of Sales @Stripe"],
    ["a Dr. and a St. in a name", "Dr. Quill met the St. Louis team."],
  ];

  it.each(kept)("keeps %s", (_name, input) => {
    expect(scrubSourcingProfileText(input, unnamed)).toBe(input);
  });

  /**
   * What a word list and a few patterns cannot see. Each of these still says
   * something about an age, a gender or a person, and each passes through; the
   * judge may read them, and the residual in the file header is exactly this.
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

  it("known residual: another language, another title and another person pass through", () => {
    const passes = [
      "Madre de dos hijos y gerente de ventas.",
      "Mutter von zwei Kindern, Vertriebsleiterin.",
      "MS Rivera led the team.",
      "Mentored Casey Okafor and Sam Lee.",
    ];
    for (const sentence of passes) {
      expect(scrubSourcingProfileText(sentence, unnamed)).toBe(sentence);
    }
  });

  it("known residual: contact details written to dodge a pattern pass through", () => {
    const passes = [
      "Write to avery at example dot test.",
      "Call four one five, five five five, zero one zero zero.",
      "DM @AveryQuill for tips.",
      "See quill.xyz/portfolio.",
      "Worked at example.com for years.",
      "Reach 800 555 000 now.",
    ];
    for (const sentence of passes) {
      expect(scrubSourcingProfileText(sentence, unnamed)).toBe(sentence);
    }
  });

  it("accepts dropping what a thing list does not name and uppercase MOM", () => {
    for (const sentence of [
      "The company is 5 years old.",
      "MOM and dad.",
      "Hit quota MOM.",
    ]) {
      expect(scrubSourcingProfileText(sentence, unnamed)).toBe("");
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

  it.each([
    ["Søren", "Søren led it.", "Soren led it."],
    ["Soren", "Søren led it.", "Soren led it."],
    ["Đức", "Duc led it.", "Đức led it."],
    ["Duc", "Duc led it.", "Đức led it."],
    ["Łukasz", "Lukasz led it.", "Łukasz led it."],
    ["Lukasz", "Lukasz led it.", "Łukasz led it."],
  ])("folds %s both ways", (name, ...texts) => {
    for (const text of texts) {
      expect(
        scrubSourcingProfileText(text, {
          firstName: name,
          fullName: name,
          lastName: null,
        }),
      ).toBe("this person led it.");
    }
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
      "a schemeless link on a personal host",
      "See github.com/avery and linktr.ee/avery.",
      "See and.",
    ],
    [
      "a link with a path and query",
      "More at www.calendly.com/avery/30min?c=d here.",
      "More at here.",
    ],
    [
      "a schemeless link on a subdomain of a personal host",
      "See uk.linkedin.com/in/avery-quill, twitter.com/avery, x.com/avery, instagram.com/avery, facebook.com/avery.",
      "See,,,,.",
    ],
    [
      "a phone in brackets, with no bracket left behind",
      "Phone: (415) 555-0100.",
      "Phone:.",
    ],
    [
      "a phone in brackets with a country code",
      "Call +1 415 555 0100 (cell).",
      "Call (cell).",
    ],
    [
      "a phone wrapped in brackets",
      "Reach me (415 555 0100) soon.",
      "Reach me soon.",
    ],
    [
      "a phone in a bracketed aside",
      "Open to talk (call 415 555 0100).",
      "Open to talk (call).",
    ],
    ["a handle with a digit", "Follow @Quill2 now.", "Follow now."],
    ["a handle with an underscore", "Follow @Avery_Quill now.", "Follow now."],
    ["a handle at the end of a sentence", "Follow @averyquill.", "Follow."],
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
      "Salesforce.com/HubSpot and Outreach.io/Salesloft stacks.",
      "Built in Node.js/React on quill.xyz/portfolio.",
      "Head of Sales @Stripe",
      "Senior SDR 2017 - 2019 (2 years)",
      "Senior SDR 2019-01 - 2022-03",
      "SDR, 03.2019 - 11.2022",
      "Roles 2018-2020 2021-2023",
      "Q1 2019-2022",
      "Revenue 100 000 000",
      "Revenue 5 000 000 and 12.500.000",
    ]) {
      expect(scrubSourcingProfileText(input, unnamed)).toBe(input);
    }
  });
});
