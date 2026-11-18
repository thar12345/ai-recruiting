import { describe, expect, it } from "vitest";

import {
  coarsenInstantToDay,
  coarsenInstantToMonth,
  coarsenPartialDateToMonth,
  createTrainingDatasetPseudonymizer,
  filterTrainingDatasetDecisionContext,
  filterTrainingDatasetStructuredFeedback,
  findTrainingDatasetPersonalData,
  generalizeRareTrainingDatasetTitles,
  normalizeTrainingDatasetTitle,
  overlayTrainingDatasetProfile,
  pseudonymizeTrainingDatasetEmployerKeys,
  partitionTrainingDatasetEvidence,
  partitionTrainingDatasetStrategyFilters,
  projectTrainingDatasetJudgeOutput,
  scrubTrainingDatasetFreeText,
  trainingDatasetProtectedEvidenceKeys,
  trainingDatasetPseudonymKeyId,
  trainingDatasetRedactionVersion,
  trainingDatasetScrubTerms,
  trainingDatasetSeniorityClass,
  trainingDatasetSplitForRole,
  type PartialCalendarDate,
  type TrainingDatasetProfile,
} from "../src/index.ts";
import expectedV2 from "./fixtures/training-dataset-redaction/v2.expected.json" with { type: "json" };
import fixtureInput from "./fixtures/training-dataset-redaction/v2.input.json" with { type: "json" };
import {
  runRedactionFixture,
  syntheticHmac,
} from "./training-dataset-redaction-fixture.ts";

const hmac = syntheticHmac("unit-test-key");

