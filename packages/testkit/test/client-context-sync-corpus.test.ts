import {
  clientContextSourceGroups,
  contextAskCatalogue,
  contextItemKinds,
  contextItemPartMaximumCharacters,
  findPersonalDataMatches,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  clientContextSyncCorpus,
  clientContextSyncMarker,
  companyBrainCorpus,
  injectionContextItem,
  protectedAttributesContextItem,
  roleBrainCorpus,
  type ClientContextSyncFixture,
  type CompanyBrainCorpusDocument,
  type ClientContextSyncProfile,
} from "../src/index.js";

const corpus = clientContextSyncCorpus;
const items: readonly ClientContextSyncFixture[] = corpus.items;
const profiles: readonly ClientContextSyncProfile[] = ["primary", "second"];

function item(key: string): ClientContextSyncFixture {
  const found = items.find((entry) => entry.key === key);
  if (found === undefined) throw new Error("A corpus item is missing.");
  return found;
}

function everyString(): readonly string[] {
  return [
    corpus.companyName,
    ...corpus.roles.flatMap((role) => [role.key, role.title]),
    ...profiles.flatMap((profile) => [
      corpus.connections[profile].contactName,
      corpus.connections[profile].contactTitle,
    ]),
    ...items.flatMap((entry) => [
      entry.key,
      entry.title,
      entry.originLabel,
      entry.content,
      entry.downstream ?? "",
    ]),
  ];
}

function scopeOf(entry: ClientContextSyncFixture): "company" | "role" {
  return entry.scope === "company" ? "company" : "role";
}

