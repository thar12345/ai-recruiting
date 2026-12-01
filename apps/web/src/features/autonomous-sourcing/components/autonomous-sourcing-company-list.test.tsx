import { act, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: navigation.refresh }),
}));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-company-actions",
  () => ({
    addAutonomousSourcingCompanyAction: vi.fn(),
    pinAutonomousSourcingCompanyAction: vi.fn(),
    refreshAutonomousSourcingTargetListAction: vi.fn(),
    removeAutonomousSourcingCompanyAction: vi.fn(),
    restoreAutonomousSourcingCompanyAction: vi.fn(),
  }),
);
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-exclusion-actions",
  () => ({
    excludeListedCompanyAction: vi.fn(),
    excludeNamedCompanyAction: vi.fn(),
    liftExclusionAction: vi.fn(),
  }),
);

import englishMessages from "../../../../messages/en.json";
import type {
  AutonomousSourcingCompaniesState,
  AutonomousSourcingCompaniesView,
  AutonomousSourcingListedCompanyView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingCompanyList } from "./autonomous-sourcing-company-list";

const copy = englishMessages.Product.AutonomousSourcing.role.companies;
const market = englishMessages.Product.MarketSignals;
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const roleId = id(900);

const noStatus = {
  aboveReason: null,
  cycleNumber: null,
  profilesFound: null,
  reason: null,
};
function company(
  overrides: Partial<AutonomousSourcingListedCompanyView> = {},
): AutonomousSourcingListedCompanyView {
  return {
    addedByMember: false,
    approval: { approvedCount: 0, decidedCount: 0, pinnedBelowBar: false },
    domain: "aurora.example.test",
    excludedBy: null,
    lockVersion: 0,
    market: { status: "untracked" },
    name: "Aurora Pay",
    pinned: false,
    pinnedAboveClient: false,
    position: 1,
    removed: false,
    sources: [{ group: "mentioned", reason: "Aurora Pay, payments" }],
    stage: null,
    status: { ...noStatus, key: "notSearched" },
    targetCompanyId: id(1),
    ...overrides,
  };
}
function ready(
  overrides: Partial<AutonomousSourcingCompaniesView> = {},
): Extract<AutonomousSourcingCompaniesState, { status: "ready" }> {
  return {
    status: "ready",
    view: {
      approvalRule: { maxApprovalPercent: 10, minDecisions: 10 },
      buildPanel: {
        build: null,
        refresh: { allowed: true, blocker: null },
        status: "loaded",
      },
      client: {
        name: "Warp",
        stage: {
          fundingUsd: 12_000_000,
          growthRatio: 1.8,
          headcount: 20,
          round: "series_a",
        },
      },
      companies: [company()],
      cycleNumber: 2,
      emptyKey: null,
      enabled: true,
      exclusions: { exclusions: [], truncated: false },
      marketAvailable: true,
      truncated: false,
      ...overrides,
    },
  };
}

const full = ready({
  companies: [
    company({
      pinned: true,
      sources: [
        { group: "mentioned", reason: "Aurora Pay, payments" },
        { group: "recommended", reason: "Recommended for payments depth" },
      ],
      status: {
        aboveReason: null,
        cycleNumber: 2,
        key: "searched",
        profilesFound: 12,
        reason: null,
      },
    }),
    company({
      domain: null,
      name: "Borealis Bank",
      position: 2,
      sources: [{ group: "market", reason: "Hiring in London" }],
      status: { ...noStatus, key: "notSearched" },
      targetCompanyId: id(2),
    }),
    company({
      name: "Quill Data",
      position: 3,
      sources: [{ group: "mentioned", reason: "Quill Data" }],
      status: { ...noStatus, key: "notIdentified", reason: "no_match" },
      targetCompanyId: id(3),
    }),
    company({
      name: "Dune Data",
      position: 4,
      removed: true,
      sources: [],
      status: { ...noStatus, key: "removed" },
      targetCompanyId: id(4),
    }),
  ],
});

function rowsOf() {
  const table = screen.getByRole("table");
  return within(table).getAllByRole("row").slice(1);
}

