import type {
  AutonomousSourcingTargetListCompany,
  AutonomousSourcingTargetListView,
} from "@provena/application";
import { describe, expect, it } from "vitest";

import { toAutonomousSourcingCompaniesView } from "./autonomous-sourcing-companies-view-model";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const seen = new Date("2026-11-20T10:00:00Z");

function company(
  overrides: Partial<AutonomousSourcingTargetListCompany> = {},
): AutonomousSourcingTargetListCompany {
  return {
    domain: "aurora.example.test",
    excluded: false,
    identified: true,
    lastSearch: null,
    lockVersion: 4,
    name: "Aurora Pay",
    pinned: false,
    position: 1,
    sources: [{ group: "mentioned", lastSeenAt: seen, reason: "Aurora Pay" }],
    status: "queued",
    statusReason: null,
    targetCompanyId: id(1),
    ...overrides,
  };
}

function listView(
  companies: readonly AutonomousSourcingTargetListCompany[],
  overrides: Partial<AutonomousSourcingTargetListView> = {},
): AutonomousSourcingTargetListView {
  return {
    companies,
    cycleNumber: 2,
    enabled: true,
    pauseReason: null,
    truncated: false,
    ...overrides,
  };
}

const statusOf = (value: AutonomousSourcingTargetListCompany) =>
  toAutonomousSourcingCompaniesView(listView([value])).companies[0]?.status;

