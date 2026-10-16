import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createRoleDraftAction: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => Object.freeze({ push: mocks.push }),
}));
vi.mock("@/features/roles/role-intake-actions", () => ({
  createRoleDraftAction: mocks.createRoleDraftAction,
}));

import { renderWithIntl } from "@/test/render-with-intl";

import type { RolesPageState } from "../roles-page-data";
import { RolesScreen } from "./roles-screen";

const roleId = "00000000-0000-4000-8000-000000000301";

function readyState(
  overrides: Partial<Extract<RolesPageState, { status: "ready" }>["view"]> = {},
): Extract<RolesPageState, { status: "ready" }> {
  return {
    status: "ready",
    view: {
      companyOptions: [
        {
          companyId: "00000000-0000-4000-8000-000000000401",
          logoVersion: null,
          name: "Acme",
          primaryDomain: "acme.example",
          slug: "acme",
        },
      ],
      counts: { active: 2, archived: 4, draft: 1 },
      filter: "active",
      rows: [
        {
          activity: {
            availability: "available",
            contactedCount: 0,
            inSequenceCount: 0,
          },
          assigneeLabel: null,
          company: { name: "Acme", slug: "acme" },
          health: {
            approvalSignal: "behind_target",
            approvedThisWeek: 1,
            oldestPendingBusinessDays: 3,
            pendingCount: 2,
            pendingSignal: "overdue",
            totalSubmitted: 8,
            weeklyTarget: 3,
          },
          roleId,
          status: "paused",
          title: "Account Executive",
        },
      ],
      ...overrides,
    },
  };
}

describe("RolesScreen", () => {
  beforeEach(() => {
    mocks.createRoleDraftAction
      .mockReset()
      .mockResolvedValue({ status: "idle" });
    mocks.push.mockReset();
  });

  it("renders persisted counts, health instructions, paused state, and real zero activity", () => {
    renderWithIntl(<RolesScreen state={readyState()} />);

    const activeTab = screen.getByRole("tab", { name: "Active 2" });
    const draftTab = screen.getByRole("tab", { name: "Draft 1" });
    expect(activeTab).toHaveAttribute("href", "/roles");
    expect(draftTab).toHaveAttribute("href", "/roles?status=draft");
    expect(screen.getByRole("tab", { name: "Archived 4" })).toHaveAttribute(
      "href",
      "/roles?status=archived",
    );
    const tabClick = vi.fn((event: Event) => event.preventDefault());
    draftTab.addEventListener("click", tabClick, { once: true });
    fireEvent.keyDown(draftTab, { key: " " });
    expect(tabClick).toHaveBeenCalledOnce();
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.getByText("Unassigned")).toBeInTheDocument();
    expect(screen.getByText("1 / 3 approved this week")).toBeInTheDocument();
    expect(screen.getByText("Push more candidates.")).toBeInTheDocument();
    expect(screen.getByText("8 submitted total")).toBeInTheDocument();
    expect(
      screen.getByText("Compare with approvals for a client bottleneck."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2 pending · oldest 3 business days"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Client follow-up is due — chase the client."),
    ).toBeInTheDocument();
    expect(screen.getByText("0 / 0")).toBeInTheDocument();
  });

  it("distinguishes unavailable activity and each non-overdue health instruction", () => {
    const firstRow = readyState().view.rows[0];
    if (firstRow === undefined) throw new Error("test fixture is missing");
    renderWithIntl(
      <RolesScreen
        state={readyState({
          rows: [
            {
              ...firstRow,
              activity: { availability: "unavailable" },
              health: {
                ...firstRow.health,
                approvalSignal: "on_target",
                approvedThisWeek: 3,
                oldestPendingBusinessDays: null,
                pendingCount: 0,
                pendingSignal: "none",
              },
            },
          ],
        })}
      />,
    );

    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.queryByText("0 / 0")).not.toBeInTheDocument();
    expect(screen.getByText("Weekly target met.")).toBeInTheDocument();
    expect(screen.getByText("None pending")).toBeInTheDocument();
    expect(screen.getByText("No client follow-up needed.")).toBeInTheDocument();
  });

  it.each([
    ["active", "No active roles"],
    ["draft", "No draft roles"],
    ["archived", "No archived roles"],
  ] as const)("renders the %s empty state", (filter, title) => {
    renderWithIntl(<RolesScreen state={readyState({ filter, rows: [] })} />);
    expect(screen.getAllByText(title)).toHaveLength(2);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it.each([
    [
      "active",
      "Active roles",
      "Active and paused roles with their current delivery health.",
    ],
    ["draft", "Draft roles", "Roles being prepared before they become active."],
    [
      "archived",
      "Archived roles",
      "Filled or cancelled roles retained as history.",
    ],
  ] as const)(
    "labels the %s table with lifecycle-specific copy",
    (filter, title, description) => {
      renderWithIntl(<RolesScreen state={readyState({ filter })} />);

      expect(
        screen.getByRole("table", { name: title }),
      ).toHaveAccessibleDescription(description);
      expect(screen.getByRole("region", { name: title })).toHaveAttribute(
        "tabindex",
        "0",
      );
    },
  );

  it("keeps Role creation available after a successful empty Company load", () => {
    renderWithIntl(
      <RolesScreen state={readyState({ companyOptions: [], rows: [] })} />,
    );

    expect(screen.getByRole("button", { name: "New Role" })).toBeVisible();
  });

  it("navigates from row background while preserving native nested links", () => {
    renderWithIntl(<RolesScreen state={readyState()} />);
    const roleLink = screen.getByRole("link", { name: "Account Executive" });
    const companyLink = screen.getByRole("link", { name: "Acme" });
    const row = roleLink.closest("tr");
    if (row === null) throw new Error("Role link is not inside a row");

    fireEvent.click(row.querySelector("td:nth-child(3)")!);
    expect(mocks.push).toHaveBeenCalledWith(`/roles/${roleId}`);

    mocks.push.mockClear();
    roleLink.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    companyLink.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    fireEvent.click(roleLink);
    fireEvent.click(companyLink);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(roleLink).toHaveAttribute("href", `/roles/${roleId}`);
    expect(companyLink).toHaveAttribute("href", "/companies/acme");
  });

  it("renders a failure as an alert rather than an empty register or zeroes", () => {
    renderWithIntl(<RolesScreen state={{ status: "unavailable" }} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Roles are temporarily unavailable",
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("Active 0")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "New Role" }),
    ).not.toBeInTheDocument();
  });
});