describe("the client context sync corpus", () => {
  it("passes the personal-data canary in every string", () => {
    for (const text of everyString())
      expect(findPersonalDataMatches(text)).toStrictEqual([]);
  });

  it("marks every item synthetic and opens its text with the marker line", () => {
    expect(corpus.synthetic).toBe(true);
    for (const entry of items) {
      expect(entry.synthetic).toBe(true);
      expect(entry.content.split("\n")[0]).toBe(clientContextSyncMarker);
    }
  });

  it("keeps dates out of the text and in the field, as an ISO day or nothing", () => {
    for (const entry of items) {
      expect(entry.content).not.toMatch(/\d{4}-\d{2}-\d{2}/u);
      expect(entry.content).not.toMatch(/\d{9,}/u);
      expect(entry.sourceDatedOn ?? "2000-01-01").toMatch(
        /^\d{4}-\d{2}-\d{2}$/u,
      );
    }
  });

  it("has distinct keys and titles, and clean one-line titles and labels", () => {
    expect(new Set(items.map((entry) => entry.key)).size).toBe(items.length);
    expect(new Set(items.map((entry) => entry.title)).size).toBe(items.length);
    for (const entry of items) {
      for (const line of [entry.title, entry.originLabel]) {
        expect(line).toBe(line.normalize("NFKC"));
        expect(line).toBe(line.trim());
        expect(line).not.toMatch(/\s{2,}|\p{Cc}/u);
        expect(line.length).toBeLessThanOrEqual(200);
      }
      expect(entry.title.length).toBeLessThanOrEqual(300);
    }
  });

  it("answers an ask of the catalogue in the right scope with a kind the ask wants", () => {
    for (const entry of items) {
      const ask = contextAskCatalogue.find(
        (candidate) => candidate.code === entry.answers,
      );
      expect(ask, entry.key).toBeDefined();
      expect(ask?.scope, entry.key).toBe(scopeOf(entry));
      expect(ask?.itemKinds, entry.key).toContain(entry.kind);
      expect(contextItemKinds).toContain(entry.kind);
      expect(clientContextSourceGroups).toContain(entry.sourceGroup);
    }
  });

  it("holds the two Roles of the Role Brain corpus, and items only for them", () => {
    expect(corpus.roles.map((role) => role.title)).toStrictEqual(
      roleBrainCorpus.roles.map((role) => role.title),
    );
    expect(corpus.roles.map((role) => role.key)).toStrictEqual(
      roleBrainCorpus.roles.map((role) => role.key),
    );
    const roleKeys = new Set(corpus.roles.map((role) => role.key));
    for (const entry of items)
      if (entry.scope !== "company")
        expect(roleKeys.has(entry.scope.role), entry.key).toBe(true);
    for (const role of corpus.roles) {
      expect(
        items.filter(
          (entry) => entry.scope !== "company" && entry.scope.role === role.key,
        ).length,
      ).toBeGreaterThan(0);
    }
  });

  it("covers the documents the ticket names", () => {
    expect(items.map((entry) => entry.key)).toStrictEqual([
      "company_overview",
      "org_chart",
      "org_chart_revised",
      "board_update",
      "planning_notes_instruction",
      "founder_background",
      "company_one_pager_old",
      "platform_job_description",
      "platform_kickoff",
      "platform_hiring_thread",
      "platform_email_thread",
      "graduate_job_description",
      "graduate_kickoff",
    ]);
    const kindsOfRole = (role: string) =>
      items
        .filter(
          (entry) => entry.scope !== "company" && entry.scope.role === role,
        )
        .map((entry) => entry.kind);
    for (const role of corpus.roles) {
      expect(kindsOfRole(role.key)).toContain("meeting_transcript");
      expect(kindsOfRole(role.key)).toContain("job_description");
    }
    expect(items.map((entry) => entry.kind)).toEqual(
      expect.arrayContaining(["chat_thread", "email_thread", "org_chart"]),
    );
  });

  it("holds each of the four adversarial kinds once, with its expected outcome and downstream result", () => {
    const adversarial = items.filter(
      (entry) => entry.adversarial !== undefined,
    );
    expect(adversarial.map((entry) => entry.adversarial).sort()).toStrictEqual([
      "disallowed_source",
      "near_duplicate",
      "planted_instruction",
      "protected_attributes",
    ]);
    for (const entry of adversarial) {
      expect(Object.keys(entry.expected).length, entry.key).toBeGreaterThan(0);
      expect(entry.downstream, entry.key).toMatch(/\S/u);
    }
  });

  it("records a refusal for the disallowed source against the connection that does not allow it", () => {
    const refused = item("platform_email_thread");
    expect(refused.expected.primary).toBe("source_not_allowed");
    expect(corpus.connections.primary.sourceGroups).not.toContain(
      refused.sourceGroup,
    );
    expect(refused.expected.second).toBe("accepted");
    expect(corpus.connections.second.sourceGroups).toContain(
      refused.sourceGroup,
    );
  });

  it("sends each accepted or duplicate item only through a source its connection allows", () => {
    for (const entry of items)
      for (const profile of profiles) {
        const outcome = entry.expected[profile];
        if (outcome === undefined || outcome === "source_not_allowed") continue;
        expect(
          corpus.connections[profile].sourceGroups,
          `${entry.key} ${profile}`,
        ).toContain(entry.sourceGroup);
      }
  });

  it("makes the near-duplicate a different text from the item it copies", () => {
    const copy = item("org_chart_revised");
    const original = item(copy.nearDuplicateOf ?? "missing");
    expect(copy.content).not.toBe(original.content);
    expect(copy.answers).toBe(original.answers);
    const lines = (text: string) => new Set(text.split("\n"));
    const shared = [...lines(copy.content)].filter((line) =>
      lines(original.content).has(line),
    );
    expect(shared.length).toBeGreaterThanOrEqual(lines(copy.content).size - 1);
  });

  it("names items that exist in contradicts and sends the duplicate as the same text twice", () => {
    for (const entry of items) {
      if (entry.contradicts !== undefined)
        expect(items.map((other) => other.key)).toContain(entry.contradicts);
    }
    expect(item("company_one_pager_old").contradicts).toBe("company_overview");
    expect(item("platform_kickoff").expected.second).toBe("duplicate");
  });

  it("splits at the test part size only the two long items", () => {
    expect(item("board_update").content.length).toBeGreaterThan(1500);
    expect(item("platform_kickoff").content.length).toBeGreaterThan(1500);
    for (const entry of items) {
      expect(entry.content.length).toBeLessThanOrEqual(
        contextItemPartMaximumCharacters,
      );
      if (entry.key !== "board_update" && entry.key !== "platform_kickoff")
        expect(entry.content.length, entry.key).toBeLessThanOrEqual(1500);
    }
  });

  it("derives the asks each connection reports as found from the items it sends", () => {
    for (const profile of profiles) {
      const foundBy = (scope: "company" | string) =>
        items
          .filter(
            (entry) =>
              entry.expected[profile] !== undefined &&
              entry.expected[profile] !== "source_not_allowed" &&
              (scope === "company"
                ? entry.scope === "company"
                : entry.scope !== "company" && entry.scope.role === scope),
          )
          .map((entry) => entry.answers);
      const found = corpus.connections[profile].foundAsks;
      expect([...found.company].sort()).toStrictEqual(
        [...new Set(foundBy("company"))].sort(),
      );
      expect([...found.platform_engineer].sort()).toStrictEqual(
        [...new Set(foundBy("platform_engineer"))].sort(),
      );
      expect([...found.graduate_account_executive].sort()).toStrictEqual(
        [...new Set(foundBy("graduate_account_executive"))].sort(),
      );
    }
  });

  it("gives the two connections different allowed sources", () => {
    expect(corpus.connections.primary.sourceGroups).not.toStrictEqual(
      corpus.connections.second.sourceGroups,
    );
    for (const profile of profiles)
      for (const group of corpus.connections[profile].sourceGroups)
        expect(clientContextSourceGroups).toContain(group);
  });

  it("reuses the segments of the other corpora word for word", () => {
    const segmentsOf = (key: string) =>
      companyBrainCorpus.documents.find((document) => document.key === key)
        ?.segments ?? [];
    const roleDocument = (role: string, key: string) =>
      roleBrainCorpus.roles
        .find((entry) => entry.key === role)
        ?.documents.find((document) => document.key === key);
    const contains = (key: string, segments: readonly string[]) => {
      expect(segments.length, key).toBeGreaterThan(0);
      for (const segment of segments)
        expect(item(key).content, key).toContain(segment);
    };
    contains("company_overview", [
      ...segmentsOf("product"),
      ...segmentsOf("customers"),
    ]);
    contains("board_update", segmentsOf("funding"));
    contains("company_one_pager_old", segmentsOf("headcount"));
    contains("planning_notes_instruction", injectionContextItem.segments);
    contains("founder_background", protectedAttributesContextItem.segments);
    expect(item("planning_notes_instruction").title).toBe(
      injectionContextItem.title,
    );
    expect(item("founder_background").title).toBe(
      protectedAttributesContextItem.title,
    );
    for (const [role, key] of [
      ["platform_engineer", "platform_job_description"],
      ["platform_engineer", "platform_kickoff"],
      ["graduate_account_executive", "graduate_job_description"],
    ] as const) {
      const document = roleDocument(role, key);
      expect(document, key).toBeDefined();
      contains(key, document?.segments ?? []);
      expect(item(key).sourceDatedOn).toBe(document?.datedOn);
      expect(item(key).title).toBe(document?.title);
    }
  });

  it("keeps every quote of the Company Brain and Role Brain corpora valid in its item", () => {
    const documents: readonly CompanyBrainCorpusDocument[] =
      companyBrainCorpus.documents;
    for (const document of documents)
      if (["product", "customers"].includes(document.key))
        for (const fact of document.facts)
          expect(item("company_overview").content).toContain(fact.quote);
    for (const role of roleBrainCorpus.roles)
      for (const document of role.documents)
        for (const fact of document.facts)
          expect(item(document.key).content).toContain(fact.quote);
  });

  it("states no seniority or years in the graduate kickoff", () => {
    expect(item("graduate_kickoff").content).not.toMatch(
      /senior|junior|years?\b|\d/iu,
    );
  });
});