describe("toAutonomousSourcingCompaniesView", () => {
  it("keeps the door's order and carries each company's text, group, pin and lock version", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([
        company({ pinned: true }),
        company({
          domain: null,
          lockVersion: 0,
          name: "Quill Data",
          position: 2,
          sources: [
            { group: "mentioned", lastSeenAt: seen, reason: "Quill Data" },
            {
              group: "recommended",
              lastSeenAt: seen,
              reason: "Recommended for payments depth",
            },
          ],
          targetCompanyId: id(2),
        }),
      ]),
    );

    expect(projected.companies.map((entry) => entry.name)).toEqual([
      "Aurora Pay",
      "Quill Data",
    ]);
    expect(projected.companies[0]).toMatchObject({
      domain: "aurora.example.test",
      lockVersion: 4,
      pinned: true,
      position: 1,
      removed: false,
      sources: [{ group: "mentioned", reason: "Aurora Pay" }],
      targetCompanyId: id(1),
    });
    expect(projected.companies[1]?.sources).toEqual([
      { group: "mentioned", reason: "Quill Data" },
      { group: "recommended", reason: "Recommended for payments depth" },
    ]);
    expect(projected.emptyKey).toBeNull();
    expect(projected.cycleNumber).toBe(2);
    expect(Object.isFrozen(projected.companies)).toBe(true);
    expect(Object.isFrozen(projected.companies[0])).toBe(true);
    expect(Object.isFrozen(projected.companies[1]?.sources)).toBe(true);
  });

  it("does not leak the source times or the pause reason into the view", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([company()], { pauseReason: "queue_full" }),
    );
    expect(Object.keys(projected).sort()).toEqual([
      "companies",
      "cycleNumber",
      "emptyKey",
      "enabled",
      "truncated",
    ]);
    expect(
      Object.keys(projected.companies[0]?.sources[0] ?? {}).sort(),
    ).toEqual(["group", "reason"]);
  });

  describe("status", () => {
    const empty = { cycleNumber: null, profilesFound: null, reason: null };

    it("reads a removed company as removed whatever else it holds", () => {
      expect(
        statusOf(
          company({
            excluded: true,
            lastSearch: {
              cycleNumber: 1,
              profilesFound: 5,
              settledAt: seen,
              status: "persisted",
            },
          }),
        ),
      ).toEqual({ ...empty, key: "removed" });
    });

    it("carries the removal as a flag the row menu reads, and never for a company still listed", () => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([
          company({ excluded: true }),
          company({ position: 2, targetCompanyId: id(2) }),
        ]),
      );
      expect(projected.companies.map((entry) => entry.removed)).toEqual([
        true,
        false,
      ]);
    });

    it.each(["not_found", "dropped"] as const)(
      "reads a %s company as not identified with its reason",
      (status) => {
        expect(
          statusOf(
            company({
              identified: false,
              status,
              statusReason: "no_match",
            }),
          ),
        ).toEqual({ ...empty, key: "notIdentified", reason: "no_match" });
      },
    );

    it("keeps a not identified company's missing reason as null", () => {
      expect(
        statusOf(company({ identified: false, status: "not_found" })),
      ).toEqual({ ...empty, key: "notIdentified" });
    });

    it("reads a company still waiting for its lookup as awaiting lookup", () => {
      expect(
        statusOf(company({ identified: false, status: "pending_lookup" })),
      ).toEqual({ ...empty, key: "awaitingLookup" });
    });

    it.each(["queued", "searching", "exhausted"] as const)(
      "reads an identified %s company with no search as not searched",
      (status) => {
        expect(statusOf(company({ status }))).toEqual({
          ...empty,
          key: "notSearched",
        });
      },
    );

    it("reads a search that was never sent as not searched", () => {
      expect(
        statusOf(
          company({
            lastSearch: {
              cycleNumber: 2,
              profilesFound: 0,
              settledAt: seen,
              status: "not_sent",
            },
          }),
        ),
      ).toEqual({ ...empty, key: "notSearched" });
    });

    it.each(["planned", "dispatched"] as const)(
      "reads a %s search as in progress, with its cycle",
      (status) => {
        expect(
          statusOf(
            company({
              lastSearch: {
                cycleNumber: 2,
                profilesFound: 0,
                settledAt: null,
                status,
              },
            }),
          ),
        ).toEqual({ ...empty, cycleNumber: 2, key: "searching" });
      },
    );

    it("reads a persisted search as searched, with its cycle and profile count", () => {
      expect(
        statusOf(
          company({
            lastSearch: {
              cycleNumber: 2,
              profilesFound: 12,
              settledAt: seen,
              status: "persisted",
            },
          }),
        ),
      ).toEqual({
        cycleNumber: 2,
        key: "searched",
        profilesFound: 12,
        reason: null,
      });
    });

    it.each(["failed", "ambiguous"] as const)(
      "reads a %s search as failed, with its cycle",
      (status) => {
        expect(
          statusOf(
            company({
              lastSearch: {
                cycleNumber: 1,
                profilesFound: 0,
                settledAt: seen,
                status,
              },
            }),
          ),
        ).toEqual({ ...empty, cycleNumber: 1, key: "searchFailed" });
      },
    );
  });

  describe("empty key", () => {
    it("names why there is nothing to list", () => {
      expect(
        toAutonomousSourcingCompaniesView(listView([], { cycleNumber: null }))
          .emptyKey,
      ).toBe("none");
      expect(
        toAutonomousSourcingCompaniesView(listView([], { cycleNumber: 1 }))
          .emptyKey,
      ).toBe("noCompanies");
    });

    it("lets autonomous sourcing being off win over the other reasons", () => {
      for (const cycleNumber of [null, 1]) {
        expect(
          toAutonomousSourcingCompaniesView(
            listView([], { cycleNumber, enabled: false }),
          ).emptyKey,
        ).toBe("off");
      }
    });

    it("is null whenever a company is listed, even with the switch off", () => {
      expect(
        toAutonomousSourcingCompaniesView(
          listView([company()], { enabled: false }),
        ).emptyKey,
      ).toBeNull();
    });
  });

  it("carries the switch, the cycle and the truncation flag through", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([company()], { enabled: false, truncated: true }),
    );
    expect(projected.enabled).toBe(false);
    expect(projected.truncated).toBe(true);
  });
});
