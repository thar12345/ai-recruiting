import { describe, expect, it } from "vitest";

import {
  classifyStrategyCriterionEvidence,
  isStrategyCriterionEvidenceKinds,
  normalizeStrategyCriterionEvidenceText,
  strategyCriterionEvidenceClassifierVersion,
  strategyCriterionEvidenceClassifierVersionV1,
  strategyCriterionEvidenceClassifierVersionV2,
  strategyCriterionEvidenceClassifierVersionV3,
  strategyCriterionEvidenceClassifierVersionV4,
  strategyCriterionEvidenceClassifierVersions,
  strategyCriterionEvidenceKeywordsV1,
  strategyCriterionEvidenceKeywordsV2,
  strategyCriterionEvidenceKeywordsV3,
  strategyCriterionEvidenceKinds,
  strategyCriterionStructuredLabelPhrasesV4,
  strategyCriterionTitleFamilyHeadsV4,
  strategyCriterionTitleFamilyModifiersV4,
} from "../src/index.js";

/**
 * Parity vectors shared with
 * supabase/tests/72_candidate_evidence_classifier_v4.test.sql.
 */
export const classifierV4Vectors = [
  {
    // The String AI Strategy v4 title criterion from generation prompt v13.
    description:
      "Current job title is a software, backend, platform, infrastructure, data or full stack engineer title.",
    label: "Relevant current engineering title",
    v3: ["prose", "title"],
    v4: ["title"],
  },
  {
    description:
      "Current job title is a site reliability or machine learning engineer title.",
    label: "Reliability or ML engineer title",
    v3: ["prose", "title"],
    v4: ["title"],
  },
  {
    description: "Current job title is a production or quality engineer title.",
    label: "Production or quality engineer title",
    v3: ["prose", "title"],
    v4: ["title"],
  },
  {
    description:
      "Current employer industry is Technology, Information and Internet.",
    label: "Internet industry",
    v3: ["industry", "prose"],
    v4: ["industry"],
  },
  {
    description: "Current employer industry is IT Services and IT Consulting.",
    label: "Services industry",
    v3: ["industry", "prose"],
    v4: ["industry"],
  },
  {
    description: "Current seniority level is Owner / Partner.",
    label: "Partner-level seniority",
    v3: ["prose", "seniority"],
    v4: ["seniority"],
  },
  {
    // A title run keeps every prose word outside it.
    description: "Backend infrastructure engineers who build scalable systems.",
    label: "Infrastructure builders",
    v3: ["prose", "title"],
    v4: ["prose", "title"],
  },
  {
    // A technology is a skill, never a title-family modifier.
    description: "Is an experienced Python developer.",
    label: "Python developer",
    v3: ["prose", "title"],
    v4: ["prose", "title"],
  },
  {
    // A modifier run that never reaches an engineer or developer head stays prose.
    description: "Deep infrastructure and data platform work.",
    label: "Infrastructure depth",
    v3: ["prose"],
    v4: ["prose"],
  },
  {
    description:
      "Experience with web crawling, browser automation, parsing, data extraction, developer tools, data infrastructure, search, integrations, workflow automation, or API products.",
    label: "Web-data or adjacent product experience",
    v3: ["prose", "title"],
    v4: ["prose", "title"],
  },
  {
    description:
      "Evidence of hands-on individual-contributor work, sound technical decision-making, independent execution, and constructive support for nearby engineers.",
    label: "Hands-on senior IC judgment",
    v3: ["prose", "seniority", "title"],
    v4: ["prose", "seniority", "title"],
  },
  {
    description:
      "Current job title is a software, backend, platform or data engineer title.",
    label: "Software engineer title",
    v3: ["title"],
    v4: ["title"],
  },
] as const;