/** Mulberry32: a seeded generator, so every property run is reproducible. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<Value>(random: () => number, values: readonly Value[]): Value {
  const value = values[Math.floor(random() * values.length)];
  if (value === undefined) throw new Error("empty choice");
  return value;
}

function randomUuid(random: () => number): string {
  const hex = Array.from({ length: 32 }, () =>
    Math.floor(random() * 16).toString(16),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function protectedEvidenceCases() {
  const output = runRedactionFixture(fixtureInput) as {
    evidence: readonly {
      label: string;
      partition: ReturnType<typeof partitionTrainingDatasetEvidence>;
    }[];
  };
  return output.evidence;
}

// The pinned output belongs to one redaction version. If it fails, the
// redaction rules changed: bump `trainingDatasetRedactionVersion`, add
// `v<version>.expected.json` beside the old file, and point both tests below at
// the new version in the same change. Do not edit the expected file alone.
describe("pinned redaction fixture", () => {
  it("matches the expected output for redaction version 2", () => {
    expect(JSON.stringify(runRedactionFixture(fixtureInput))).toBe(
      JSON.stringify(expectedV2),
    );
  });

  // Changes together with the expected file above; see the comment there.
  it("names the redaction version the expected output belongs to", () => {
    expect(trainingDatasetRedactionVersion).toBe(2);
  });

  it("is byte-stable across runs", () => {
    expect(JSON.stringify(runRedactionFixture(fixtureInput))).toBe(
      JSON.stringify(runRedactionFixture(fixtureInput)),
    );
  });
});

describe("output canary", () => {
  it("finds no email, URL, phone or credential in the fixture output", () => {
    expect(
      findTrainingDatasetPersonalData(runRedactionFixture(fixtureInput)),
    ).toEqual([]);
  });

  it("fires on every seeded personal-data kind in the fixture input", () => {
    const kinds = new Set(
      findTrainingDatasetPersonalData(fixtureInput).map(
        (finding) => finding.kind,
      ),
    );
    expect([...kinds].sort()).toEqual([
      "credential",
      "email_address",
      "phone_number",
      "url",
    ]);
  });

  it("reports a path, never the value, and checks keys too", () => {
    const findings = findTrainingDatasetPersonalData({
      rows: [{ note: "write to synthetic.person@example.com" }],
      "synthetic.key@example.com": 1,
    });
    expect(findings).toEqual([
      { kind: "email_address", path: "rows.0.note" },
      { kind: "email_address", path: "synthetic.key@example.com" },
    ]);
    expect(JSON.stringify(findings[0])).not.toContain("synthetic.person");
  });

  it("exempts only the identifier shapes the export writes", () => {
    expect(
      findTrainingDatasetPersonalData({
        checksum: "1".repeat(64),
        day: "2026-10-12",
        month: "2026-10",
        pseudonym: "1234567890abcdef1234567890abcdef",
      }),
    ).toEqual([]);
    expect(
      findTrainingDatasetPersonalData({ text: "id 1234567890abcdef" }),
    ).toEqual([{ kind: "phone_number", path: "text" }]);
  });

  it("finds no scrub term of any fixture subject in the output", () => {
    const terms = [
      fixtureInput.freeText.subject,
      fixtureInput.evidence.subject,
      fixtureInput.strategyFilters.subject,
      fixtureInput.strategyFiltersV2.subject,
      ...fixtureInput.profiles.map((profile) => profile.scrubSubject),
    ].flatMap((subject) => trainingDatasetScrubTerms(subject));
    const leaves: string[] = [];
    const collect = (value: unknown) => {
      if (typeof value === "string") leaves.push(value);
      else if (Array.isArray(value)) value.forEach(collect);
      else if (typeof value === "object" && value !== null) {
        Object.entries(value).forEach(([key, member]) => {
          leaves.push(key);
          collect(member);
        });
      }
    };
    collect(runRedactionFixture(fixtureInput));
    for (const leaf of leaves) {
      expect(scrubTrainingDatasetFreeText(leaf, terms).reason).not.toBe(
        "name_token",
      );
    }
  });
});

describe("pseudonyms", () => {
  it("is deterministic, scope-separated and case-insensitive in the uuid", () => {
    const random = seededRandom(1);
    const first = createTrainingDatasetPseudonymizer(hmac);
    const second = createTrainingDatasetPseudonymizer(hmac);
    const seen = new Set<string>();
    for (let run = 0; run < 200; run += 1) {
      const id = randomUuid(random);
      const person = first("person", id);
      expect(person).toMatch(/^[0-9a-f]{32}$/u);
      expect(second("person", id)).toBe(person);
      expect(first("person", id.toUpperCase())).toBe(person);
      expect(first("snapshot", id)).not.toBe(person);
      expect(seen.has(person)).toBe(false);
      seen.add(person);
    }
  });

  it("differs under a different key", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(createTrainingDatasetPseudonymizer(hmac)("person", id)).not.toBe(
      createTrainingDatasetPseudonymizer(syntheticHmac("other-key"))(
        "person",
        id,
      ),
    );
  });

  it("calls the HMAC once per scope and id", () => {
    const messages: string[] = [];
    const pseudonymize = createTrainingDatasetPseudonymizer((message) => {
      messages.push(message);
      return hmac(message);
    });
    const id = "00000000-0000-4000-8000-000000000001";
    pseudonymize("role", id);
    pseudonymize("role", id.toUpperCase());
    expect(messages).toEqual([`role:${id}`]);
  });

  it("refuses a non-uuid, an unknown scope and a malformed digest", () => {
    const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
    expect(() => pseudonymize("person", "Priya Raman")).toThrow(
      "invalid_pseudonym_source",
    );
    expect(() =>
      // @ts-expect-error -- a scope outside the closed list is refused at runtime too.
      pseudonymize("split", "00000000-0000-4000-8000-000000000001"),
    ).toThrow("invalid_pseudonym_scope");
    expect(() =>
      createTrainingDatasetPseudonymizer(() => "ABC")(
        "person",
        "00000000-0000-4000-8000-000000000001",
      ),
    ).toThrow("invalid_hmac_digest");
  });

  it("names the key by the first sixteen hex characters of its digest", () => {
    expect(trainingDatasetPseudonymKeyId("ab".repeat(32))).toBe(
      "abababababababab",
    );
    expect(() => trainingDatasetPseudonymKeyId("not-a-digest")).toThrow(
      "invalid_key_digest",
    );
  });
});

describe("role splits", () => {
  it("assigns about the requested share to train, deterministically", () => {
    const random = seededRandom(2);
    const roleIds = Array.from({ length: 2000 }, () => randomUuid(random));
    const splits = roleIds.map((roleId) =>
      trainingDatasetSplitForRole(hmac, roleId),
    );
    const trainShare =
      splits.filter((split) => split === "train").length / splits.length;
    expect(trainShare).toBeGreaterThan(0.76);
    expect(trainShare).toBeLessThan(0.84);
    expect(
      roleIds.map((roleId) => trainingDatasetSplitForRole(hmac, roleId)),
    ).toEqual(splits);
  });

  it("honours the bounds and refuses an invalid share", () => {
    const roleId = "00000000-0000-4000-8000-000000000201";
    expect(trainingDatasetSplitForRole(hmac, roleId, 100)).toBe("train");
    expect(trainingDatasetSplitForRole(hmac, roleId, 0)).toBe("eval");
    expect(() => trainingDatasetSplitForRole(hmac, roleId, 80.5)).toThrow(
      "invalid_train_percent",
    );
  });
});

describe("date coarsening", () => {
  it("reduces instants to the UTC day and month", () => {
    expect(coarsenInstantToDay(new Date("2026-03-01T00:30:00+02:00"))).toBe(
      "2026-02-28",
    );
    expect(coarsenInstantToMonth("2026-03-01T00:30:00+02:00")).toBe("2026-02");
  });

  it("is idempotent", () => {
    const random = seededRandom(3);
    for (let run = 0; run < 200; run += 1) {
      const instant = new Date(
        Date.UTC(2000, 0, 1) + Math.floor(random() * 1e12),
      ).toISOString();
      const day = coarsenInstantToDay(instant);
      const month = coarsenInstantToMonth(instant);
      expect(coarsenInstantToDay(day)).toBe(day);
      expect(coarsenInstantToMonth(month)).toBe(month);
      expect(coarsenInstantToMonth(day)).toBe(month);
    }
  });

  it("refuses a value that is not an instant", () => {
    expect(() => coarsenInstantToDay("yesterday")).toThrow("invalid_instant");
    expect(() => coarsenInstantToDay("2026-02-30")).toThrow("invalid_instant");
    expect(() => coarsenInstantToMonth(new Date(Number.NaN))).toThrow(
      "invalid_instant",
    );
  });

  it("coarsens partial dates to month without inventing precision", () => {
    const dates: PartialCalendarDate[] = [
      { precision: "day", value: "2024-02-29" },
      { precision: "month", value: "2024-02" },
      { precision: "year", value: "2024" },
    ];
    for (const date of dates) {
      const once = coarsenPartialDateToMonth(date);
      expect(once?.precision).not.toBe("day");
      expect(coarsenPartialDateToMonth(once)).toEqual(once);
    }
    expect(coarsenPartialDateToMonth(dates[2] ?? null)).toEqual(dates[2]);
    expect(
      coarsenPartialDateToMonth({ precision: "day", value: "2023-02-29" }),
    ).toBeNull();
  });
});

describe("titles", () => {
  it("normalises idempotently", () => {
    const random = seededRandom(4);
    const parts = [
      "Senior",
      "STAFF",
      "Engineer",
      "(Contract)",
      "[Remote]",
      "|",
      "  ",
      "Head of",
      "Payments",
      "\t",
      "Ångström",
      "((nested) aside)",
    ];
    for (let run = 0; run < 300; run += 1) {
      const title = Array.from({ length: 1 + Math.floor(random() * 6) }, () =>
        pick(random, parts),
      ).join(" ");
      const once = normalizeTrainingDatasetTitle(title);
      expect(normalizeTrainingDatasetTitle(once)).toBe(once);
      expect(once ?? "").not.toMatch(/[|()[\]]|\s{2}|^\s|\s$/u);
    }
  });

  it("classifies seniority by the first matching rule", () => {
    expect(trainingDatasetSeniorityClass("associate director")).toBe(
      "director",
    );
    expect(trainingDatasetSeniorityClass("vice president, sales")).toBe(
      "executive",
    );
    expect(trainingDatasetSeniorityClass("seniority:lead")).toBe("lead");
    expect(trainingDatasetSeniorityClass("accountant")).toBe("other");
  });
});

function profile(
  employer: string,
  title: string,
  pastTitle: string | null = null,
): TrainingDatasetProfile {
  return {
    countryCode: null,
    currentCompanyName: employer,
    currentEmployment: [],
    currentTitle: title,
    pastEmployment:
      pastTitle === null
        ? []
        : [
            {
              employerKey: null,
              employerName: employer,
              endDate: null,
              startDate: null,
              title: pastTitle,
            },
          ],
    schools: [],
  };
}

describe("k-anonymity", () => {
  it("keeps a tuple held by k distinct people and generalises one held by fewer", () => {
    const common = ["a", "b", "c", "d", "e"].map((subject) => ({
      profile: profile("Northwind", "senior engineer"),
      subject,
    }));
    const result = generalizeRareTrainingDatasetTitles([
      ...common,
      { profile: profile("Northwind", "head of payments"), subject: "f" },
    ]);
    expect(result.profiles.slice(0, 5).map((p) => p.currentTitle)).toEqual(
      Array(5).fill("senior engineer"),
    );
    expect(result.profiles[5]?.currentTitle).toBe("seniority:head");
    expect(result.titlesGeneralized).toBe(1);
  });

  it("counts several snapshots of one person once", () => {
    const result = generalizeRareTrainingDatasetTitles(
      Array.from({ length: 6 }, () => ({
        profile: profile("Northwind", "senior engineer"),
        subject: "same-person",
      })),
    );
    expect(
      result.profiles.every((p) => p.currentTitle === "seniority:senior"),
    ).toBe(true);
  });

  it("drops rare past titles and is idempotent", () => {
    const random = seededRandom(5);
    const titles = ["senior engineer", "staff engineer", "cto", "analyst"];
    const employers = ["Northwind", "Contoso", "Fabrikam"];
    const subjects = Array.from({ length: 40 }, (_, index) => ({
      profile: profile(
        pick(random, employers),
        pick(random, titles),
        pick(random, [null, ...titles]),
      ),
      subject: `person-${String(index % 30)}`,
    }));
    const once = generalizeRareTrainingDatasetTitles(subjects);
    const twice = generalizeRareTrainingDatasetTitles(
      once.profiles.map((generalized, index) => ({
        profile: generalized,
        subject: subjects[index]?.subject ?? "",
      })),
    );
    expect(twice.profiles).toEqual(once.profiles);
    expect(twice.titlesGeneralized).toBe(0);
    expect(twice.pastTitlesSuppressed).toBe(0);
  });

  it("refuses an invalid k", () => {
    expect(() => generalizeRareTrainingDatasetTitles([], 0)).toThrow(
      "invalid_k",
    );
  });
});

describe("free-text scrub", () => {
  const firstNames = ["Priya", "José", "Mei", "Oluwaseun", "Zoë", "Liam"];
  const lastNames = ["Raman", "Álvarez", "Okafor", "Nguyen", "Brennan"];
  const companies = ["Acme Payments Ltd", "Northwind Inc", "Contoso"];
  const fillers = [
    "strong",
    "background",
    "would",
    "interview",
    "payments",
    "platform",
    "lead",
    "great",
    "fit",
  ];

  it("leaves no name token in any surviving text", () => {
    const random = seededRandom(6);
    for (let run = 0; run < 500; run += 1) {
      const firstName = pick(random, firstNames);
      const lastName = pick(random, lastNames);
      const companyName = pick(random, companies);
      const terms = trainingDatasetScrubTerms({
        companyName,
        firstName,
        fullName: `${firstName} ${lastName}`,
        lastName,
      });
      const words = Array.from({ length: 3 + Math.floor(random() * 6) }, () =>
        pick(random, fillers),
      );
      const leaked = pick(random, [
        firstName,
        lastName.toUpperCase(),
        `${lastName.normalize("NFD")}'s`,
        companyName.replace(/ (?:Ltd|Inc)$/u, ""),
      ]);
      const withName = [...words];
      withName.splice(Math.floor(random() * (words.length + 1)), 0, leaked);
      expect(scrubTrainingDatasetFreeText(withName.join(" "), terms)).toEqual({
        reason: "name_token",
        value: null,
      });
      const clean = words.join(", ");
      expect(scrubTrainingDatasetFreeText(clean, terms)).toEqual({
        reason: null,
        value: clean,
      });
    }
  });

  it("is idempotent", () => {
    const terms = trainingDatasetScrubTerms(fixtureInput.freeText.subject);
    for (const text of fixtureInput.freeText.texts) {
      const once = scrubTrainingDatasetFreeText(text, terms);
      expect(scrubTrainingDatasetFreeText(once.value, terms).value).toBe(
        once.value,
      );
    }
  });

  it("matches whole words, not substrings", () => {
    const terms = trainingDatasetScrubTerms({ firstName: "Ann" });
    expect(scrubTrainingDatasetFreeText("Annual planning", terms).value).toBe(
      "Annual planning",
    );
  });

  it("builds terms from names, the company phrase and the domain label only", () => {
    expect(
      trainingDatasetScrubTerms({
        companyDomain: "www.acme-pay.co.uk",
        companyName: "Acme Payments Ltd",
        firstName: "Li",
        fullName: "Li Wei Raman",
        lastName: "Raman",
      }),
    ).toEqual([
      "acme pay",
      "acme payments",
      "acmepay",
      "acmepayments",
      "raman",
      "wei",
    ]);
  });
});

describe("profile overlay", () => {
  const stored = fixtureInput.profiles[0]?.stored;
  const terms = trainingDatasetScrubTerms(
    fixtureInput.profiles[0]?.scrubSubject ?? {},
  );
  const exaProfile = fixtureInput.profiles.find(
    (entry) => (entry.stored as { schemaVersion?: number }).schemaVersion === 5,
  );
  const exaTerms = trainingDatasetScrubTerms(exaProfile?.scrubSubject ?? {});

  it("drops headline and location and adds a valid country code", () => {
    const { profile: overlaid } = overlayTrainingDatasetProfile(
      stored,
      "GB",
      terms,
    );
    expect(Object.keys(overlaid)).toEqual([
      "countryCode",
      "currentCompanyName",
      "currentEmployment",
      "currentTitle",
      "pastEmployment",
      "schools",
    ]);
    expect(overlaid.countryCode).toBe("GB");
    expect(
      overlayTrainingDatasetProfile(stored, "gb", terms).profile.countryCode,
    ).toBeNull();
  });

  it("never carries a v5 profile's judge-only text, whatever it holds", () => {
    const withText = {
      ...(exaProfile?.stored as Record<string, unknown>),
      profileText: "## About\nSynthetic narrative that must not be exported.",
    };
    const plain = overlayTrainingDatasetProfile(
      exaProfile?.stored,
      "GB",
      exaTerms,
    );
    const overlaid = overlayTrainingDatasetProfile(withText, "GB", exaTerms);
    expect(overlaid).toEqual(plain);
    expect(JSON.stringify(overlaid)).not.toContain("profileText");
    expect(JSON.stringify(overlaid)).not.toContain("narrative");
  });

  it("is idempotent", () => {
    const once = overlayTrainingDatasetProfile(stored, "GB", terms);
    const twice = overlayTrainingDatasetProfile(once.profile, "GB", terms);
    expect(twice.profile).toEqual(once.profile);
    expect(twice.scrubbedFieldCount).toBe(0);
    const exaOnce = overlayTrainingDatasetProfile(
      exaProfile?.stored,
      "US",
      exaTerms,
    );
    expect(
      overlayTrainingDatasetProfile(exaOnce.profile, "US", exaTerms).profile,
    ).toEqual(exaOnce.profile);
  });

  it("reads a non-object profile as empty", () => {
    expect(overlayTrainingDatasetProfile(null, null, terms).profile).toEqual({
      countryCode: null,
      currentCompanyName: null,
      currentEmployment: [],
      currentTitle: null,
      pastEmployment: [],
      schools: [],
    });
  });

  it("reads a v4 company id as a namespaced employer key", () => {
    const { profile } = overlayTrainingDatasetProfile(
      {
        schemaVersion: 4,
        currentCompanyName: "Northwind Analytics",
        currentEmployment: [
          {
            companyId: 42,
            employerName: "Northwind Analytics",
            endDate: null,
            startDate: null,
            title: "Engineer",
          },
        ],
        schools: [],
      },
      null,
      [],
    );
    expect(profile.currentEmployment[0]?.employerKey).toBe("crust:42");
  });

  it("reads a v5 profile: provider employer key, scrubbed degree, year dates", () => {
    const { profile, scrubbedFieldCount } = overlayTrainingDatasetProfile(
      exaProfile?.stored,
      "US",
      exaTerms,
    );
    expect(profile.currentEmployment).toEqual([
      {
        employerKey: "exa:exa-company-5001",
        employerName: "Northwind Analytics",
        endDate: null,
        startDate: { precision: "month", value: "2022-05" },
        title: "senior software engineer",
      },
    ]);
    expect(profile.pastEmployment[0]?.employerKey).toBeNull();
    expect(profile.schools).toEqual([
      {
        degree: "BSc Computer Science",
        endDate: { precision: "year", value: "2014" },
        name: "University of Texas",
        startDate: { precision: "year", value: "2010" },
      },
      {
        degree: null,
        endDate: { precision: "year", value: "2016" },
        name: null,
        startDate: { precision: "year", value: "2014" },
      },
    ]);
    expect(scrubbedFieldCount).toBeGreaterThanOrEqual(2);
    const serialized = JSON.stringify(profile);
    for (const dropped of ["exa-person-0007", "linkedin", "Austin", "Mina"]) {
      expect(serialized).not.toContain(dropped);
    }
  });

  it("drops the employer key together with a scrubbed employer name", () => {
    const entry = (employerName: string) => ({
      employerName,
      endDate: null,
      providerCompanyId: "company-of-one",
      startDate: null,
      title: "Founder",
    });
    const { profile } = overlayTrainingDatasetProfile(
      {
        pastEmployment: [entry("Mina Okoro Consulting"), entry("Contoso Labs")],
        schemaVersion: 5,
      },
      null,
      exaTerms,
    );
    expect(profile.pastEmployment.map((stint) => stint.employerName)).toEqual([
      null,
      "Contoso Labs",
    ]);
    expect(profile.pastEmployment.map((stint) => stint.employerKey)).toEqual([
      null,
      "exa:company-of-one",
    ]);
  });

  it("pseudonymises employer keys so no provider id, whatever its shape, is exported", () => {
    const stint = (employerKey: string | null) => ({
      employerKey,
      employerName: "Contoso Labs",
      endDate: null,
      startDate: null,
      title: null,
    });
    const profile: TrainingDatasetProfile = {
      countryCode: null,
      currentCompanyName: null,
      currentEmployment: [
        stint("crust:123456789"),
        stint("exa:3f2504e0-4f89-41d3-9a0c-0305e82c3301"),
        stint("exa:3f2504e0-4f89-41d3-9a0c-0305e82c3301"),
        stint(null),
      ],
      currentTitle: null,
      pastEmployment: [stint("exa:123456789")],
      schools: [],
    };
    const output = pseudonymizeTrainingDatasetEmployerKeys(profile, hmac);
    const keys = [...output.currentEmployment, ...output.pastEmployment].map(
      (entry) => entry.employerKey,
    );
    expect(keys[3]).toBeNull();
    expect(keys[1]).toBe(keys[2]);
    expect(new Set(keys.filter((key) => key !== null)).size).toBe(3);
    for (const key of keys.filter((key) => key !== null)) {
      expect(key).toMatch(/^[0-9a-f]{32}$/u);
    }
    expect(JSON.stringify(output)).not.toMatch(/123456789|3f2504e0/u);
    expect(findTrainingDatasetPersonalData(output)).toEqual([]);
    expect(pseudonymizeTrainingDatasetEmployerKeys(profile, hmac)).toEqual(
      output,
    );
    expect(
      pseudonymizeTrainingDatasetEmployerKeys(
        profile,
        syntheticHmac("another-key"),
      ).currentEmployment[0]?.employerKey,
    ).not.toBe(keys[0]);
  });

  it("bounds entries and text like the judge projection", () => {
    const entry = {
      companyId: 1,
      employerName: "x".repeat(301),
      endDate: null,
      startDate: null,
      title: "Engineer",
    };
    const { profile } = overlayTrainingDatasetProfile(
      { currentEmployment: Array.from({ length: 12 }, () => entry) },
      null,
      [],
    );
    expect(profile.currentEmployment).toHaveLength(10);
    expect(profile.currentEmployment[0]?.employerName).toBeNull();
  });

  it("refuses a profile schema version it does not know", () => {
    for (const schemaVersion of [0, 6, 2.5, "5", null]) {
      expect(() =>
        overlayTrainingDatasetProfile({ schemaVersion }, null, terms),
      ).toThrow("unrecognized_profile_schema");
    }
    for (const schemaVersion of [1, 2, 3, 4, 5]) {
      expect(() =>
        overlayTrainingDatasetProfile({ schemaVersion }, null, terms),
      ).not.toThrow();
    }
  });
});

describe("protected-attribute partition", () => {
  it("nulls protected paths in features and keeps them in audit for v4 to v6", () => {
    const evidence = protectedEvidenceCases();
    const input = fixtureInput.evidence.cases;
    for (const label of ["v4", "v5", "v6"]) {
      const partition = evidence.find(
        (entry) => entry.label === label,
      )?.partition;
      const source = input.find((entry) => entry.label === label)?.json;
      expect(partition).toBeDefined();
      const features = partition?.features as {
        requirements: { evidence: Record<string, unknown> }[];
      };
      for (const requirement of features.requirements) {
        for (const key of trainingDatasetProtectedEvidenceKeys) {
          expect(requirement.evidence[key]).toBeNull();
        }
      }
      const sourceRequirements = (
        source as {
          requirements: {
            evidence: Record<string, unknown>;
            id: string;
          }[];
        }
      ).requirements;
      for (const requirement of sourceRequirements) {
        for (const key of trainingDatasetProtectedEvidenceKeys) {
          const value = requirement.evidence[key];
          if (value === null || value === undefined) continue;
          expect(
            partition?.audit.find(
              (row) => row.requirementId === requirement.id,
            )?.[key],
          ).toBe(value);
        }
      }
    }
  });

  it("nulls status and closeness of a protected requirement only", () => {
    const v4 = protectedEvidenceCases().find((entry) => entry.label === "v4");
    const requirements = (
      v4?.partition.features as {
        requirements: { closeness: unknown; id: string; status: unknown }[];
      }
    ).requirements;
    expect(
      requirements.map(({ id, status, closeness }) => ({
        closeness,
        id,
        status,
      })),
    ).toEqual([
      { closeness: null, id: "protected-1", status: null },
      { closeness: 0.2, id: "tenure-two-years", status: "fail" },
    ]);
    expect(v4?.partition.audit[0]).toMatchObject({
      closeness: 1,
      requirementId: "under-40",
      status: "pass",
    });
  });

  it("passes v1 to v3 evidence through unchanged when nothing is protected", () => {
    const evidence = protectedEvidenceCases();
    for (const label of ["v1", "v2", "v3"]) {
      const source = fixtureInput.evidence.cases.find(
        (entry) => entry.label === label,
      )?.json;
      const partition = evidence.find(
        (entry) => entry.label === label,
      )?.partition;
      expect(partition?.features).toEqual(source);
      expect(partition?.audit).toEqual([]);
      expect(source).not.toHaveProperty("evaluatorVersion");
    }
  });

  it("moves every protected rule kind, including nested ones, out of features", () => {
    const partition = partitionTrainingDatasetStrategyFilters(
      fixtureInput.strategyFilters.filtersJson,
      [],
    );
    const serialized = JSON.stringify(partition.features);
    for (const kind of [
      "inferred_gender",
      "estimated_age",
      "years_since_graduation",
    ]) {
      expect(serialized).not.toContain(kind);
      expect(JSON.stringify(partition.audit)).toContain(kind);
    }
    for (const id of partition.audit.requirementIds) {
      expect(serialized).not.toContain(id);
    }
    expect(serialized).not.toContain("years_of_experience");
    expect(partition.audit.derivedFilters).toHaveLength(1);
  });

  it("is idempotent on its own features", () => {
    const terms = trainingDatasetScrubTerms(
      fixtureInput.strategyFilters.subject,
    );
    const once = partitionTrainingDatasetStrategyFilters(
      fixtureInput.strategyFilters.filtersJson,
      terms,
    );
    const twice = partitionTrainingDatasetStrategyFilters(once.features, terms);
    expect(twice.features).toEqual(once.features);
    expect(twice.freeTextDropped).toBe(0);
  });

  it("refuses evidence and filters it does not recognise", () => {
    expect(() =>
      partitionTrainingDatasetEvidence(
        { schemaVersion: 8, requirements: [] },
        [],
        [],
      ),
    ).toThrow("unrecognized_checklist_evidence");
    expect(() =>
      partitionTrainingDatasetEvidence({ schemaVersion: 6 }, [], []),
    ).toThrow("unrecognized_checklist_evidence");
    expect(() => partitionTrainingDatasetStrategyFilters([], [])).toThrow(
      "unrecognized_strategy_filters",
    );
  });

  it("exports a v6 and a v7 evidence row side by side", () => {
    const evidence = fixtureInput.evidence.cases;
    const v6 = evidence.find((entry) => entry.label === "v6")?.json;
    const v7 = evidence.find((entry) => entry.label === "v7")?.json;
    const protectedIds = ["under-40", "recent-graduate"];
    const crust = partitionTrainingDatasetEvidence(v6, protectedIds, []);
    const exa = partitionTrainingDatasetEvidence(v7, protectedIds, []);
    expect(crust.features).toMatchObject({ schemaVersion: 6 });
    expect(exa.features).toMatchObject({
      profileSchemaVersion: 5,
      provider: "exa",
      schemaVersion: 7,
    });
    expect(crust.audit.map((row) => row.provider)).toEqual([null]);
    expect(exa.audit.map((row) => row.provider)).toEqual(["exa"]);
    const estimatedAge = (
      partition: ReturnType<typeof partitionTrainingDatasetEvidence>,
    ) => partition.audit.map((row) => row.estimatedAge);
    expect(estimatedAge(exa)).toEqual([33]);
    expect(JSON.stringify(exa.features)).not.toContain("33");
  });

  it("checks the provider and profile schema of v7 evidence", () => {
    const v7 = fixtureInput.evidence.cases.find((entry) => entry.label === "v7")
      ?.json as Record<string, unknown>;
    const partition = (overrides: Record<string, unknown>) =>
      partitionTrainingDatasetEvidence({ ...v7, ...overrides }, [], []);
    for (const provider of ["crust", "exa", "import"]) {
      expect(() => partition({ provider })).not.toThrow();
    }
    for (const overrides of [
      { provider: "other" },
      { provider: null },
      { provider: undefined },
      { profileSchemaVersion: 6 },
      { profileSchemaVersion: 0 },
      { profileSchemaVersion: "5" },
      { profileSchemaVersion: undefined },
    ]) {
      expect(() => partition(overrides)).toThrow(
        "unrecognized_checklist_evidence",
      );
    }
    expect(() => partition({ schemaVersion: 8 })).toThrow(
      "unrecognized_checklist_evidence",
    );
  });

  it("accepts the three known strategy filter shapes and no other keys", () => {
    const v2 = fixtureInput.strategyFiltersV2.filtersJson;
    expect(() =>
      partitionTrainingDatasetStrategyFilters(
        { filters: [], ranking: [], sort: "stable" },
        [],
      ),
    ).not.toThrow();
    expect(() =>
      partitionTrainingDatasetStrategyFilters(
        fixtureInput.strategyFilters.filtersJson,
        [],
      ),
    ).not.toThrow();
    expect(() => partitionTrainingDatasetStrategyFilters(v2, [])).not.toThrow();
    for (const filtersJson of [
      { ...v2, surprise: { text: "kept verbatim" } },
      { ...(v2 as object), filters: [] },
      { ...(v2 as object), schemaVersion: 3 },
      { ...fixtureInput.strategyFilters.filtersJson, queryPlan: null },
      { filters: [], ranking: [], sort: "stable", requirements: [] },
      { kind: "checklist", schemaVersion: 9 },
      { surprise: true },
    ]) {
      expect(() =>
        partitionTrainingDatasetStrategyFilters(filtersJson, []),
      ).toThrow("unrecognized_strategy_filters");
    }
  });

  it("keeps a spec v2 query plan out of features and audits its shape only", () => {
    const partition = partitionTrainingDatasetStrategyFilters(
      fixtureInput.strategyFiltersV2.filtersJson,
      [],
    );
    expect(partition.audit.queryPlan).toEqual({
      numResults: [25, 10],
      variantCount: 2,
    });
    expect(partition.features).toMatchObject({ queryPlan: null });
    expect(JSON.stringify(partition)).not.toContain("payments engineers");
    expect(
      partitionTrainingDatasetStrategyFilters(
        fixtureInput.strategyFilters.filtersJson,
        [],
      ).audit.queryPlan,
    ).toBeNull();
    expect(() =>
      partitionTrainingDatasetStrategyFilters(
        {
          kind: "checklist",
          schemaVersion: 2,
          queryPlan: { schemaVersion: 1, variants: [{ query: "x" }] },
        },
        [],
      ),
    ).toThrow("unrecognized_strategy_filters");
  });
});

describe("closed-key projections", () => {
  it("keeps decision context keys in their closed order", () => {
    const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
    const [v1, v2, v3] = fixtureInput.decisionContexts;
    expect(
      Object.keys(filterTrainingDatasetDecisionContext(v1, pseudonymize) ?? {}),
    ).toHaveLength(11);
    expect(
      Object.keys(filterTrainingDatasetDecisionContext(v2, pseudonymize) ?? {}),
    ).toEqual([
      "schemaVersion",
      "band",
      "review",
      "tier",
      "score",
      "company",
      "view",
      "page",
      "pageSize",
      "ordinalOnPage",
      "dwellMs",
      "firstReasonCode",
      "dialogOpenMs",
    ]);
    expect(
      Object.keys(filterTrainingDatasetDecisionContext(v3, pseudonymize) ?? {}),
    ).toEqual([
      "schemaVersion",
      "view",
      "turnId",
      "cardOrdinal",
      "cardsShown",
      "band",
      "promptVersionId",
      "dwellMs",
      "dialogOpenMs",
      "firstReasonCode",
    ]);
  });

  it("pseudonymises the turn and prompt version of a v3 decision context", () => {
    const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
    const v3 = fixtureInput.decisionContexts[2];
    const filtered = filterTrainingDatasetDecisionContext(v3, pseudonymize);
    expect(filtered).toMatchObject({
      band: "near_miss",
      cardOrdinal: 2,
      cardsShown: 5,
      dialogOpenMs: null,
      dwellMs: 9100,
      firstReasonCode: "weak_domain",
      promptVersionId: pseudonymize(
        "prompt_version",
        "00000000-0000-4000-8000-000000000402",
      ),
      schemaVersion: 3,
      turnId: pseudonymize("turn", "00000000-0000-4000-8000-000000000401"),
      view: "chat",
    });
    expect(JSON.stringify(filtered)).not.toContain("00000000-0000");
    expect(filterTrainingDatasetDecisionContext(null, pseudonymize)).toBeNull();
  });

  describe("a v4 decision context (the chat, with its source)", () => {
    const proposalId = "00000000-0000-4000-8000-000000000403";
    const v4 = (patch: Record<string, unknown> = {}) => ({
      ...(fixtureInput.decisionContexts[2] as Record<string, unknown>),
      proposedActionId: null,
      schemaVersion: 4,
      source: "member",
      ...patch,
    });

    it("exports the v3 keys, pseudonymises the turn and prompt version, and drops the source and the proposal", () => {
      const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
      const [, , v3] = fixtureInput.decisionContexts;
      for (const input of [
        v4(),
        v4({ proposedActionId: proposalId, source: "agent_proposal" }),
      ]) {
        const filtered = filterTrainingDatasetDecisionContext(
          input,
          pseudonymize,
        );
        expect(Object.keys(filtered ?? {})).toEqual([
          "schemaVersion",
          "view",
          "turnId",
          "cardOrdinal",
          "cardsShown",
          "band",
          "promptVersionId",
          "dwellMs",
          "dialogOpenMs",
          "firstReasonCode",
        ]);
        expect(filtered).toEqual({
          ...filterTrainingDatasetDecisionContext(v3, pseudonymize),
          schemaVersion: 4,
        });
        expect(filtered).toMatchObject({
          promptVersionId: pseudonymize(
            "prompt_version",
            "00000000-0000-4000-8000-000000000402",
          ),
          turnId: pseudonymize("turn", "00000000-0000-4000-8000-000000000401"),
        });
        const text = JSON.stringify(filtered);
        expect(text).not.toContain("proposedActionId");
        expect(text).not.toContain("source");
        expect(text).not.toContain("agent_proposal");
        expect(text).not.toContain(proposalId);
        expect(text).not.toContain("00000000-0000");
      }
    });

    it("does not let the proposal change what the Member's decision exports", () => {
      const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
      expect(
        filterTrainingDatasetDecisionContext(
          v4({ proposedActionId: proposalId, source: "agent_proposal" }),
          pseudonymize,
        ),
      ).toEqual(filterTrainingDatasetDecisionContext(v4(), pseudonymize));
    });

    it.each([
      ["a missing source", { source: undefined }],
      ["a missing proposal key", { proposedActionId: undefined }],
      ["an unknown source", { source: "agent" }],
      [
        "a Member decision that names a proposal",
        { proposedActionId: proposalId },
      ],
      [
        "a proposal decision without its proposal",
        { source: "agent_proposal" },
      ],
      [
        "a proposal id that is not a uuid",
        { proposedActionId: "proposal", source: "agent_proposal" },
      ],
      ["a turn that is not a uuid", { turnId: "not-a-uuid" }],
    ])("refuses %s", (_label, patch) => {
      const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
      const input = v4(patch);
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete (input as Record<string, unknown>)[key];
      }
      expect(() =>
        filterTrainingDatasetDecisionContext(input, pseudonymize),
      ).toThrow("unrecognized_decision_context");
    });

    it("still refuses a version it has not learned", () => {
      const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
      expect(() =>
        filterTrainingDatasetDecisionContext(
          v4({ schemaVersion: 6 }),
          pseudonymize,
        ),
      ).toThrow("unrecognized_decision_context");
    });
  });

  describe("a v5 decision context (the pack panel and an agent batch)", () => {
    const proposalId = "00000000-0000-4000-8000-000000000403";
    const conversationId = "00000000-0000-4000-8000-000000000404";
    const toolCallId = "00000000-0000-4000-8000-000000000405";
    const v5 = (patch: Record<string, unknown> = {}) => ({
      ...(fixtureInput.decisionContexts[2] as Record<string, unknown>),
      conversationId,
      proposedActionId: null,
      schemaVersion: 5,
      source: "member",
      toolCallId,
      view: "pack_panel",
      ...patch,
    });

    it("exports the v3 keys with the view kept (pack_panel or agent_batch), pseudonymises the turn and prompt version, and drops the conversation, tool call, source and proposal", () => {
      const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
      const [, , v3] = fixtureInput.decisionContexts;
      for (const [input, view] of [
        [v5(), "pack_panel"],
        [
          v5({
            proposedActionId: proposalId,
            source: "agent_proposal",
            view: "agent_batch",
          }),
          "agent_batch",
        ],
      ] as const) {
        const filtered = filterTrainingDatasetDecisionContext(
          input,
          pseudonymize,
        );
        expect(Object.keys(filtered ?? {})).toEqual([
          "schemaVersion",
          "view",
          "turnId",
          "cardOrdinal",
          "cardsShown",
          "band",
          "promptVersionId",
          "dwellMs",
          "dialogOpenMs",
          "firstReasonCode",
        ]);
        expect(filtered).toEqual({
          ...filterTrainingDatasetDecisionContext(v3, pseudonymize),
          schemaVersion: 5,
          view,
        });
        expect(filtered).toMatchObject({
          promptVersionId: pseudonymize(
            "prompt_version",
            "00000000-0000-4000-8000-000000000402",
          ),
          turnId: pseudonymize("turn", "00000000-0000-4000-8000-000000000401"),
        });
        const text = JSON.stringify(filtered);
        for (const dropped of [
          "conversationId",
          "toolCallId",
          "proposedActionId",
          "source",
          "agent_proposal",
          proposalId,
          conversationId,
          toolCallId,
          "00000000-0000",
        ]) {
          expect(text).not.toContain(dropped);
        }
      }
    });

    it.each([
      ["a missing conversation", { conversationId: undefined }],
      ["a missing tool call", { toolCallId: undefined }],
      ["a conversation that is not a uuid", { conversationId: "chat" }],
      ["a tool call that is not a uuid", { toolCallId: "call" }],
      ["a null tool call", { toolCallId: null }],
      ["a missing source", { source: undefined }],
      ["an unknown source", { source: "agent" }],
      [
        "a Member decision that names a proposal",
        { proposedActionId: proposalId },
      ],
      [
        "a proposal decision without its proposal",
        { source: "agent_proposal" },
      ],
      ["a turn that is not a uuid", { turnId: "not-a-uuid" }],
    ])("refuses %s", (_label, patch) => {
      const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
      const input = v5(patch);
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete (input as Record<string, unknown>)[key];
      }
      expect(() =>
        filterTrainingDatasetDecisionContext(input, pseudonymize),
      ).toThrow("unrecognized_decision_context");
    });
  });

  it("refuses a decision context it does not recognise", () => {
    const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
    const v1 = fixtureInput.decisionContexts[0] as Record<string, unknown>;
    const v3 = fixtureInput.decisionContexts[2] as Record<string, unknown>;
    for (const json of [
      { ...v3, schemaVersion: 9 },
      { schemaVersion: 3 },
      { schemaVersion: 1, band: "all" },
      { ...v1, company: { name: "nested" } },
      { ...v3, turnId: "not-a-uuid" },
      { ...v3, promptVersionId: null },
      {},
      [],
      "text",
    ]) {
      expect(() =>
        filterTrainingDatasetDecisionContext(json, pseudonymize),
      ).toThrow("unrecognized_decision_context");
    }
  });

  it("keeps only codes and pseudonymised ids of structured feedback", () => {
    const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
    const filtered = filterTrainingDatasetStructuredFeedback(
      fixtureInput.structuredFeedback[0],
      pseudonymize,
    );
    expect(Object.keys(filtered ?? {})).toEqual([
      "schemaVersion",
      "sourceKind",
      "sourceCode",
      "sourceCatalogVersion",
      "sourceItemId",
      "sourceVersionId",
    ]);
    expect(filtered?.sourceItemId).toBe(
      pseudonymize("brain_item", "00000000-0000-4000-8000-000000000301"),
    );
  });

  it("keeps every reason of a multi-reason rejection as codes and pseudonymised ids", () => {
    const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
    const item = "00000000-0000-4000-8000-000000000301";
    const version = "00000000-0000-4000-8000-000000000302";
    const filtered = filterTrainingDatasetStructuredFeedback(
      {
        schemaVersion: 2,
        sourceKind: "standard",
        sourceCode: "too_senior",
        sourceCatalogVersion: 1,
        sourceItemId: null,
        sourceVersionId: null,
        sourceStableKey: null,
        sourceText: "Too senior; Agency only background",
        note: "A note that names someone",
        reasons: [
          {
            kind: "standard",
            code: "too_senior",
            catalogVersion: 1,
            itemId: null,
            versionId: null,
            stableKey: null,
            text: "Too senior",
          },
          {
            kind: "brain",
            code: null,
            catalogVersion: null,
            itemId: item,
            versionId: version,
            stableKey: "agency_only",
            text: "Agency only background",
          },
        ],
      },
      pseudonymize,
    );
    expect(filtered).toEqual({
      schemaVersion: 2,
      sourceKind: "standard",
      sourceCode: "too_senior",
      sourceCatalogVersion: 1,
      sourceItemId: null,
      sourceVersionId: null,
      reasons: [
        {
          kind: "standard",
          code: "too_senior",
          catalogVersion: 1,
          itemId: null,
          versionId: null,
        },
        {
          kind: "brain",
          code: null,
          catalogVersion: null,
          itemId: pseudonymize("brain_item", item),
          versionId: pseudonymize("brain_version", version),
        },
      ],
    });
    expect(JSON.stringify(filtered)).not.toContain("agency_only");
    expect(JSON.stringify(filtered)).not.toContain("names someone");
  });

  it("nulls what is not a code or an id in a rejection's reasons and drops what is not a pick", () => {
    const pseudonymize = createTrainingDatasetPseudonymizer(hmac);
    expect(
      filterTrainingDatasetStructuredFeedback(
        {
          reasons: [
            "free text",
            {
              kind: "Brain Item",
              code: "has spaces",
              catalogVersion: 0,
              itemId: "not-an-id",
              versionId: 7,
            },
          ],
        },
        pseudonymize,
      ),
    ).toEqual({
      reasons: [
        {
          kind: null,
          code: null,
          catalogVersion: null,
          itemId: null,
          versionId: null,
        },
      ],
    });
    expect(
      filterTrainingDatasetStructuredFeedback(
        { reasons: "too_senior" },
        pseudonymize,
      ),
    ).toEqual({ reasons: null });
  });

  it("keeps only the judge projection version and settlement hash", () => {
    expect(
      Object.keys(
        projectTrainingDatasetJudgeOutput(fixtureInput.judgeOutputs[0]),
      ),
    ).toEqual(["projectionVersion", "settlementHash"]);
  });
});