describe("AutonomousSourcingCompanyList", () => {
  it("lists the companies in one table, in the order given, with position, group, reason and status as text", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList roleId={roleId} state={full} />,
    );

    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      copy.columns.position,
      copy.columns.company,
      copy.columns.group,
      copy.columns.reason,
      copy.columns.status,
      copy.columns.actions,
    ]);
    const rows = rowsOf().map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    );
    expect(rows.map((cells) => cells[0])).toEqual(["1", "2", "3", "4"]);
    expect(rows[0]).toEqual([
      "1",
      `Aurora Pay${copy.badges.pinned}aurora.example.test${market.target.untracked}`,
      `${copy.groups.mentioned}${copy.groups.recommended}`,
      `${copy.groups.mentioned}: Aurora Pay, payments${copy.groups.recommended}: Recommended for payments depth`,
      `Searched in cycle 2: 12 profiles found.${copy.approval.none}`,
      "",
    ]);
    expect(rows[1]).toEqual([
      "2",
      `Borealis Bank${copy.noWebsite}${market.target.untracked}`,
      copy.groups.market,
      copy.marketReason.replace("{reason}", "Hiring in London"),
      `${copy.status.notSearched}${copy.approval.none}`,
      "",
    ]);
    expect(rows[2]?.[4]).toBe(
      `Not identified. It won't be searched. ${copy.reasons.no_match}${copy.approval.none}`,
    );
  });

  describe("a company stronger than the client", () => {
    const stage = {
      fundingUsd: 90_000_000,
      growthRatio: 2.5,
      headcount: 900,
      round: "series_c",
    };
    const row = (overrides: Partial<AutonomousSourcingListedCompanyView>) => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({ companies: [company(overrides)] })}
        />,
      );
      return rowsOf()[0]!;
    };

    it("says why in words and shows both companies' figures, with a badge that is text", () => {
      const only = row({
        name: "Anthropic",
        stage,
        status: {
          ...noStatus,
          aboveReason: "above_client",
          key: "droppedAboveClient",
        },
      });
      expect(
        within(only).getByText(copy.badges.aboveClient, { exact: true }),
      ).toBeVisible();
      expect(
        within(only).getByText(
          copy.status.droppedAboveClient.above_client.replace(
            "{client}",
            "Warp",
          ),
        ),
      ).toBeVisible();
      expect(
        within(only).getByText(
          "Anthropic: 900 people, growing 250% a year, Series C, $90M raised.",
        ),
      ).toBeVisible();
      expect(
        within(only).getByText(
          "Warp: 20 people, growing 180% a year, Series A, $12M raised.",
        ),
      ).toBeVisible();
    });

    it.each([
      "above_client",
      "above_client_growth_unknown",
      "above_client_by_funding",
    ] as const)("words %s with its own sentence", (aboveReason) => {
      const only = row({
        status: { ...noStatus, aboveReason, key: "droppedAboveClient" },
      });
      expect(
        within(only).getByText(
          copy.status.droppedAboveClient[aboveReason].replace(
            "{client}",
            "Warp",
          ),
        ),
      ).toBeVisible();
    });

    it("leaves out the figures that are not known and says a missing headcount is unknown", () => {
      const only = row({
        name: "Cursor",
        stage: {
          fundingUsd: null,
          growthRatio: null,
          headcount: null,
          round: "grant",
        },
        status: {
          ...noStatus,
          aboveReason: "above_client_by_funding",
          key: "droppedAboveClient",
        },
      });
      expect(
        within(only).getByText(
          "Cursor: headcount unknown, Another kind of round.",
        ),
      ).toBeVisible();
    });

    it("offers Pin to search it anyway, and says a pinned one is searched despite the rule", async () => {
      const only = row({
        status: {
          ...noStatus,
          aboveReason: "above_client",
          key: "droppedAboveClient",
        },
      });
      expect(
        within(only).getByRole("button", {
          name: copy.menu.label.replace("{company}", "Aurora Pay"),
        }),
      ).toBeVisible();
    });

    it("says a pinned company the rule would drop is searched anyway", () => {
      const only = row({
        pinned: true,
        pinnedAboveClient: true,
        stage,
      });
      expect(
        within(only).getByText(
          copy.approval.pinnedAboveClient.replace("{client}", "Warp"),
        ),
      ).toBeVisible();
    });

    it("holds a company whose size is not known, and names the Members' too strong rejects", () => {
      const held = row({
        status: { ...noStatus, key: "droppedStageUnknown" },
      });
      expect(
        within(held).getByText(copy.badges.stageUnknown, { exact: true }),
      ).toBeVisible();
      expect(
        within(held).getByText(copy.status.droppedStageUnknown),
      ).toBeVisible();
    });

    it("names a company the Members rejected as too strong", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({
            companies: [
              company({ status: { ...noStatus, key: "droppedTooStrong" } }),
            ],
          })}
        />,
      );
      const only = rowsOf()[0]!;
      expect(
        within(only).getByText(copy.badges.tooStrong, { exact: true }),
      ).toBeVisible();
      expect(
        within(only).getByText(copy.status.droppedTooStrong),
      ).toBeVisible();
    });
  });

  it("words a market company's reason as a sentence about the industries it shares with the Role's companies", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [
            company({
              name: "Quartz Pay",
              position: 1,
              sources: [{ group: "market", reason: "Software, Fintech" }],
              status: { ...noStatus, key: "notSearched" },
              targetCompanyId: id(7),
            }),
            company({
              name: "Zeta Co",
              position: 2,
              sources: [
                { group: "recommended", reason: "Recommended for scale" },
                { group: "market", reason: "Software" },
              ],
              status: { ...noStatus, key: "notSearched" },
              targetCompanyId: id(8),
            }),
          ],
        })}
      />,
    );

    const reasons = rowsOf().map(
      (row) => within(row).getAllByRole("cell")[3]?.textContent,
    );
    expect(reasons).toEqual([
      "Same industry as this Role's companies: Software, Fintech",
      `${copy.groups.recommended}: Recommended for scale` +
        "Same industry as this Role's companies: Software",
    ]);
  });

  it("marks a pinned company with the word Pinned, not a colour", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList roleId={roleId} state={full} />,
    );

    const [first, second] = rowsOf();
    expect(
      within(first!).getByText(copy.badges.pinned, { exact: true }),
    ).toBeVisible();
    expect(
      within(second!).queryByText(copy.badges.pinned, { exact: true }),
    ).toBeNull();
  });

  it("says a company no group has recorded has no group and no reason, and is still listed", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList roleId={roleId} state={full} />,
    );

    const last = rowsOf()[3]!;
    expect(within(last).getByText(copy.noGroup)).toBeVisible();
    expect(within(last).getByText(copy.noReason)).toBeVisible();
    expect(within(last).getByText(copy.status.removed)).toBeVisible();
  });

  it("marks a removed company with the word Removed, and no other", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList roleId={roleId} state={full} />,
    );

    const rows = rowsOf();
    expect(
      within(rows[3]!).getByText(copy.badges.removed, { exact: true }),
    ).toBeVisible();
    for (const row of rows.slice(0, 3)) {
      expect(
        within(row).queryByText(copy.badges.removed, { exact: true }),
      ).toBeNull();
    }
  });

  it.each([
    [
      "awaitingLookup",
      { ...noStatus, key: "awaitingLookup" as const },
      copy.status.awaitingLookup,
    ],
    [
      "searching",
      { ...noStatus, cycleNumber: 3, key: "searching" as const },
      "Searching now, in cycle 3.",
    ],
    [
      "searchFailed",
      { ...noStatus, cycleNumber: 3, key: "searchFailed" as const },
      "The last search, in cycle 3, didn't finish. The next cycle tries again.",
    ],
    [
      "searched with one profile",
      {
        aboveReason: null,
        cycleNumber: 3,
        key: "searched" as const,
        profilesFound: 1,
        reason: null,
      },
      "Searched in cycle 3: 1 profile found.",
    ],
    [
      "searched with none",
      {
        aboveReason: null,
        cycleNumber: 3,
        key: "searched" as const,
        profilesFound: 0,
        reason: null,
      },
      "Searched in cycle 3: no profiles found.",
    ],
  ])("words the status %s as a sentence", (_name, status, sentence) => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({ companies: [company({ status })] })}
      />,
    );

    expect(within(rowsOf()[0]!).getByText(sentence)).toBeVisible();
  });

  it.each(Object.keys(copy.reasons) as (keyof typeof copy.reasons)[])(
    "words the not identified reason %s",
    (reason) => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({
            companies: [
              company({
                status: {
                  ...noStatus,
                  key: "notIdentified",
                  reason: reason === "unknown" ? null : reason,
                },
              }),
            ],
          })}
        />,
      );

      expect(
        within(rowsOf()[0]!).getByText(
          `Not identified. It won't be searched. ${copy.reasons[reason]}`,
        ),
      ).toBeVisible();
    },
  );

  it("shows the engine-off note above the list when Autonomous sourcing is off", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({ enabled: false })}
      />,
    );

    const note = screen.getByRole("alert");
    expect(within(note).getByText(copy.engineOff.title)).toBeVisible();
    expect(within(note).getByText(copy.engineOff.description)).toBeVisible();
    expect(screen.getByRole("table")).toBeVisible();
    expect(
      note.compareDocumentPosition(screen.getByRole("table")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows no engine-off note while it is on", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList roleId={roleId} state={full} />,
    );

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(copy.engineOff.title)).toBeNull();
  });

  it.each([
    ["none", copy.empty],
    ["off", copy.engineOff],
    ["building", copy.building],
    ["buildFailed", copy.buildFailed],
    ["noCompanies", copy.noCompanies],
  ] as const)("explains an empty list for %s", (emptyKey, text) => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [],
          cycleNumber: emptyKey === "none" ? null : 1,
          emptyKey,
          enabled: emptyKey !== "off",
        })}
      />,
    );

    expect(screen.getByText(text.title)).toBeVisible();
    expect(screen.getByText(text.description)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });

  describe("a company a Member added", () => {
    const added = (overrides: Partial<AutonomousSourcingListedCompanyView>) =>
      company({
        addedByMember: true,
        name: "Stripe Payments",
        sources: [
          { group: "member", reason: "Stripe Payments (stripe.example.test)" },
        ],
        ...overrides,
      });

    it("is marked with the words Added by a Member and the way it was added", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({
            companies: [
              added({ status: { ...noStatus, key: "awaitingLookup" } }),
            ],
          })}
        />,
      );

      const row = rowsOf()[0]!;
      expect(
        within(row).getByText(copy.groups.member, { exact: true }),
      ).toBeVisible();
      expect(
        within(row).getByText(
          "Added as Stripe Payments (stripe.example.test)",
          { exact: true },
        ),
      ).toBeVisible();
    });

    it("says it is being checked with Exa, and not that a cycle looks it up", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({
            companies: [
              added({ status: { ...noStatus, key: "awaitingLookup" } }),
            ],
          })}
        />,
      );

      const row = rowsOf()[0]!;
      expect(within(row).getByText(copy.status.checking)).toBeVisible();
      expect(within(row).queryByText(copy.status.awaitingLookup)).toBeNull();
    });

    it.each(
      Object.keys(copy.memberReasons) as (keyof typeof copy.memberReasons)[],
    )("words the not identified reason %s for the check", (reason) => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({
            companies: [
              added({
                status: {
                  ...noStatus,
                  key: "notIdentified",
                  reason: reason === "unknown" ? null : reason,
                },
              }),
            ],
          })}
        />,
      );

      expect(
        within(rowsOf()[0]!).getByText(
          `Not identified. It won't be searched. ${copy.memberReasons[reason]}`,
        ),
      ).toBeVisible();
    });

    it("reads a confirmed company like any other company that has not been searched", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({
            companies: [added({ status: { ...noStatus, key: "notSearched" } })],
          })}
        />,
      );

      expect(
        within(rowsOf()[0]!).getByText(copy.status.notSearched),
      ).toBeVisible();
    });

    it("keeps the page refreshing only while a check is pending", async () => {
      vi.useFakeTimers();
      try {
        const refreshes = async () => {
          navigation.refresh.mockReset();
          await act(async () => {
            await vi.advanceTimersByTimeAsync(5_000);
          });
          return navigation.refresh.mock.calls.length;
        };
        const pending = renderWithIntl(
          <AutonomousSourcingCompanyList
            roleId={roleId}
            state={ready({
              companies: [
                added({ status: { ...noStatus, key: "awaitingLookup" } }),
              ],
            })}
          />,
        );
        expect(await refreshes()).toBe(1);
        pending.unmount();

        // A Role Brain company still waiting for its lookup is the cycle's work.
        const mentioned = renderWithIntl(
          <AutonomousSourcingCompanyList
            roleId={roleId}
            state={ready({
              companies: [
                company({ status: { ...noStatus, key: "awaitingLookup" } }),
              ],
            })}
          />,
        );
        expect(await refreshes()).toBe(0);
        mentioned.unmount();

        const settled = renderWithIntl(
          <AutonomousSourcingCompanyList
            roleId={roleId}
            state={ready({
              companies: [
                added({
                  status: {
                    ...noStatus,
                    key: "notIdentified",
                    reason: "no_match",
                  },
                }),
              ],
            })}
          />,
        );
        expect(await refreshes()).toBe(0);
        settled.unmount();

        // A pending company that was removed since is not checked.
        renderWithIntl(
          <AutonomousSourcingCompanyList
            roleId={roleId}
            state={ready({
              companies: [
                added({
                  removed: true,
                  status: { ...noStatus, key: "removed" },
                }),
              ],
            })}
          />,
        );
        expect(await refreshes()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("offers the Add company dialog in every state the page is ready in", () => {
    for (const state of [
      full,
      ready({
        companies: [],
        cycleNumber: null,
        emptyKey: "none",
      }),
      ready({ companies: [], emptyKey: "off", enabled: false }),
    ]) {
      const view = renderWithIntl(
        <AutonomousSourcingCompanyList roleId={roleId} state={state} />,
      );
      expect(
        screen.getByRole("button", { name: copy.add.trigger }),
      ).toBeVisible();
      view.unmount();
    }
  });

  it("shows an unavailable alert and never an empty list or a table when the read failed", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={{ status: "unavailable" }}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText(copy.unavailable.title)).toBeVisible();
    expect(within(alert).getByText(copy.unavailable.description)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(copy.empty.title)).toBeNull();
    expect(screen.queryByText(copy.noCompanies.title)).toBeNull();
    expect(screen.queryByText(copy.engineOff.title)).toBeNull();
  });

  it("says when the list was cut", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({ truncated: true })}
      />,
    );

    expect(
      screen.getByText(
        "Showing the first 1 companies. More exist than this list shows.",
      ),
    ).toBeVisible();
  });

  it("gives each company one menu named for it, and no other control", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList roleId={roleId} state={full} />,
    );

    const rows = rowsOf();
    const names = ["Aurora Pay", "Borealis Bank", "Quill Data", "Dune Data"];
    rows.forEach((row, index) => {
      const buttons = within(row).getAllByRole("button");
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toHaveAccessibleName(`Actions for ${names[index]}`);
    });
    expect(within(screen.getByRole("table")).queryByRole("textbox")).toBeNull();
    expect(
      within(screen.getByRole("table")).queryByRole("checkbox"),
    ).toBeNull();
  });

  it("keeps the status region present and empty until an edit says something", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList roleId={roleId} state={full} />,
    );

    const empty = screen
      .getAllByRole("status")
      .filter((region) => region.childElementCount === 0);
    expect(empty).toHaveLength(1);
    expect(empty[0]).toBeEmptyDOMElement();
  });

  describe("the list build", () => {
    it("shows the build status and an active Refresh button", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList roleId={roleId} state={full} />,
      );

      expect(
        screen.getByRole("heading", { name: copy.build.heading }),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: copy.refresh.button }),
      ).toBeEnabled();
    });

    it("keeps the list when the build read failed and says so in an alert", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({ buildPanel: { status: "unavailable" } })}
        />,
      );

      expect(screen.getByRole("alert")).toBeVisible();
      expect(screen.getByRole("table")).toBeVisible();
    });
  });

  describe("exclusions", () => {
    const section = copy.exclusions.section;
    const excluded = company({
      excludedBy: { kind: "member_added", note: "No poaching agreement" },
      name: "Partner Co",
      status: { ...noStatus, key: "excludedByRule" },
      targetCompanyId: id(7),
    });

    it("marks a company an exclusion covers with the word Excluded and says why", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({ companies: [company(), excluded] })}
        />,
      );

      const [plain, covered] = rowsOf();
      expect(
        within(covered!).getByText(copy.badges.excluded, { exact: true }),
      ).toBeVisible();
      expect(
        within(plain!).queryByText(copy.badges.excluded, { exact: true }),
      ).toBeNull();
      expect(
        within(covered!).getByText(
          "Excluded. It won't be looked up, planned or searched. Reason: No poaching agreement",
        ),
      ).toBeVisible();
    });

    it.each([
      ["client_self", copy.exclusions.reasons.client_self],
      ["client_affiliate", copy.exclusions.reasons.client_affiliate],
      ["member_added", copy.exclusions.reasons.member_added],
      [
        "role_brain_anti_pattern",
        copy.exclusions.reasons.role_brain_anti_pattern,
      ],
    ] as const)(
      "words the reason for a company excluded as %s when no reason was given",
      (kind, reason) => {
        renderWithIntl(
          <AutonomousSourcingCompanyList
            roleId={roleId}
            state={ready({
              companies: [
                company({
                  excludedBy: { kind, note: null },
                  status: { ...noStatus, key: "excludedByRule" },
                }),
              ],
            })}
          />,
        );

        expect(
          within(rowsOf()[0]!).getByText(
            `Excluded. It won't be looked up, planned or searched. ${reason}`,
          ),
        ).toBeVisible();
      },
    );

    it("shows both words for a company that is removed and excluded", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({
            companies: [
              company({
                excludedBy: { kind: "client_self", note: null },
                removed: true,
                status: { ...noStatus, key: "removed" },
              }),
            ],
          })}
        />,
      );

      const row = rowsOf()[0]!;
      expect(
        within(row).getByText(copy.badges.removed, { exact: true }),
      ).toBeVisible();
      expect(
        within(row).getByText(copy.badges.excluded, { exact: true }),
      ).toBeVisible();
    });

    it("draws the Exclusions section after the table", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({
            exclusions: {
              exclusions: [
                {
                  createdAt: "2026-11-20T11:00:00.000Z",
                  createdByName: null,
                  displayName: "Synthetic Client",
                  domain: "client.example.test",
                  exclusionId: id(51),
                  kind: "client_self",
                  liftable: false,
                  lockVersion: 0,
                  note: null,
                },
              ],
              truncated: false,
            },
          })}
        />,
      );

      const heading = screen.getByRole("heading", { name: section.title });
      expect(heading).toBeVisible();
      expect(
        screen.getByRole("table").compareDocumentPosition(heading) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it.each([
      ["none", copy.empty],
      ["off", copy.engineOff],
      ["building", copy.building],
      ["buildFailed", copy.buildFailed],
      ["noCompanies", copy.noCompanies],
    ] as const)(
      "draws the Exclusions section when the list is empty for %s",
      (emptyKey, text) => {
        renderWithIntl(
          <AutonomousSourcingCompanyList
            roleId={roleId}
            state={ready({
              companies: [],
              cycleNumber: emptyKey === "none" ? null : 1,
              emptyKey,
              enabled: emptyKey !== "off",
            })}
          />,
        );

        expect(screen.getByText(text.title)).toBeVisible();
        expect(
          screen.getByRole("heading", { name: section.title }),
        ).toBeVisible();
        expect(
          screen.getByRole("textbox", { name: copy.exclusions.form.name }),
        ).toBeVisible();
      },
    );

    it("draws the section beside the engine-off note when the list is not empty", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={ready({ enabled: false })}
        />,
      );

      expect(screen.getByRole("alert")).toBeVisible();
      expect(
        screen.getByRole("heading", { name: section.title }),
      ).toBeVisible();
    });

    it("draws no section, only the alert, when the read failed", () => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          roleId={roleId}
          state={{ status: "unavailable" }}
        />,
      );

      expect(screen.queryByRole("heading", { name: section.title })).toBeNull();
      expect(screen.queryByText(section.none)).toBeNull();
    });
  });
});

