import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import type { V2Focus } from "../../kit/v2-focus-chips";
import { V2ShellProvider } from "../../shell/v2-shell-provider";
import { CandidatesScreen } from "./candidates-screen";

const copy = englishMessages.V2.Candidates;
const chips = englishMessages.V2.Kit.focusChips;
const summaryAll = "10 approved · 9 enriched · 8 verified emails";

function renderScreen(focus: V2Focus = { companyId: null, roleId: null }) {
  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <CandidatesScreen initialFocus={focus} />
    </V2ShellProvider>,
  );
}

function nameButton(name: string) {
  return screen.getByRole("button", { name });
}

async function settle(ms = 600) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("CandidatesScreen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists ten candidates with the summary", () => {
    renderScreen();

    expect(screen.getAllByRole("row")).toHaveLength(11);
    expect(screen.getByText(summaryAll)).toBeVisible();
    expect(
      screen.getByRole("heading", { name: copy.table.title }),
    ).toBeVisible();
  });

  it("shows the role and company, the stage and the contact statuses as text", () => {
    renderScreen();
    const row = nameButton("Priya Raman").closest("tr");

    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText("Founding Engineer · String")).toBeVisible();
    expect(cells.getByText(copy.stage.replied)).toBeVisible();
    expect(cells.getAllByText(copy.contactStatus.verified)).toHaveLength(2);
    expect(cells.getAllByText(copy.contactStatus.found)).toHaveLength(2);
  });

  it("starts on the focus it is given", () => {
    renderScreen({ companyId: "string", roleId: "pe" });

    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(nameButton("Ravi Patel")).toBeVisible();
    expect(
      screen.getByText("1 approved · 1 enriched · 1 verified email"),
    ).toBeVisible();
  });

  it("narrows to a company, then to a role", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "String" }));
    expect(screen.getAllByRole("row")).toHaveLength(6);

    fireEvent.click(screen.getByRole("button", { name: "Product Engineer" }));
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });

  it("shows the empty state for a company with no roles", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Harbor" }));

    expect(screen.getByText(copy.empty.title)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(chips.noRoles)).toBeVisible();
  });

  it("opens and closes the detail from the name", () => {
    renderScreen();

    fireEvent.click(nameButton("Priya Raman"));
    expect(nameButton("Priya Raman")).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("heading", { level: 2, name: "Priya Raman" }),
    ).toBeVisible();

    fireEvent.click(nameButton("Priya Raman"));
    expect(nameButton("Priya Raman")).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("heading", { level: 2, name: "Priya Raman" }),
    ).toBeNull();
  });

  it("closes the detail when the focus changes", () => {
    renderScreen();

    fireEvent.click(nameButton("Priya Raman"));
    fireEvent.click(screen.getByRole("button", { name: "Lumen" }));

    expect(
      screen.queryByRole("heading", { level: 2, name: "Priya Raman" }),
    ).toBeNull();
  });

  it("closes the detail with Close and returns focus to the name", () => {
    renderScreen();

    fireEvent.click(nameButton("Priya Raman"));
    fireEvent.click(screen.getByRole("button", { name: copy.detail.close }));

    expect(
      screen.queryByRole("heading", { level: 2, name: "Priya Raman" }),
    ).toBeNull();
    expect(nameButton("Priya Raman")).toHaveFocus();
  });

  it("enriches Oliver Grant and then reads the verified email", async () => {
    renderScreen();
    fireEvent.click(nameButton("Oliver Grant"));

    fireEvent.click(
      screen.getByRole("button", { name: copy.detail.enrichNow }),
    );

    const running = screen.getByRole("button", { name: copy.detail.enriching });
    expect(running).toBeDisabled();
    expect(running).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByText("Enriching contact details for Oliver Grant"),
    ).toBeVisible();

    await settle();

    expect(
      screen.getByRole("button", { name: copy.detail.rerun }),
    ).toBeEnabled();
    expect(screen.getByText("oliver.grant@example.com")).toBeVisible();
    expect(screen.getAllByText(copy.checked.justNow).length).toBeGreaterThan(0);
    expect(
      screen.getByText("10 approved · 10 enriched · 9 verified emails"),
    ).toBeVisible();
    expect(
      screen.getByText("Enrichment finished for Oliver Grant"),
    ).toBeVisible();
  });

  it("reports a failed run and changes nothing", async () => {
    renderScreen();
    fireEvent.click(nameButton("Ben Carter"));

    fireEvent.click(screen.getByRole("button", { name: copy.detail.rerun }));
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.detail.enrichFailed,
    );
    expect(
      screen.getByRole("button", { name: copy.detail.rerun }),
    ).toBeEnabled();
    expect(screen.getByText("ben.carter@example.com")).toBeVisible();
    expect(screen.getByText(summaryAll)).toBeVisible();
    expect(screen.queryByText(copy.checked.justNow)).toBeNull();
  });
});
