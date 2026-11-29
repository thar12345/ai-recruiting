import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { followHistory } from "@/test/next-navigation-search-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import { ClientsScreen } from "../../clients/components/clients-screen";
import { simulateSampleRequest } from "../../sample-data/simulate";
import { V2ShellProvider } from "../../shell/v2-shell-provider";

vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"));
vi.mock("next/link", () => import("@/test/next-link-stub"));
// The real helper waits 600 ms on a wall-clock timer. The mock settles at once
// and keeps the same resolve-or-reject contract.
vi.mock("@/features/v2/sample-data/simulate", () => ({
  simulateSampleRequest: vi.fn(
    (result: unknown, options: { fail?: boolean } = {}) =>
      options.fail === true
        ? Promise.reject(new Error("Simulated sample request failure"))
        : Promise.resolve(result),
  ),
}));

const create = englishMessages.Product.Roles.create;
const common = englishMessages.Product.Common;

let stopFollowing: () => void;

/** Holds the next simulated request open until the returned function is called. */
function holdNextRequest(): () => void {
  let release = (): void => undefined;
  vi.mocked(simulateSampleRequest).mockImplementationOnce(
    <T,>(result: T) =>
      new Promise<T>((resolve) => {
        release = () => resolve(result);
      }),
  );

  return () => release();
}

function renderScreen() {
  history.replaceState(null, "", "/v2/clients");

  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <ClientsScreen />
    </V2ShellProvider>,
  );
}

function openModal() {
  const trigger = screen.getByRole("button", {
    name: englishMessages.V2.Clients.newRole,
  });
  trigger.focus();
  fireEvent.click(trigger);

  return {
    dialog: screen.getByRole("dialog", { name: create.title }),
    trigger,
  };
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: create.submit }));
}

async function finishRequest() {
  await act(async () => undefined);
}

function fillValid() {
  fireEvent.click(screen.getByRole("button", { name: "Northwind" }));
  fireEvent.change(screen.getByLabelText(create.roleTitle.label), {
    target: { value: "Growth Lead" },
  });
}

