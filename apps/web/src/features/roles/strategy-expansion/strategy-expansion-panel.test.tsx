import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./strategy-expansion-actions", () => ({
  confirmStrategyExpansionAction: vi.fn(),
  rejectStrategyExpansionAction: vi.fn(),
  requestStrategyExpansionAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";
import type { StrategyContentV2 } from "@provena/domain";

import { StrategyExpansionPanel } from "./strategy-expansion-panel";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const base: StrategyContentV2 = {
  criteria: {
    items: [
      {
        description: "Has led developer platform work.",
        effect: "positive" as const,
        hardConstraintFilterIds: [],
        id: "platform",
        label: "Platform leadership",
        magnitude: 3 as const,
        ordinal: 0,
        weightLabel: "high" as const,
      },
    ],
    schemaVersion: 1 as const,
  },
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          field: "current_title" as const,
          id: "title",
          kind: "text" as const,
          match: "phrase" as const,
          polarity: "include" as const,
          value: "VP Engineering",
        },
      ],
      id: "root",
      kind: "all" as const,
    },
    schemaVersion: 2 as const,
  },
};

describe("StrategyExpansionPanel", () => {
  it("explains sparse evidence instead of offering automatic relaxation", () => {
    renderWithIntl(
      <StrategyExpansionPanel
        actionIdempotencyKeys={{}}
        requestIdempotencyKey={id(1)}
        roleId={id(2)}
        workspace={{
          currentStrategyVersionId: id(3),
          eligible: false,
          latestCompletion: {
            completionRevisionId: id(4),
            countsChecksum: "a".repeat(64),
            medianEvidenceCoverage: 0.49,
            qualifiedCount: 19,
            sourcingRunId: id(5),
          },
          proposals: [],
          reason: "coverage_below_minimum",
          schemaVersion: 1,
          strategyRootLockVersion: 7,
        }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Expand a thin sourcing run" }),
    ).toBeVisible();
    expect(screen.getByText(/Evidence is too sparse/iu)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Propose expansion" }),
    ).not.toBeInTheDocument();
  });

  it("shows the full base/after-state and acknowledgement for a firm change", () => {
    const firmConstraint = {
      field: "current_title" as const,
      id: "title",
      kind: "text" as const,
      match: "phrase" as const,
      polarity: "include" as const,
      value: "VP Engineering",
    };
    const after: StrategyContentV2 = {
      ...base,
      filters: {
        ...base.filters,
        hardConstraints: [firmConstraint],
      },
    };
    renderWithIntl(
      <StrategyExpansionPanel
        actionIdempotencyKeys={{ [id(6)]: id(7) }}
        requestIdempotencyKey={id(1)}
        roleId={id(2)}
        workspace={{
          currentStrategyVersionId: id(3),
          eligible: true,
          latestCompletion: {
            completionRevisionId: id(4),
            countsChecksum: "a".repeat(64),
            medianEvidenceCoverage: 0.8,
            qualifiedCount: 19,
            sourcingRunId: id(5),
          },
          proposals: [
            {
              afterState: after,
              baseState: base,
              baseStrategyVersionId: id(3),
              changedBlocks: ["filters"],
              completionRevisionId: id(4),
              countsChecksum: "a".repeat(64),
              createdAt: "2026-09-09T12:00:00.000Z",
              explanation: "Broaden one reviewed title route.",
              firmConstraintWarning: true,
              outcome: "proposed_change",
              proposalChecksum: "b".repeat(64),
              proposalId: id(6),
              qualifiedCount: 19,
              resultStrategyVersionId: null,
              status: "pending",
              warnings: [
                {
                  code: "firm_constraint_changed",
                  message: "This changes a firm constraint.",
                  requiresAcknowledgement: true,
                },
              ],
            },
          ],
          reason: "ready",
          schemaVersion: 1,
          strategyRootLockVersion: 7,
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Review proposed expansion" }),
    );
    expect(screen.getByText("Before")).toBeVisible();
    expect(
      (screen.getByLabelText("After (editable JSON)") as HTMLTextAreaElement)
        .value,
    ).toContain("Engineering");
    expect(
      screen.getByText(/I acknowledge that this proposal changes a firm/iu),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Apply as unapproved Strategy" }),
    ).toBeVisible();
  });

  it("does not let evidence-limited history hide a newer eligible request", () => {
    renderWithIntl(
      <StrategyExpansionPanel
        actionIdempotencyKeys={{}}
        requestIdempotencyKey={id(1)}
        roleId={id(2)}
        workspace={{
          currentStrategyVersionId: id(3),
          eligible: true,
          latestCompletion: {
            completionRevisionId: id(4),
            countsChecksum: "b".repeat(64),
            medianEvidenceCoverage: 0.8,
            qualifiedCount: 19,
            sourcingRunId: id(5),
          },
          proposals: [
            {
              afterState: null,
              baseState: base,
              baseStrategyVersionId: id(3),
              changedBlocks: [],
              completionRevisionId: id(8),
              countsChecksum: "a".repeat(64),
              createdAt: "2026-09-08T12:00:00.000Z",
              explanation: "Evidence was too sparse for automatic expansion.",
              firmConstraintWarning: false,
              outcome: "evidence_limited",
              proposalChecksum: null,
              proposalId: id(9),
              qualifiedCount: 19,
              resultStrategyVersionId: null,
              status: "evidence_limited",
              warnings: [],
            },
          ],
          reason: "ready",
          schemaVersion: 1,
          strategyRootLockVersion: 7,
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Propose expansion" }),
    ).toBeEnabled();
  });
});

it("shows the exact replacement reservation and only the stored failed-attempt identity", () => {
  renderWithIntl(
    <StrategyExpansionPanel
      roleId={id(2)}
      requestIdempotencyKey={id(1)}
      actionIdempotencyKeys={{}}
      workspace={{
        schemaVersion: 1,
        currentStrategyVersionId: id(3),
        strategyRootLockVersion: 7,
        eligible: true,
        reason: "ready",
        latestCompletion: {
          completionRevisionId: id(4),
          countsChecksum: "a".repeat(64),
          medianEvidenceCoverage: 0.8,
          qualifiedCount: 19,
          sourcingRunId: id(5),
        },
        proposals: [
          {
            proposalId: id(6),
            baseStrategyVersionId: id(3),
            completionRevisionId: id(4),
            countsChecksum: "a".repeat(64),
            afterState: null,
            baseState: base,
            changedBlocks: [],
            createdAt: "2026-09-09T12:00:00.000Z",
            explanation: "The proposal could not finish.",
            firmConstraintWarning: false,
            outcome: "generation_failed",
            proposalChecksum: null,
            qualifiedCount: 19,
            resultStrategyVersionId: null,
            status: "failed",
            warnings: [],
            retry: {
              proposalId: id(6),
              aiRunId: id(7),
              generation: 1,
              reservationMilliUsd: 40,
            },
          },
        ],
      }}
    />,
  );
  expect(screen.getByText(/adds up to US\$0\.040/)).toBeVisible();
  const button = screen.getByRole("button", {
    name: "Authorize one replacement proposal",
  });
  const form = button.closest("form");
  expect(form).not.toBeNull();
  expect(new FormData(form!).get("retryAiRunId")).toBe(id(7));
  expect(new FormData(form!).get("retryReservationMilliUsd")).toBe("40");
  expect(
    screen.queryByRole("button", { name: "Propose expansion" }),
  ).not.toBeInTheDocument();
});