describe("each company's approval", () => {
  const rate = (approved: number, decided: number) => ({
    approvedCount: approved,
    decidedCount: decided,
    pinnedBelowBar: false,
  });

  it("says how many decisions a company has approved, as text beside its status", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [
            company({ approval: rate(3, 8) }),
            company({
              approval: rate(0, 0),
              name: "Quill Data",
              position: 2,
              targetCompanyId: id(2),
            }),
          ],
        })}
      />,
    );

    const [first, second] = rowsOf();
    expect(within(first!).getByText("3 of 8 approved (37.5%).")).toBeVisible();
    expect(within(second!).getByText(copy.approval.none)).toBeVisible();
  });

  it("states the drop bar once above the list, with the policy's numbers", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          approvalRule: { maxApprovalPercent: 20, minDecisions: 6 },
        })}
      />,
    );

    expect(
      screen.getByText(
        "Inside a group, companies whose people you approve more often come first. A company that isn't pinned is dropped once it has 6 decisions and under 20% of them are approvals. People the AI rejected aren't counted.",
      ),
    ).toBeVisible();
  });

  it("words why a company was dropped, with the bar and its own decision count, and says how to bring it back", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [
            company({
              approval: rate(0, 12),
              status: { ...noStatus, key: "droppedLowApproval" },
            }),
          ],
        })}
      />,
    );

    const row = rowsOf()[0]!;
    expect(
      within(row).getByText(
        "Dropped: under 10% approved after 12 decisions. It won't be searched. Pin it to search it again.",
      ),
    ).toBeVisible();
    expect(within(row).queryByText(/Not identified/u)).toBeNull();
    expect(within(row).getByText("0 of 12 approved (0%).")).toBeVisible();
  });

  it("tells a pinned company below the bar that it is searched anyway", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [
            company({
              approval: {
                approvedCount: 0,
                decidedCount: 10,
                pinnedBelowBar: true,
              },
              pinned: true,
            }),
            company({
              approval: rate(0, 10),
              name: "Quill Data",
              position: 2,
              targetCompanyId: id(2),
            }),
          ],
        })}
      />,
    );

    const [pinned, other] = rowsOf();
    expect(
      within(pinned!).getByText(copy.approval.pinnedBelowBar),
    ).toBeVisible();
    expect(within(other!).queryByText(copy.approval.pinnedBelowBar)).toBeNull();
  });
});

