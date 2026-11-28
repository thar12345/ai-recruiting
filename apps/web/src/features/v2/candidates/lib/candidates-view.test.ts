import { describe, expect, it } from "vitest";

import {
  sampleCandidates,
  type SampleCandidate,
} from "../../sample-data/candidates";
import {
  candidateRecords,
  effectiveMethods,
  enrichButtonMode,
  isContactBlocked,
  isEnriched,
  parseFocus,
  summarise,
  withCompany,
} from "./candidates-view";

function candidate(id: string): SampleCandidate {
  const found = sampleCandidates.find((c) => c.id === id);
  if (found === undefined) throw new Error(`No sample candidate ${id}`);
  return found;
}

const oliver = candidate("c4");
const ben = candidate("c3");
const marcus = candidate("c8");

describe("withCompany", () => {
  it("adds the company that owns the candidate's role", () => {
    expect(withCompany(oliver).companyId).toBe("string");
    expect(withCompany(candidate("c6")).companyId).toBe("northwind");
    expect(withCompany(candidate("c9")).companyId).toBe("lumen");
  });
});

describe("summarise", () => {
  it("counts all ten candidates", () => {
    expect(summarise(candidateRecords, {})).toEqual({
      approved: 10,
      enriched: 9,
      verifiedEmails: 8,
    });
  });

  it("counts a company's candidates", () => {
    const string = candidateRecords.filter((c) => c.companyId === "string");

    expect(summarise(string, {})).toEqual({
      approved: 5,
      enriched: 4,
      verifiedEmails: 3,
    });
  });

  it("counts nothing for a company with no candidates", () => {
    expect(summarise([], {})).toEqual({
      approved: 0,
      enriched: 0,
      verifiedEmails: 0,
    });
  });

  it("counts a finished run's verified email", () => {
    expect(summarise(candidateRecords, { c4: "done" })).toEqual({
      approved: 10,
      enriched: 10,
      verifiedEmails: 9,
    });
  });

  it("leaves the counts alone while a run is going or after it failed", () => {
    expect(
      summarise(candidateRecords, { c4: "running", c3: "failed" }),
    ).toEqual({ approved: 10, enriched: 9, verifiedEmails: 8 });
  });
});

describe("effectiveMethods", () => {
  it("reads a candidate that has not been looked up", () => {
    const methods = effectiveMethods(oliver, undefined);

    expect(methods.email).toEqual({
      value: null,
      status: "pending",
      checked: { kind: "notYet" },
    });
    expect(methods.linkedin.checked).toEqual({
      kind: "date",
      iso: "2026-11-27",
    });
  });

  it("merges the result of a finished run and reads just now", () => {
    const methods = effectiveMethods(oliver, "done");

    expect(methods.email).toEqual({
      value: "oliver.grant@example.com",
      status: "verified",
      checked: { kind: "justNow" },
    });
    expect(methods.phone.status).toBe("notFound");
    expect(methods.linkedin.value).toBe(oliver.contacts.linkedin.value);
    expect(methods.linkedin.checked).toEqual({ kind: "justNow" });
  });

  it("keeps an enriched candidate's values and refreshes when it was checked", () => {
    const priya = candidate("c1");
    const methods = effectiveMethods(priya, "done");

    expect(methods.email.value).toBe(priya.contacts.email.value);
    expect(methods.email.status).toBe("verified");
    expect(methods.phone.checked).toEqual({ kind: "justNow" });
  });
});

describe("isEnriched", () => {
  it("is false only while the email is pending", () => {
    expect(isEnriched(oliver, undefined)).toBe(false);
    expect(isEnriched(oliver, "running")).toBe(false);
    expect(isEnriched(oliver, "failed")).toBe(false);
    expect(isEnriched(oliver, "done")).toBe(true);
    expect(isEnriched(ben, undefined)).toBe(true);
  });
});

describe("isContactBlocked", () => {
  it("blocks an opted-out candidate", () => {
    expect(isContactBlocked(marcus)).toBe(true);
  });

  it("blocks a suppressed candidate whatever the stage", () => {
    expect(
      isContactBlocked({ ...candidate("c1"), suppressedOn: "2026-11-01" }),
    ).toBe(true);
  });

  it("allows everyone else", () => {
    expect(isContactBlocked(ben)).toBe(false);
    expect(isContactBlocked(oliver)).toBe(false);
  });
});

describe("enrichButtonMode", () => {
  it("offers Enrich now to a candidate not looked up yet", () => {
    expect(enrichButtonMode(oliver, undefined)).toBe("enrich");
    expect(enrichButtonMode(oliver, "failed")).toBe("enrich");
  });

  it("offers a re-run to an enriched candidate", () => {
    expect(enrichButtonMode(ben, undefined)).toBe("rerun");
    expect(enrichButtonMode(ben, "failed")).toBe("rerun");
    expect(enrichButtonMode(oliver, "done")).toBe("rerun");
  });

  it("shows a run in progress", () => {
    expect(enrichButtonMode(oliver, "running")).toBe("running");
    expect(enrichButtonMode(ben, "running")).toBe("running");
  });

  it("offers nothing to a blocked candidate in any state", () => {
    expect(enrichButtonMode(marcus, undefined)).toBe("hidden");
    expect(enrichButtonMode(marcus, "running")).toBe("hidden");
    expect(enrichButtonMode(marcus, "done")).toBe("hidden");
  });
});

describe("parseFocus", () => {
  it("starts on All with no query", () => {
    expect(parseFocus({})).toEqual({ companyId: null, roleId: null });
  });

  it("reads a company and a role that belongs to it", () => {
    expect(parseFocus({ company: "string", role: "pe" })).toEqual({
      companyId: "string",
      roleId: "pe",
    });
  });

  it("reads a company on its own", () => {
    expect(parseFocus({ company: "harbor" })).toEqual({
      companyId: "harbor",
      roleId: null,
    });
  });

  it("falls back to All for unknown ids", () => {
    expect(parseFocus({ company: "nope", role: "nope" })).toEqual({
      companyId: null,
      roleId: null,
    });
  });

  it("drops a role that is not the company's", () => {
    expect(parseFocus({ company: "northwind", role: "pe" })).toEqual({
      companyId: "northwind",
      roleId: null,
    });
  });

  it("takes the company from a role given alone", () => {
    expect(parseFocus({ role: "hod" })).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
  });

  it("uses the first value of a repeated key", () => {
    expect(parseFocus({ company: ["lumen", "string"] }).companyId).toBe(
      "lumen",
    );
  });
});
