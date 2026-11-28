import { act, fireEvent, screen, within } from "@testing-library/react";
import { useReducer } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { V2ShellProvider } from "@/features/v2/shell/v2-shell-provider";

import {
  createInitialSourcingState,
  hasTarget,
  sourcingReducer,
} from "../../sourcing-state";
import { TargetsView } from "./targets-view";

const copy = englishMessages.V2.Sourcing.targets;

function Harness() {
  const [state, dispatch] = useReducer(
    sourcingReducer,
    undefined,
    createInitialSourcingState,
  );
  const role = state.fe;

  return (
    <V2ShellProvider initialHeldReplyCount={0}>
      <TargetsView
        targets={role.targets}
        hasCompany={(company) => hasTarget(role, company)}
        onAdd={(company, reason) =>
          dispatch({ roleId: "fe", type: "addTarget", company, reason })
        }
        onPin={(targetId) =>
          dispatch({ roleId: "fe", type: "pinTarget", targetId })
        }
        onRemove={(targetId) =>
          dispatch({ roleId: "fe", type: "removeTarget", targetId })
        }
      />
    </V2ShellProvider>
  );
}

function row(company: string) {
  return screen
    .getByRole("cell", { name: new RegExp(company, "u") })
    .closest("tr");
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(700);
  });
}

describe("TargetsView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists the companies in rank order with why they are there", () => {
    renderWithIntl(<Harness />);

    expect(screen.getAllByRole("row")).toHaveLength(8);
    expect(
      screen.getByRole("region", { name: copy.title }),
    ).toBeInTheDocument();
    expect(row("Corvid Labs")).toHaveTextContent(copy.source.mentioned);
    expect(row("Corvid Labs")).toHaveTextContent("Named in the Role Brain");
    expect(row("Corvid Labs")).toHaveTextContent("6 / 4");
    expect(row("Brightforge")).toHaveTextContent(copy.status.exhausted);
    expect(row("Juniper Health")).toHaveTextContent(copy.unranked);
    expect(row("Juniper Health")).toHaveTextContent(
      copy.status.droppedAboveClient,
    );
    expect(row("Otterly")).toHaveTextContent(copy.none);
  });

  it("pins and unpins a company, saying so in words", () => {
    renderWithIntl(<Harness />);
    const pin = screen.getByRole("button", { name: "Pin Quillpay" });
    expect(pin).toHaveAttribute("aria-pressed", "false");
    expect(row("Quillpay")).not.toHaveTextContent(copy.pinned);

    fireEvent.click(pin);

    expect(pin).toHaveAttribute("aria-pressed", "true");
    expect(row("Quillpay")).toHaveTextContent(copy.pinned);

    fireEvent.click(pin);

    expect(pin).toHaveAttribute("aria-pressed", "false");
  });

  it("removes a company and says it was removed", () => {
    renderWithIntl(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Remove Ledgerline" }));

    expect(screen.getAllByRole("row")).toHaveLength(7);
    expect(screen.queryByRole("cell", { name: /Ledgerline/u })).toBeNull();
    expect(screen.getByText("Ledgerline removed from the list.")).toBeVisible();
  });

  it("shows the empty state once every company is removed", () => {
    renderWithIntl(<Harness />);

    for (const company of [
      "Corvid Labs",
      "Quillpay",
      "Tessellate",
      "Ledgerline",
      "Brightforge",
      "Otterly",
      "Juniper Health",
    ]) {
      fireEvent.click(
        screen.getByRole("button", { name: `Remove ${company}` }),
      );
    }

    expect(screen.getByText(copy.empty)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: copy.add })).toBeVisible();
  });

  it("adds a Member pick, queued, with no decisions yet", async () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: copy.add }));
    const dialog = screen.getByRole("dialog", { name: copy.modal.title });
    fireEvent.change(within(dialog).getByLabelText(copy.modal.company), {
      target: { value: "Mosaic Data" },
    });
    fireEvent.change(within(dialog).getByLabelText(copy.modal.reason), {
      target: { value: "Growing team" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    );
    expect(
      within(dialog).getByRole("button", { name: copy.modal.saving }),
    ).toHaveAttribute("aria-disabled", "true");
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    const added = row("Mosaic Data");
    expect(added).toHaveTextContent(copy.source.member);
    expect(added).toHaveTextContent(copy.status.queued);
    expect(added).toHaveTextContent(copy.none);
    expect(added).toHaveTextContent("Growing team");
    expect(screen.getByText("Mosaic Data added to the list.")).toBeVisible();
  });

  it("refuses a blank name and a duplicate inline", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: copy.add }));
    const dialog = screen.getByRole("dialog");

    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    );
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      copy.modal.needCompany,
    );

    fireEvent.change(within(dialog).getByLabelText(copy.modal.company), {
      target: { value: "quillpay" },
    });
    expect(within(dialog).queryByRole("alert")).toBeNull();

    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    );
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      copy.modal.duplicate,
    );
  });

  it("shows the error when the name is fail, and adds nothing", async () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: copy.add }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(copy.modal.company), {
      target: { value: "fail" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    );
    await settle();

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      copy.modal.error,
    );
    expect(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    ).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getAllByRole("row", { hidden: true })).toHaveLength(8);
  });

  it("starts each opening with an empty form", async () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: copy.add }));
    fireEvent.change(
      within(screen.getByRole("dialog")).getByLabelText(copy.modal.company),
      { target: { value: "Half typed" } },
    );
    fireEvent.click(screen.getByRole("button", { name: copy.modal.cancel }));
    await settle();

    fireEvent.click(screen.getByRole("button", { name: copy.add }));

    expect(
      within(screen.getByRole("dialog")).getByLabelText(copy.modal.company),
    ).toHaveValue("");
  });
});
