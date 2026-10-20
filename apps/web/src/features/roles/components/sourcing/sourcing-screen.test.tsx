import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import { renderWithIntl } from "@/test/render-with-intl";
import { soleThreadView, soleThreadViewId } from "@/test/sourcing-thread-view";

const { cardStub, pollerProps, stub } = vi.hoisted(() => ({
  pollerProps: [] as Record<string, unknown>[],
  stub: (name: string) =>
    function Stub() {
      return <p>{name}</p>;
    },
  // A card that renders the footer it is handed, as the real cards do.
  cardStub: (name: string) =>
    function CardStub({ footer }: { footer?: ReactNode }) {
      return (
        <div>
          <p>{name}</p>
          {footer}
        </div>
      );
    },
}));

vi.mock("./sourcing-chat-selector", () => ({
  SourcingChatSelector: stub("chat selector"),
}));
vi.mock("./sourcing-chat", () => ({ SourcingChat: stub("chat") }));
vi.mock("./sourcing-checklist", () => ({
  SourcingChecklist: cardStub("checklist"),
}));
vi.mock("./sourcing-strategy", () => ({
  SourcingStrategy: cardStub("strategy"),
}));
vi.mock("./sourcing-action-footer", () => ({
  SourcingActionFooter: function Footer({
    archived,
    reviewCount,
  }: {
    archived: boolean;
    reviewCount: number;
  }) {
    return <p>{`footer:${reviewCount}:${archived ? "archived" : "open"}`}</p>;
  },
}));
vi.mock("./sourcing-unavailable-card", () => ({
  SourcingUnavailableCard: stub("unavailable"),
}));
vi.mock("./sourcing-status-poller", () => ({
  SourcingStatusPoller: function Poller({
    children,
    ...props
  }: {
    children: ReactNode;
  } & Record<string, unknown>) {
    pollerProps.push(props);
    return <div data-testid="poller">{children}</div>;
  },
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
      analysis: null,
      analyzeBlockedReason: "empty_strategy",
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
  extra: Partial<Parameters<typeof SourcingScreen>[0]> = {},
) {
  return renderWithIntl(
    <SourcingScreen
      roleTitle="Founding Go-To-Market Hire"
      activation={{ status: "unavailable" }}
      archived={false}
      calibrationSection={step === "review" ? <p>calibration</p> : null}
      data={data}
      {...extra}
      pinStep={false}
      reviewCount={2}
      resultsSection={step === "review" ? <p>results</p> : null}
      step={step}
    />,
  );
}

describe("SourcingScreen", () => {
  beforeEach(() => {
    pollerProps.length = 0;
  });

  it("mounts one status poller around the chat selector and the step switch", () => {
    renderScreen("setup");

    const poller = screen.getByTestId("poller");
    expect(pollerProps).toHaveLength(1);
    expect(poller).toContainElement(screen.getByText("chat selector"));
    expect(poller).toContainElement(screen.getByText("shell:setup"));
    expect(pollerProps[0]).toEqual({
      activeImport: null,
      activeRun: null,
      currentVersionId: null,
      otherChatBusy: false,
      roleId,
      runActive: false,
      threadId: soleThreadViewId,
      turn: null,
    });
  });

  it("tells the poller about the import in flight", () => {
    const activeImport = {
      id: "99999999-9999-4999-8999-999999999999",
      status: "running",
    };
    renderScreen("review", ready(true), { activeImport });

    expect(pollerProps[0]).toMatchObject({ activeImport });
  });

  it("places the Imports section between the results and Calibration on Review", () => {
    renderScreen("review", ready(true), {
      importsSection: <p>imports</p>,
    });

    const order = ["results", "imports", "calibration"].map((text) =>
      screen.getByText(text),
    );
    expect(
      order[0]!.compareDocumentPosition(order[1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      order[1]!.compareDocumentPosition(order[2]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("draws no Imports section on Set up", () => {
    renderScreen("setup", ready(true), { importsSection: <p>imports</p> });

    expect(screen.queryByText("imports")).not.toBeInTheDocument();
  });

  it("tells the poller what the render shows in flight", () => {
    const base = ready(true);
    if (base.status !== "ready") throw new Error("fixture");
    const otherId = "88888888-8888-4888-8888-888888888888";
    const thread = (overrides: Record<string, unknown>) => ({
      ...soleThreadView.threads[0],
      ...overrides,
    });
    renderWithIntl(
      <SourcingScreen
        roleTitle="Founding Go-To-Market Hire"
        activation={{ status: "unavailable" }}
        archived={false}
        calibrationSection={null}
        data={{
          status: "ready",
          view: {
            ...base.view,
            activeRun: {
              ownedByViewedThread: true,
              runId: "99999999-0000-4000-8000-000000000001",
              runNumber: 3,
              status: "running",
              strategyId: soleThreadViewId,
              threadNumber: 1,
              threadTitle: null,
            },
            currentVersionId: "99999999-0000-4000-8000-000000000002",
            hasActiveTurn: true,
            runActive: true,
            threads: [
              thread({ hasActiveTurn: true }),
              thread({ hasActiveTurn: true, id: otherId, threadNumber: 2 }),
            ],
            turns: [
              {
                id: "99999999-0000-4000-8000-000000000003",
                isActive: true,
                progressDetail: "ramp",
                progressLabel: "looking_up",
                status: "processing",
              },
              { id: "older", isActive: false, status: "succeeded" },
            ],
          } as unknown as typeof base.view,
        }}
        pinStep={false}
        reviewCount={0}
        resultsSection={null}
        step="setup"
      />,
    );

    expect(pollerProps[0]).toMatchObject({
      activeRun: {
        id: "99999999-0000-4000-8000-000000000001",
        status: "running",
      },
      currentVersionId: "99999999-0000-4000-8000-000000000002",
      otherChatBusy: true,
      runActive: true,
      turn: {
        id: "99999999-0000-4000-8000-000000000003",
        progressDetail: "ramp",
        progressLabel: "looking_up",
        status: "processing",
      },
    });
  });

  it("does not count an archived chat's turn as another chat being busy", () => {
    const base = ready(true);
    if (base.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <SourcingScreen
        roleTitle="Founding Go-To-Market Hire"
        activation={{ status: "unavailable" }}
        archived={false}
        calibrationSection={null}
        data={{
          status: "ready",
          view: {
            ...base.view,
            threads: [
              soleThreadView.threads[0],
              {
                ...soleThreadView.threads[0],
                archivedAt: "2026-09-18T00:00:00.000Z",
                hasActiveTurn: true,
                id: "88888888-8888-4888-8888-888888888888",
                threadNumber: 2,
              },
            ],
          } as typeof base.view,
        }}
        pinStep={false}
        reviewCount={0}
        resultsSection={null}
        step="setup"
      />,
    );

    expect(pollerProps[0]).toMatchObject({ otherChatBusy: false });
  });

  it("shows the chat selector and the setup cards, and no results, on Set up", () => {
    renderScreen("setup");

    expect(screen.getByText("shell:setup")).toBeVisible();
    for (const name of [
      "chat selector",
      "chat",
      "checklist",
      "footer:2:open",
    ]) {
      expect(screen.getByText(name)).toBeVisible();
    }
    expect(screen.queryByText("results")).toBeNull();
    expect(screen.queryByText("calibration")).toBeNull();
  });

  it("hands the footer to the checklist card, with the review count", () => {
    renderScreen("setup");

    const checklist = screen.getByText("checklist").parentElement!;
    expect(checklist).toContainElement(screen.getByText("footer:2:open"));
  });

  it("shows the strategy card in place of the checklist for a legacy strategy", () => {
    renderScreen("setup", ready(false));

    expect(screen.getByText("strategy")).toBeVisible();
    expect(screen.queryByText("checklist")).toBeNull();
    expect(screen.getByText("strategy").parentElement).toContainElement(
      screen.getByText("footer:2:open"),
    );
  });

  it("shows the chat selector and the results, and no setup cards, on Review", () => {
    renderScreen("review");

    expect(screen.getByText("shell:review")).toBeVisible();
    expect(screen.getByText("chat selector")).toBeVisible();
    expect(screen.getByText("results")).toBeVisible();
    for (const name of ["chat", "checklist", "strategy", "footer:2:open"]) {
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