describe("the market signals of a listed company", () => {
  const summary = {
    liveSignalCount: 2,
    score: 30,
    scoreState: "current",
    scoredOn: "2026-11-23",
    signals: [
      {
        functionKey: null,
        kind: "layoffs",
        occurredOn: "2026-11-13",
        signalId: id(101),
        source: {
          publisher: "news.example.test",
          type: "news",
          url: "https://news.example.test/story-1",
        },
        strength: "high",
      },
      {
        basis: "funding_history",
        functionKey: null,
        kind: "stalled_funding",
        occurredOn: "2026-10-01",
        signalId: id(102),
        source: { basis: "funding_history", type: "data" },
        strength: "medium",
      },
    ],
    signalsTruncated: false,
  } as const;
  const matched = {
    marketCompanyId: id(901),
    status: "matched",
    summary,
  } as const;

  it("counts the signals on a closed disclosure and shows no score until it is opened", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({ companies: [company({ market: matched })] })}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: market.target.trigger.replace("{count, number}", "2"),
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(trigger.textContent).not.toMatch(/30/u);

    act(() => trigger.click());

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Openness score 30")).toBeVisible();
    const list = screen.getByRole("list", {
      name: market.summary.signalsLabel,
    });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map(
          (item) =>
            within(item).getByText(/Layoffs|Funding has stalled/u).textContent,
        ),
    ).toEqual(["Layoffs", "Funding has stalled"]);
    expect(
      screen.getByRole("link", {
        name: "Read on news.example.test (opens in a new tab)",
      }),
    ).toHaveAttribute("href", "https://news.example.test/story-1");
  });

  it("says in plain text that a company no market company matches is not tracked, with no disclosure", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [company({ market: { status: "untracked" } })],
        })}
      />,
    );

    expect(screen.getByText(market.target.untracked)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Market signals/u }),
    ).toBeNull();
  });

  it("says in plain text that a tracked company has no live signal, with no disclosure", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [
            company({
              market: {
                ...matched,
                summary: {
                  ...summary,
                  liveSignalCount: 0,
                  score: null,
                  signals: [],
                },
              },
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText(market.target.noLive)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Market signals/u }),
    ).toBeNull();
  });

  it("opens a stale company's signals under the day of its last score, with no number", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [
            company({
              market: {
                ...matched,
                summary: {
                  ...summary,
                  score: null,
                  scoreState: "stale",
                  scoredOn: "2026-11-20",
                },
              },
            }),
          ],
        })}
      />,
    );

    act(() =>
      screen
        .getByRole("button", {
          name: market.target.trigger.replace("{count, number}", "2"),
        })
        .click(),
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(
      screen.getByRole("list", { name: "Last known signals, Nov 20, 2026" }),
    ).toBeVisible();
  });

  it("says once that the signals could not be loaded, keeps every row and draws no score", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        roleId={roleId}
        state={ready({
          companies: [company({ market: { status: "unavailable" } })],
          marketAvailable: false,
        })}
      />,
    );

    expect(screen.getByText(market.target.unavailableTitle)).toBeVisible();
    expect(
      screen.getByText(market.target.unavailableDescription),
    ).toBeVisible();
    expect(rowsOf()).toHaveLength(1);
    expect(screen.queryByText(market.target.untracked)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Market signals/u }),
    ).toBeNull();
  });

  it("does not warn about the market when the signals were read", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList roleId={roleId} state={ready()} />,
    );

    expect(screen.queryByText(market.target.unavailableTitle)).toBeNull();
  });
});