describe("the New role modal", () => {
  beforeEach(() => {
    stopFollowing = followHistory();
  });

  afterEach(() => {
    vi.clearAllMocks();
    stopFollowing();
  });

  it("opens as a named, described dialog with the form and a footer", () => {
    renderScreen();
    const { dialog } = openModal();

    expect(dialog).toHaveAccessibleDescription(create.description);
    expect(
      within(dialog).getByRole("button", { name: create.submit }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: common.cancel }),
    ).toBeVisible();
    expect(within(dialog).getByLabelText(create.target.label)).toHaveValue(3);
  });

  it("closes a clean form from Cancel, the close button and Escape, and returns focus", async () => {
    renderScreen();

    for (const close of [
      () =>
        fireEvent.click(screen.getByRole("button", { name: common.cancel })),
      () => fireEvent.click(screen.getByRole("button", { name: common.close })),
      () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }),
    ]) {
      const { trigger } = openModal();
      close();

      await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
      await expect.poll(() => document.activeElement).toBe(trigger);
    }
  });

  it("names every missing required field and puts focus on the first", () => {
    renderScreen();
    openModal();

    submit();

    expect(screen.getByText(create.company.required)).toBeVisible();
    expect(screen.getByText(create.roleTitle.required)).toBeVisible();
    expect(screen.getByLabelText(create.roleTitle.label)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(document.activeElement).toBe(
      screen.getByRole("searchbox", { name: create.company.placeholder }),
    );
  });

  it("checks the email, target and domain, and clears an error when it is fixed", () => {
    renderScreen();
    openModal();
    fillValid();
    fireEvent.change(screen.getByLabelText(create.managerEmail.label), {
      target: { value: "nobody" },
    });
    fireEvent.change(screen.getByLabelText(create.target.label), {
      target: { value: "99" },
    });

    submit();

    expect(screen.getByText(create.managerEmail.invalid)).toBeVisible();
    expect(screen.getByText(create.target.invalid)).toBeVisible();
    expect(document.activeElement).toBe(
      screen.getByLabelText(create.managerEmail.label),
    );

    fireEvent.change(screen.getByLabelText(create.managerEmail.label), {
      target: { value: "chris@example.com" },
    });
    expect(screen.queryByText(create.managerEmail.invalid)).toBeNull();
  });

  it("filters the company chips and says when none match", () => {
    renderScreen();
    openModal();

    fireEvent.change(
      screen.getByRole("searchbox", { name: create.company.placeholder }),
      { target: { value: "lum" } },
    );
    expect(screen.getByRole("button", { name: "Lumen" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "String" })).toBeNull();

    fireEvent.change(
      screen.getByRole("searchbox", { name: create.company.placeholder }),
      { target: { value: "zzz" } },
    );
    expect(screen.getByText(create.company.empty)).toBeVisible();
    expect(
      screen.getByRole("button", { name: create.company.add }),
    ).toBeVisible();
  });

  it("opens the new-company panel and asks for its name", () => {
    renderScreen();
    openModal();

    fireEvent.click(screen.getByRole("button", { name: create.company.add }));
    expect(screen.getByText(create.company.newDescription)).toBeVisible();
    expect(screen.getByLabelText(create.company.newDomain.label)).toBeVisible();
    expect(
      screen.getByLabelText(create.company.trainingUse.label),
    ).not.toBeChecked();

    fireEvent.change(screen.getByLabelText(create.roleTitle.label), {
      target: { value: "Growth Lead" },
    });
    submit();

    expect(screen.getByText(create.company.newName.required)).toBeVisible();
    expect(document.activeElement).toBe(
      screen.getByLabelText(create.company.newName.label),
    );
  });

  it("keeps both job description entries when switching between the modes", () => {
    renderScreen();
    openModal();

    fireEvent.change(screen.getByPlaceholderText(create.jd.pastePlaceholder), {
      target: { value: "Pasted text" },
    });
    fireEvent.click(screen.getByRole("button", { name: create.jd.urlMode }));
    fireEvent.change(screen.getByPlaceholderText(create.jd.urlPlaceholder), {
      target: { value: "https://docs.example/jd" },
    });
    fireEvent.click(screen.getByRole("button", { name: create.jd.pasteMode }));

    expect(screen.getByPlaceholderText(create.jd.pastePlaceholder)).toHaveValue(
      "Pasted text",
    );
    fireEvent.click(screen.getByRole("button", { name: create.jd.urlMode }));
    expect(screen.getByPlaceholderText(create.jd.urlPlaceholder)).toHaveValue(
      "https://docs.example/jd",
    );
  });

  it("shows the pending label, blocks closing and then lands on the Draft tab with a toast", async () => {
    const release = holdNextRequest();
    renderScreen();
    openModal();
    fillValid();

    submit();

    const pendingButton = screen.getByRole("button", {
      name: create.submitting,
    });
    expect(pendingButton).toBeDisabled();
    expect(screen.getByRole("button", { name: common.cancel })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeVisible();

    await act(async () => {
      release();
    });

    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Growth Lead at Northwind was created as a Draft.",
    );
    expect(screen.getByRole("button", { name: "Draft 2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const firstRow = screen.getAllByRole("row")[1];
    expect(firstRow).toHaveTextContent("Growth Lead");
    expect(firstRow).toHaveTextContent("Awaiting job description");
    expect(firstRow).toHaveTextContent(
      "Salary band · Hiring manager · Job description · Scheduling link",
    );
  });

  it("returns focus to New role after a successful create", async () => {
    renderScreen();
    const { trigger } = openModal();
    fillValid();
    submit();
    await finishRequest();

    await expect.poll(() => document.activeElement).toBe(trigger);
  });

  it("creates a Draft for a new company that is not a sample company", async () => {
    renderScreen();
    openModal();
    fireEvent.click(screen.getByRole("button", { name: create.company.add }));
    fireEvent.change(screen.getByLabelText(create.company.newName.label), {
      target: { value: "Acme Labs" },
    });
    fireEvent.change(screen.getByLabelText(create.roleTitle.label), {
      target: { value: "Designer" },
    });
    submit();
    await finishRequest();

    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    const firstRow = screen.getAllByRole("row")[1];
    expect(firstRow).toHaveTextContent("Designer");
    expect(firstRow).toHaveTextContent("Acme Labs");
    expect(within(firstRow as HTMLElement).queryByRole("link")).toBeNull();
  });

  it.each([
    ["inactive@example.com", create.feedback.companyInactive],
    ["conflict@example.com", create.feedback.idempotencyConflict],
    ["unavailable@example.com", create.feedback.unavailable],
  ])("keeps the entries and shows the error for %s", async (email, message) => {
    renderScreen();
    openModal();
    fillValid();
    fireEvent.change(screen.getByLabelText(create.managerEmail.label), {
      target: { value: email },
    });

    submit();
    await finishRequest();

    expect(screen.getByRole("dialog")).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText(message)).toBeVisible();
    expect(screen.getByLabelText(create.roleTitle.label)).toHaveValue(
      "Growth Lead",
    );
    expect(screen.getByLabelText(create.managerEmail.label)).toHaveValue(email);
    expect(screen.getByRole("button", { name: create.submit })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Draft 1", hidden: true }),
    ).toBeInTheDocument();
  });

  it("rejects a new company that duplicates a sample company", async () => {
    renderScreen();
    openModal();
    fireEvent.click(screen.getByRole("button", { name: create.company.add }));
    fireEvent.change(screen.getByLabelText(create.company.newName.label), {
      target: { value: "lumen" },
    });
    fireEvent.change(screen.getByLabelText(create.roleTitle.label), {
      target: { value: "Designer" },
    });

    submit();
    await finishRequest();

    expect(
      screen.getByText(create.feedback.companyAlreadyExists),
    ).toBeVisible();
    expect(
      screen.getByText(create.company.newName.alreadyExists),
    ).toBeVisible();

    fireEvent.change(screen.getByLabelText(create.company.newName.label), {
      target: { value: "Lumen Two" },
    });
    expect(screen.queryByText(create.company.newName.alreadyExists)).toBeNull();
  });

  it("asks before discarding a dirty form and lets the Member keep editing", async () => {
    renderScreen();
    openModal();
    fillValid();

    fireEvent.click(screen.getByRole("button", { name: common.cancel }));

    const discard = screen.getByRole("dialog", {
      name: create.discard.title,
    });
    expect(discard).toHaveAccessibleDescription(create.discard.description);
    fireEvent.click(
      within(discard).getByRole("button", { name: create.discard.keepEditing }),
    );

    await expect
      .poll(() => screen.queryByRole("dialog", { name: create.discard.title }))
      .toBeNull();
    expect(screen.getByLabelText(create.roleTitle.label)).toHaveValue(
      "Growth Lead",
    );
  });

  it("discards the entries and returns focus when the Member confirms", async () => {
    renderScreen();
    const { trigger } = openModal();
    fillValid();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    const discard = screen.getByRole("dialog", {
      name: create.discard.title,
    });
    fireEvent.click(
      within(discard).getByRole("button", { name: create.discard.confirm }),
    );

    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    await expect.poll(() => document.activeElement).toBe(trigger);

    openModal();
    expect(screen.getByLabelText(create.roleTitle.label)).toHaveValue("");
    expect(screen.queryByText(create.company.required)).toBeNull();
  });
});
