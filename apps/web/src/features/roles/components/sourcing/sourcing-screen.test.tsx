import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import { renderWithIntl } from "@/test/render-with-intl";
import { soleThreadView } from "@/test/sourcing-thread-view";

const { stub } = vi.hoisted(() => ({
  stub: (name: string) =>
    function Stub() {
      return <p>{name}</p>;
    },
}));

vi.mock("./sourcing-threads", () => ({ SourcingThreads: stub("threads") }));
vi.mock("./sourcing-chat", () => ({ SourcingChat: stub("chat") }));
vi.mock("./sourcing-checklist", () => ({
  SourcingChecklist: stub("checklist"),
}));
vi.mock("./sourcing-strategy", () => ({ SourcingStrategy: stub("strategy") }));
vi.mock("./sourcing-controls", () => ({ SourcingControls: stub("controls") }));
vi.mock("./sourcing-unavailable-card", () => ({
  SourcingUnavailableCard: stub("unavailable"),
}));
vi.mock("./sourcing-workspace-shell", () => ({
  SourcingWorkspaceShell: function Shell({
    children,
    step,
  }: {
    children: ReactNode;
    step: string;
  }) {
    return (
      <div>
        <p>{`shell:${step}`}</p>
        {children}
      </div>
    );
  },
}));

import { SourcingScreen } from "./sourcing-screen";

const roleId = "11111111-1111-4111-8111-111111111111";

function ready(isChecklist: boolean): SourcingWorkspaceData {
  return {
    status: "ready",
    view: {
      ...soleThreadView,
      approval: { kind: "unavailable" },
      approveBlockedReason: "empty_strategy",
      brainApproved: true,
      checklistDefinitions: [],
      checklistRequirements: [],
      currentVersionId: null,
      filterGroups: [],
      hasActiveTurn: false,
      hasStrategy: false,
      isChecklist,
      latestEstimate: null,
      latestRun: null,
      lockVersion: null,
      ranking: [],
      roleId,
      runActive: false,
      runBlockedReason: "not_approved",
      sort: "stable",
      turns: [],
      undoBlockedReason: null,
      versionMeta: null,
    },
  };
}

function renderScreen(
  step: "setup" | "review",
  data: SourcingWorkspaceData = ready(true),
) {
  return renderWithIntl(
    <SourcingScreen
      activation={{ status: "unavailable" }}
      archived={false}
      calibrationSection={step === "review" ? <p>calibration</p> : null}
      data={data}
      pinStep={false}
      reviewCount={2}
      reviewRuns={<p>review runs</p>}
      resultsSection={step === "review" ? <p>results</p> : null}
      step={step}
    />,
  );
}

describe("SourcingScreen", () => {
  it("shows the chat strip and the setup cards, and no results, on Set up", () => {
    renderScreen("setup");

    expect(screen.getByText("shell:setup")).toBeVisible();
    for (const name of ["threads", "chat", "checklist", "controls"]) {
      expect(screen.getByText(name)).toBeVisible();
    }
    expect(screen.queryByText("review runs")).toBeNull();
    expect(screen.queryByText("results")).toBeNull();
    expect(screen.queryByText("calibration")).toBeNull();
  });

  it("shows the strategy card in place of the checklist for a legacy strategy", () => {
    renderScreen("setup", ready(false));

    expect(screen.getByText("strategy")).toBeVisible();
    expect(screen.queryByText("checklist")).toBeNull();
  });

  it("shows the chat strip, the unfinished reviews and the results, and no setup cards, on Review", () => {
    renderScreen("review");

    expect(screen.getByText("shell:review")).toBeVisible();
    expect(screen.getByText("threads")).toBeVisible();
    expect(screen.getByText("review runs")).toBeVisible();
    expect(screen.getByText("results")).toBeVisible();
    for (const name of ["chat", "checklist", "strategy", "controls"]) {
      expect(screen.queryByText(name)).toBeNull();
    }
  });

  it("shows the Calibration card under the results on Review", () => {
    renderScreen("review");

    const results = screen.getByText("results");
    const calibration = screen.getByText("calibration");
    expect(
      results.compareDocumentPosition(calibration) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows only the unavailable card when the strategy cannot be read", () => {
    renderScreen("review", { status: "unavailable" });

    expect(screen.getByText("unavailable")).toBeVisible();
    expect(screen.queryByText(/^shell:/u)).toBeNull();
    expect(screen.queryByText("results")).toBeNull();
    expect(screen.queryByText("calibration")).toBeNull();
  });
});
