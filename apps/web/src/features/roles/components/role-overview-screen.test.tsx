import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { projectRoleReadiness } from "@provena/domain";

import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("@/features/roles/role-brain/transcript-actions", () => ({
  pasteRoleTranscriptAction: vi.fn(),
  uploadRoleTranscriptAction: vi.fn(),
}));
vi.mock("@/features/roles/role-brain/generation-actions", () => ({
  requestRoleBrainGenerationAction: vi.fn(),
}));
vi.mock("@/features/roles/role-brain/diff-actions", () => ({
  applyRoleBrainDiffAction: vi.fn(),
  decideRoleBrainDiffAction: vi.fn(),
  requestRoleBrainDiffAction: vi.fn(),
  retryRoleBrainDiffAction: vi.fn(),
}));
vi.mock("@/features/roles/role-brain/review-actions", () => ({
  approveRoleBrainAction: vi.fn(),
  editRoleBrainAction: vi.fn(),
}));

import { RoleOverviewScreen } from "./role-overview-screen";

const unavailable = Object.freeze({ availability: "unavailable" as const });

function renderOverview(readiness: ReturnType<typeof projectRoleReadiness>) {
  return renderWithIntl(
    <RoleOverviewScreen
      companyName="Acme"
      companySlug="acme"
      detailsAvailability="unavailable"
      readiness={readiness}
    />,
  );
}

describe("RoleOverviewScreen publish checklist", () => {
  it("shows a generated Company Brain independently of deferred Role details", () => {
    renderWithIntl(
      <RoleOverviewScreen
        companyBrainAvailability="available"
        companyName="Acme"
        companySlug="acme"
        detailsAvailability="unavailable"
        readiness={projectRoleReadiness({
          brainApproval: unavailable,
          jobDescription: unavailable,
          slackChannel: unavailable,
          warmedInbox: unavailable,
        })}
      />,
    );

    expect(screen.getByText("Ready", { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Company research, positioning, competitors, and reusable candidate sell-points.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "Company Brain status is not available for this role.",
      ),
    ).not.toBeInTheDocument();
  });

  it("renders the exact ordered checklist with distinct accessible states", () => {
    renderOverview(
      projectRoleReadiness({
        brainApproval: unavailable,
        jobDescription: { availability: "available", met: true },
        slackChannel: { availability: "available", met: false },
        warmedInbox: unavailable,
      }),
    );

    const checklist = screen.getByRole("region", {
      name: "Publish checklist",
    });
    expect(checklist).toHaveAccessibleDescription(
      "Complete every prerequisite before candidates enter outreach.",
    );
    const items = within(
      within(checklist).getByRole("list", { name: "Publish prerequisites" }),
    ).getAllByRole("listitem");

    expect(items).toHaveLength(3);
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([
      "Job description: Complete",
      "Slack channel: Incomplete",
      "Warmed mailbox: Unavailable",
    ]);
    expect(items[0]).toHaveAccessibleName("Job description: Complete");
    expect(items[1]).toHaveAccessibleName("Slack channel: Incomplete");
    expect(items[2]).toHaveAccessibleName("Warmed mailbox: Unavailable");
    expect(within(items[0]!).getByText("Complete")).toHaveClass("text-success");
    expect(within(items[1]!).getByText("Incomplete")).toHaveClass(
      "text-warning",
    );
    expect(within(items[2]!).getByText("Unavailable")).toHaveClass(
      "bg-secondary",
      "text-secondary-foreground",
    );
    expect(items[0]!.querySelector("svg")).toHaveClass("text-success");
    expect(items[1]!.querySelector("svg")).toHaveClass("text-warning");
    expect(items[2]!.querySelector("svg")).toHaveClass("text-muted-foreground");
    expect(screen.queryByText("Role Brain approved")).not.toBeInTheDocument();
  });

  it("keeps unavailable dependencies neutral and exposes no fake fix action", () => {
    renderOverview(
      projectRoleReadiness({
        brainApproval: unavailable,
        jobDescription: unavailable,
        slackChannel: unavailable,
        warmedInbox: unavailable,
      }),
    );

    const checklist = screen.getByRole("region", {
      name: "Publish checklist",
    });
    const list = within(checklist).getByRole("list", {
      name: "Publish prerequisites",
    });
    const items = within(list).getAllByRole("listitem");

    expect(items).toHaveLength(3);
    expect(within(list).getAllByText("Unavailable")).toHaveLength(3);
    for (const item of items) {
      expect(within(item).getByText("Unavailable")).toHaveClass(
        "bg-secondary",
        "text-secondary-foreground",
      );
      expect(item.querySelector("svg")).toHaveClass("text-muted-foreground");
      expect(item.querySelector("svg")).not.toHaveClass("text-success");
      expect(item.querySelector("svg")).not.toHaveClass("text-warning");
    }
    expect(within(checklist).queryByRole("button")).not.toBeInTheDocument();
    expect(within(checklist).queryByRole("link")).not.toBeInTheDocument();
  });
});
