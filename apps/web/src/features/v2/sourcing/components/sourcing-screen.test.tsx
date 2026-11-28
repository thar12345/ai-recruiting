import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { V2ShellProvider } from "@/features/v2/shell/v2-shell-provider";

import { sourcingViews } from "../../sample-data/sourcing";
import type { SourcingFocus, SourcingPreviewState } from "../sourcing-focus";
import { SourcingScreen } from "./sourcing-screen";

const copy = englishMessages.V2.Sourcing;
const pauseCopy = englishMessages.Product.AutonomousSourcing.role.pause;

function renderScreen(
  props: {
    focus?: SourcingFocus;
    previewState?: SourcingPreviewState | null;
    view?: (typeof sourcingViews)[number];
  } = {},
) {
  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <SourcingScreen
        initialFocus={props.focus ?? { companyId: "string", roleId: "fe" }}
        initialView={props.view ?? "queue"}
        previewState={props.previewState ?? null}
      />
    </V2ShellProvider>,
  );
}

function tab(view: (typeof sourcingViews)[number]) {
  return screen.getByRole("button", {
    name: new RegExp(`^${copy.views[view]}`, "u"),
  });
}

async function settle(ms = 700) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("SourcingScreen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    history.replaceState(null, "", "/");
  });

  it("opens String's Founding Engineer with its summary and review queue", () => {
    renderScreen();

    expect(
      screen.getByRole("button", { name: "Founding Engineer" }),
    ).toHaveAttribute("aria-pressed", "true");
    const summary = screen.getByRole("group", { name: copy.summary.label });
    expect(summary).toHaveTextContent("3 · reviewing");
    expect(summary).toHaveTextContent("6 of 10");
    expect(summary).toHaveTextContent("$212 of $500");
    expect(summary).toHaveTextContent("When 80% of cycle 3 is reviewed");
    expect(screen.getAllByRole("article")).toHaveLength(4);
    expect(tab("queue")).toHaveAttribute("aria-pressed", "true");
  });

  it("counts what is in each view on its tab", () => {
    renderScreen();

    expect(tab("queue")).toHaveAccessibleName("Review queue 4");
    expect(tab("personas")).toHaveAccessibleName("Personas 3");
    expect(tab("targets")).toHaveAccessibleName("Target companies 7");
    expect(tab("cycles")).toHaveAccessibleName("Cycles 3");
    expect(tab("learnings")).toHaveAccessibleName("Learnings 4");
    expect(tab("settings")).toHaveAccessibleName(copy.views.settings);
  });

  it("picks the company's first role when the company changes", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Northwind" }));

    expect(
      screen.getByRole("button", { name: "Senior Account Executive" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });

  it("asks for a role when there is no company or role, and for nothing at Harbor", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "All companies" }));

    expect(screen.getByText(copy.focus.pickRole.title)).toBeVisible();
    expect(screen.queryByRole("group", { name: copy.views.label })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Harbor" }));

    expect(
      screen.getByText(englishMessages.V2.Kit.focusChips.noRoles),
    ).toBeVisible();
    expect(screen.queryByText(copy.focus.pickRole.title)).toBeNull();
    expect(screen.queryByRole("group", { name: copy.views.label })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Lumen" }));

    expect(screen.getByRole("heading", { name: "Jonas Weber" })).toBeVisible();
  });

  it("asks for a role when All roles is chosen inside a company", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "All roles" }));

    expect(screen.getByText(copy.focus.pickRole.title)).toBeVisible();
  });

  it("keeps the address in step with the focus and the view", () => {
    renderScreen({ view: "cycles" });

    expect(location.search).toBe("?company=string&role=fe&view=cycles");

    fireEvent.click(tab("targets"));
    expect(location.search).toBe("?company=string&role=fe&view=targets");

    fireEvent.click(screen.getByRole("button", { name: "Lumen" }));
    expect(location.search).toBe("?company=lumen&role=hod&view=targets");
  });

  it("keeps a preview state in the address", () => {
    renderScreen({ previewState: "loading" });

    expect(location.search).toBe(
      "?company=string&role=fe&view=queue&state=loading",
    );
  });

  it("keeps decisions when the focus moves away and comes back", () => {
    renderScreen();
    fireEvent.click(
      screen.getByRole("button", { name: "Approve Aiko Tanaka" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Product Engineer" }));
    fireEvent.click(screen.getByRole("button", { name: "Founding Engineer" }));

    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(tab("queue")).toHaveAccessibleName("Review queue 3");
    expect(
      screen.getByRole("group", { name: copy.summary.label }),
    ).toHaveTextContent("7 of 10");
  });

  it("shows an empty queue for a role with nothing to review", () => {
    renderScreen({ focus: { companyId: "string", roleId: "pe" } });

    expect(screen.getByText(copy.queue.empty)).toBeVisible();
  });

  it("explains a paused role and resumes it when the pause allows", async () => {
    renderScreen({ focus: { companyId: "string", roleId: "pe" } });

    expect(screen.getAllByRole("status")[0]).toHaveTextContent(
      copy.banner.pausedPrefix,
    );
    expect(
      screen.getByRole("group", { name: copy.summary.label }),
    ).toHaveTextContent("Paused");

    fireEvent.click(screen.getByRole("button", { name: pauseCopy.resume }));
    await settle();

    expect(screen.queryByText(copy.banner.pausedPrefix)).toBeNull();
    expect(screen.getByText(pauseCopy.resumed)).toBeVisible();
    expect(
      screen.getByRole("group", { name: copy.summary.label }),
    ).toHaveTextContent("2 · completed");
  });

  it("shows a pause that clears by itself with no Resume", () => {
    renderScreen({ focus: { companyId: "lumen", roleId: "hod" } });

    expect(screen.getAllByRole("status")[0]).toHaveTextContent(
      pauseCopy.reasons.targets_exhausted,
    );
    expect(screen.queryByRole("button", { name: pauseCopy.resume })).toBeNull();
  });

  it("turns sourcing off and back on from Settings and from the banner", () => {
    renderScreen();
    fireEvent.click(tab("settings"));

    fireEvent.click(
      screen.getByRole("switch", { name: copy.settings.auto.title }),
    );

    expect(screen.getAllByRole("status")[0]).toHaveTextContent(copy.banner.off);
    expect(
      screen.getByRole("group", { name: copy.summary.label }),
    ).toHaveTextContent(copy.summary.next.notScheduled);

    fireEvent.click(screen.getByRole("button", { name: copy.banner.turnOn }));

    expect(screen.queryByText(copy.banner.off)).toBeNull();
    expect(
      screen.getByRole("switch", { name: copy.settings.auto.title }),
    ).toBeChecked();
  });

  it("shows the loading state when the preview asks for it", () => {
    renderScreen({ previewState: "loading" });

    expect(screen.getByText(copy.view.loading)).toBeInTheDocument();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it.each(sourcingViews)(
    "shows the %s view as unavailable, then loads it on Try again",
    async (view) => {
      renderScreen({ previewState: "unavailable", view });

      expect(screen.getByRole("alert")).toHaveTextContent(
        copy.view.unavailable,
      );

      fireEvent.click(screen.getByRole("button", { name: copy.view.retry }));

      expect(screen.getByText(copy.view.loading)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();

      await settle();

      expect(screen.queryByText(copy.view.loading)).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
    },
  );

  it("marks the sample role with unavailable views, and only those views", async () => {
    renderScreen({
      focus: { companyId: "lumen", roleId: "hod" },
      view: "cycles",
    });

    expect(screen.getByRole("alert")).toHaveTextContent(copy.view.unavailable);

    fireEvent.click(tab("targets"));
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(tab("personas"));
    expect(screen.getByRole("alert")).toHaveTextContent(copy.view.unavailable);

    fireEvent.click(tab("cycles"));
    fireEvent.click(screen.getByRole("button", { name: copy.view.retry }));
    await settle();

    expect(
      within(
        screen.getByRole("region", { name: copy.cycles.title }),
      ).getAllByRole("row"),
    ).toHaveLength(3);

    fireEvent.click(tab("personas"));
    expect(screen.getByRole("alert")).toHaveTextContent(copy.view.unavailable);
  });
});