describe("criterion evidence classification", () => {
  it.each([
    {
      criterion: {
        label: "Metro location fit",
        description: "Lives in the New York City metro area.",
      },
      expected: { evidenceKinds: ["location"], resolvableOnSearch: true },
    },
    {
      criterion: {
        label: "Founder title",
        description: "Current title is founder or CTO.",
      },
      expected: { evidenceKinds: ["title"], resolvableOnSearch: true },
    },
    {
      criterion: {
        label: "Senior engineer title at a startup",
        description: "Holds a senior engineer title at a startup.",
      },
      expected: {
        evidenceKinds: ["company_size", "seniority", "title"],
        resolvableOnSearch: true,
      },
    },
    {
      criterion: {
        label: "Production ownership",
        description: "Owned production systems.",
      },
      expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
    },
    {
      criterion: {
        label: "Mentoring engineers",
        description: "Mentors other engineers.",
      },
      expected: {
        evidenceKinds: ["prose", "title"],
        resolvableOnSearch: false,
      },
    },
    {
      criterion: {
        label: "Culture add",
        description: "Would be a thoughtful teammate.",
      },
      expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
    },
  ])("classifies $criterion.label", ({ criterion, expected }) => {
    expect(classifyStrategyCriterionEvidence(criterion)).toEqual(expected);
  });

  it("matches whole normalized tokens only", () => {
    expect(
      normalizeStrategyCriterionEvidenceText(" End-To-End, CO-FOUNDER! "),
    ).toBe("end to end co founder");
    expect(
      classifyStrategyCriterionEvidence({
        label: "End-To-End",
        description: "Delivery.",
      }).evidenceKinds,
    ).toEqual(["prose"]);
    // "own" and "vp" must not match inside unrelated words.
    expect(
      classifyStrategyCriterionEvidence({
        label: "Known clowns",
        description: "Visits vpn towns.",
      }),
    ).toEqual({ evidenceKinds: ["prose"], resolvableOnSearch: false });
    // Non-ASCII letters are separators, never lowercased into keywords.
    expect(normalizeStrategyCriterionEvidenceText("İC Élan")).toBe("c lan");
  });

  it("keeps the versioned keyword tables canonical for their SQL mirrors", () => {
    expect(strategyCriterionEvidenceClassifierVersion).toBe(
      "strategy-criterion-evidence-v4",
    );
    expect([...strategyCriterionEvidenceClassifierVersions]).toEqual([
      "strategy-criterion-evidence-v1",
      "strategy-criterion-evidence-v2",
      "strategy-criterion-evidence-v3",
      "strategy-criterion-evidence-v4",
    ]);
    for (const phrases of [
      strategyCriterionTitleFamilyHeadsV4,
      strategyCriterionTitleFamilyModifiersV4,
      strategyCriterionStructuredLabelPhrasesV4,
    ]) {
      expect([...phrases]).toEqual([...new Set(phrases)].sort());
      for (const phrase of phrases)
        expect(normalizeStrategyCriterionEvidenceText(phrase)).toBe(phrase);
    }
    // The v1 kinds stay alphabetical; relocation is appended so pinned v1
    // kind lists keep their canonical order.
    const v1Kinds = strategyCriterionEvidenceKinds.slice(0, -1);
    expect(v1Kinds).toEqual([...v1Kinds].sort());
    expect(strategyCriterionEvidenceKinds.at(-1)).toBe("relocation");
    expect(Object.keys(strategyCriterionEvidenceKeywordsV1).sort()).toEqual(
      [...v1Kinds].sort(),
    );
    const v3AmendedKinds = ["company_status", "tenure", "title"];
    for (const kind of strategyCriterionEvidenceKinds) {
      for (const keywords of [
        strategyCriterionEvidenceKeywordsV2[kind],
        strategyCriterionEvidenceKeywordsV3[kind],
      ]) {
        expect(keywords.length).toBeGreaterThan(0);
        expect([...keywords]).toEqual([...new Set(keywords)].sort());
        for (const keyword of keywords)
          expect(normalizeStrategyCriterionEvidenceText(keyword)).toBe(keyword);
      }
      if (kind !== "relocation")
        expect(strategyCriterionEvidenceKeywordsV2[kind]).toBe(
          strategyCriterionEvidenceKeywordsV1[kind],
        );
      // v3 only adds keywords, and only to the three amended kinds.
      if (v3AmendedKinds.includes(kind))
        expect(strategyCriterionEvidenceKeywordsV3[kind]).toEqual(
          expect.arrayContaining([
            ...strategyCriterionEvidenceKeywordsV2[kind],
          ]),
        );
      else
        expect(strategyCriterionEvidenceKeywordsV3[kind]).toBe(
          strategyCriterionEvidenceKeywordsV2[kind],
        );
    }
  });

  // String AI Strategy v3 criteria (PRO-182 acceptance). Their prose framing is
  // correct under v2, so v3 must classify every one of them identically.
  const stringAiCriteria = [
    {
      description:
        "Look for evidence of independently owning production software from problem investigation through implementation, release, operations, failure handling, and iteration based on customer usage.",
      evidenceKinds: ["prose"],
      label: "Production ownership and delivery",
    },
    {
      description:
        "Prioritize substantial backend engineering and infrastructure depth, including building software and reliable systems rather than narrow component-only work.",
      evidenceKinds: ["prose"],
      label: "Backend and infrastructure engineering depth",
    },
    {
      description:
        "Assess whether the person remains a hands-on individual contributor who makes sound technical decisions, works independently, and can contribute beyond a narrowly defined area.",
      evidenceKinds: ["prose", "title"],
      label: "Hands-on IC judgment and breadth",
    },
    {
      description:
        "Reward senior-level scope: effective problem solving, accountability, technical judgment, and support for surrounding engineers. Evaluate demonstrated scope rather than applying an arbitrary years-of-experience cutoff or requiring a Senior title.",
      evidenceKinds: ["prose", "seniority", "title"],
      label: "Senior engineering scope",
    },
    {
      description:
        "Favor experience building resilient distributed or asynchronous systems, such as queues, concurrency controls, observability, retries, duplicate-work handling, partial-failure recovery, and unreliable-dependency handling.",
      evidenceKinds: ["prose"],
      label: "Reliable systems and operational resilience",
    },
    {
      description:
        "Reward relevant web-data experience, including web crawling, browser automation, parsing, or data extraction.",
      evidenceKinds: ["prose"],
      label: "Web data collection experience",
    },
    {
      description:
        "Favor transferable experience in developer tools, data infrastructure, search, integrations, workflow automation, or API products; direct scraping-company experience is not required.",
      evidenceKinds: ["prose", "title"],
      label: "Adjacent developer and data-platform background",
    },
    {
      description:
        "Reward applied AI work where the candidate built systems, measured quality, and handled model errors.",
      evidenceKinds: ["prose"],
      label: "Applied AI systems experience",
    },
    {
      description:
        "Favor startup or small-team work demonstrating broad responsibility and progress despite limited specifications, while crediting large-company candidates who owned a new product or similarly broad small-team scope.",
      evidenceKinds: ["company_size", "prose"],
      label: "Broad ownership in small-team settings",
    },
    {
      description:
        "Penalize frontend-focused backgrounds that do not show meaningful backend engineering experience.",
      evidenceKinds: ["prose"],
      label: "Frontend-only background",
    },
    {
      description:
        "Penalize research-only backgrounds lacking evidence that the candidate has shipped and maintained production systems.",
      evidenceKinds: ["prose"],
      label: "Research-only without production delivery",
    },
    {
      description:
        "Penalize infrastructure backgrounds limited to system administration rather than building software.",
      evidenceKinds: ["prose"],
      label: "System administration without software building",
    },
    {
      description:
        "Confirm ability to participate in the New York City office schedule and discuss the exact weekly cadence before advancing.",
      evidenceKinds: ["location"],
      label: "New York City office participation",
    },
  ] as const;

  it.each(stringAiCriteria)(
    "keeps String AI criterion $label identical under v2 and v3",
    ({ evidenceKinds, ...criterion }) => {
      const expected = {
        evidenceKinds: [...evidenceKinds],
        resolvableOnSearch: !evidenceKinds.includes("prose" as never),
      };
      expect(
        classifyStrategyCriterionEvidence(
          criterion,
          strategyCriterionEvidenceClassifierVersionV2,
        ),
      ).toEqual(expected);
      expect(classifyStrategyCriterionEvidence(criterion)).toEqual(expected);
    },
  );

  // The phrasings the Strategy prompt must produce for Search-resolvable
  // criteria. `v2` records the gaps v3 closes.
  it.each([
    {
      description:
        "Currently located in the New York City metro area: New York, New Jersey or Connecticut.",
      label: "New York City metro location",
      v2: ["location"],
      v3: ["location"],
    },
    {
      description:
        "Currently located in the New York City metro area, or willing to relocate to New York City.",
      label: "New York City location or relocation",
      v2: ["location", "relocation"],
      v3: ["location", "relocation"],
    },
    {
      description:
        "Current seniority level is Senior, Staff or Principal individual contributor.",
      label: "Senior individual contributor level",
      v2: ["seniority", "title"],
      v3: ["seniority", "title"],
    },
    {
      description:
        "Current job title is a software, backend, platform or data engineer title.",
      label: "Software engineer title",
      v2: ["title"],
      v3: ["title"],
    },
    {
      description: "Current job function is Engineering.",
      label: "Engineering job function",
      v2: ["prose"],
      v3: ["title"],
    },
    {
      description: "Works in an engineering function.",
      label: "Engineering function",
      v2: ["prose"],
      v3: ["title"],
    },
    {
      description:
        "Current employer headcount is between 11 and 500 employees.",
      label: "Company headcount 11 to 500",
      v2: ["company_size"],
      v3: ["company_size"],
    },
    {
      description: "Current employer company status is active.",
      label: "Company status",
      v2: ["prose"],
      v3: ["company_status"],
    },
    {
      description:
        "Current employer company status is operating, not acquired or shut down.",
      label: "Operating employer",
      v2: ["company_status"],
      v3: ["company_status"],
    },
    {
      description: "At least 12 months in the current role.",
      label: "Time in current role",
      v2: ["prose"],
      v3: ["tenure"],
    },
    {
      description: "Current-role tenure is at least 12 months.",
      label: "Current role tenure",
      v2: ["tenure"],
      v3: ["tenure"],
    },
    {
      description:
        "Company tenure at the current employer is at least 24 months.",
      label: "Company tenure",
      v2: ["tenure"],
      v3: ["tenure"],
    },
    {
      description: "At least 5 years of professional experience.",
      label: "Professional experience",
      v2: ["prose"],
      v3: ["tenure"],
    },
    {
      description: "Current employer industry is Software Development.",
      label: "Software industry",
      v2: ["industry"],
      v3: ["industry"],
    },
    {
      description:
        "Every job title is a frontend or UI engineer title with no backend engineer title.",
      label: "Frontend-only titles",
      v2: ["title"],
      v3: ["title"],
    },
    {
      description:
        "Current title is Engineering Manager, Director, VP or Head of Engineering.",
      label: "People management title",
      v2: ["title"],
      v3: ["title"],
    },
  ])(
    "resolves the recommended phrasing $label on Search under v3",
    ({ v2, v3, ...criterion }) => {
      expect(
        classifyStrategyCriterionEvidence(
          criterion,
          strategyCriterionEvidenceClassifierVersionV2,
        ).evidenceKinds,
      ).toEqual(v2);
      expect(classifyStrategyCriterionEvidence(criterion)).toEqual({
        evidenceKinds: v3,
        resolvableOnSearch: true,
      });
    },
  );

  it.each(classifierV4Vectors)(
    "masks structured phrases before prose matching under v4: $label",
    ({ description, label, v3, v4 }) => {
      expect(
        classifyStrategyCriterionEvidence(
          { description, label },
          strategyCriterionEvidenceClassifierVersionV3,
        ).evidenceKinds,
      ).toEqual(v3);
      expect(
        classifyStrategyCriterionEvidence(
          { description, label },
          strategyCriterionEvidenceClassifierVersionV4,
        ),
      ).toEqual({
        evidenceKinds: v4,
        resolvableOnSearch: !(v4 as readonly string[]).includes("prose"),
      });
    },
  );

  it("still files a structured phrasing with a prose keyword as prose under v3", () => {
    // Industry and seniority labels that contain a prose keyword stay
    // unresolvable: v3 only adds keywords and never removes prose triggers.
    expect(
      classifyStrategyCriterionEvidence(
        {
          label: "Internet industry",
          description:
            "Current employer industry is Technology, Information and Internet.",
        },
        strategyCriterionEvidenceClassifierVersionV3,
      ),
    ).toEqual({
      evidenceKinds: ["industry", "prose"],
      resolvableOnSearch: false,
    });
    // A negated years-of-experience clause adds no tenure kind.
    expect(
      classifyStrategyCriterionEvidence({
        label: "Scope",
        description: "Avoid an arbitrary years-of-experience cutoff.",
      }).evidenceKinds,
    ).toEqual(["prose"]);
  });

  it("files a relocation or remote clause as a relocation kind under v2 only", () => {
    const nyc = {
      label: "NYC area or relocation fit",
      description:
        "Lives in the New York City metro area or states willingness to relocate there.",
    };
    expect(
      classifyStrategyCriterionEvidence(
        nyc,
        strategyCriterionEvidenceClassifierVersionV1,
      ),
    ).toEqual({ evidenceKinds: ["location"], resolvableOnSearch: true });
    expect(classifyStrategyCriterionEvidence(nyc)).toEqual({
      evidenceKinds: ["location", "relocation"],
      resolvableOnSearch: true,
    });
    expect(
      classifyStrategyCriterionEvidence({
        label: "Remote friendly",
        description: "Has worked remotely before.",
      }),
    ).toEqual({
      evidenceKinds: ["location", "relocation"],
      resolvableOnSearch: true,
    });
    expect(
      classifyStrategyCriterionEvidence({
        label: "Metro location fit",
        description: "Lives in the New York City metro area.",
      }),
    ).toEqual({ evidenceKinds: ["location"], resolvableOnSearch: true });
  });

  it("accepts only a sorted, unique, non-empty set of known kinds", () => {
    expect(isStrategyCriterionEvidenceKinds(["location", "title"])).toBe(true);
    expect(isStrategyCriterionEvidenceKinds(["title", "location"])).toBe(false);
    expect(isStrategyCriterionEvidenceKinds(["title", "title"])).toBe(false);
    expect(isStrategyCriterionEvidenceKinds([])).toBe(false);
    expect(isStrategyCriterionEvidenceKinds(["skills"])).toBe(false);
    expect(isStrategyCriterionEvidenceKinds(["location", "relocation"])).toBe(
      true,
    );
    expect(isStrategyCriterionEvidenceKinds(["relocation", "title"])).toBe(
      false,
    );
  });
});
