import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createRoleDraftAction: vi.fn(),
  searchRoleCompaniesAction: vi.fn(),
}));

vi.mock("@/features/roles/role-intake-actions", () => ({
  createRoleDraftAction: mocks.createRoleDraftAction,
  searchRoleCompaniesAction: mocks.searchRoleCompaniesAction,
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { CreateRoleDialog } from "./create-role-dialog";

const companies = Object.freeze([
  Object.freeze({
    companyId: "11111111-1111-4111-8111-111111111111",
    name: "Acme",
    primaryDomain: "acme.example",
    slug: "acme",
  }),
  Object.freeze({
    companyId: "22222222-2222-4222-8222-222222222222",
    name: "Beta Labs",
    primaryDomain: null,
    slug: "beta-labs",
  }),
]);

function renderDialog() {
  renderWithIntl(<CreateRoleDialog companies={companies} />);
  fireEvent.click(screen.getByRole("button", { name: "New Role" }));
  return screen.getByRole("dialog", { name: "New Role" });
}

describe("CreateRoleDialog", () => {
  beforeEach(() => {
    mocks.createRoleDraftAction
      .mockReset()
      .mockResolvedValue({ status: "idle" });
    mocks.searchRoleCompaniesAction.mockReset().mockResolvedValue({
      companies,
      status: "loaded",
    });
  });

  it("opens empty except for target three and exposes only functional P2 fields", () => {
    const dialog = renderDialog();

    expect(within(dialog).getByLabelText("Company *")).toHaveValue("");
    expect(within(dialog).getByLabelText("Role title *")).toHaveValue("");
    expect(within(dialog).getByLabelText("Company *")).toHaveAttribute(
      "aria-required",
      "true",
    );
    expect(within(dialog).getByLabelText("Role title *")).toHaveAttribute(
      "aria-required",
      "true",
    );
    expect(within(dialog).getByLabelText("Hiring manager name")).toHaveValue(
      "",
    );
    expect(within(dialog).getByLabelText("Hiring manager email")).toHaveValue(
      "",
    );
    expect(within(dialog).getByLabelText("Weekly approval target")).toHaveValue(
      3,
    );
    expect(within(dialog).queryByText("Warp")).not.toBeInTheDocument();
    expect(
      within(dialog).queryByLabelText("Slack channel"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByLabelText("Do-not-contact CSV"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByPlaceholderText("Paste the job description"),
    ).toBeInTheDocument();
  });

  it("validates required and optional fields inline before dispatch", async () => {
    const dialog = renderDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );

    expect(within(dialog).getByText("Select a company.")).toBeVisible();
    expect(within(dialog).getByText("Enter a role title.")).toBeVisible();
    expect(mocks.createRoleDraftAction).not.toHaveBeenCalled();

    const companyInput = within(dialog).getByLabelText("Company *");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.change(companyInput, { target: { value: "Acme" } });
    fireEvent.click(await screen.findByRole("option", { name: /Acme/u }));
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding Account Executive" },
    });
    fireEvent.change(within(dialog).getByLabelText("Hiring manager email"), {
      target: { value: ".manager@example.com" },
    });
    fireEvent.blur(within(dialog).getByLabelText("Hiring manager email"));
    fireEvent.change(within(dialog).getByLabelText("Scheduling link"), {
      target: { value: "https://example.com/interview" },
    });
    fireEvent.blur(within(dialog).getByLabelText("Scheduling link"));
    fireEvent.change(within(dialog).getByLabelText("Weekly approval target"), {
      target: { value: "51" },
    });
    fireEvent.blur(within(dialog).getByLabelText("Weekly approval target"));

    expect(
      within(dialog).getByText("Enter a valid hiring manager email."),
    ).toBeVisible();
    expect(
      within(dialog).getByText("Enter a valid Calendly or Cal.com HTTPS link."),
    ).toBeVisible();
    expect(
      within(dialog).getByText("Enter a weekly target from 1 to 50."),
    ).toBeVisible();
  });

  it("searches beyond the initial Company page", async () => {
    const remoteCompany = Object.freeze({
      companyId: "33333333-3333-4333-8333-333333333333",
      name: "Gamma Systems",
      primaryDomain: "gamma.example",
      slug: "gamma-systems",
    });
    mocks.searchRoleCompaniesAction.mockResolvedValue({
      companies: [remoteCompany],
      status: "loaded",
    });
    const dialog = renderDialog();
    const companyInput = within(dialog).getByLabelText("Company *");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.change(companyInput, { target: { value: "Gamma" } });

    fireEvent.click(
      await screen.findByRole("option", { name: /Gamma Systems/u }),
    );
    expect(mocks.searchRoleCompaniesAction).toHaveBeenCalledWith("Gamma");
    expect(companyInput).toHaveValue("Gamma Systems");
  });

  it("marks a stale selected Company invalid after the command rejects it", async () => {
    mocks.createRoleDraftAction.mockResolvedValue({
      code: "company-inactive",
      field: "companyId",
      status: "error",
    });
    const dialog = renderDialog();
    const companyInput = within(dialog).getByLabelText("Company *");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(await screen.findByRole("option", { name: /Acme/u }));
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding Account Executive" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );

    expect(
      await within(dialog).findByText(
        "That company is no longer active. Choose another company.",
      ),
    ).toBeVisible();
    expect(companyInput).toHaveAttribute("aria-invalid", "true");
    expect(
      within(dialog).getByText("Review the highlighted fields and try again."),
    ).toBeVisible();
    const idempotencyInput = dialog.querySelector<HTMLInputElement>(
      'input[name="idempotencyKey"]',
    );
    if (idempotencyInput === null) {
      throw new Error("Create Role idempotency input is missing");
    }
    const failedIdempotencyKey = idempotencyInput.value;

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(await screen.findByRole("option", { name: /Beta Labs/u }));

    expect(companyInput).toHaveAttribute("aria-invalid", "false");
    expect(
      within(dialog).queryByText(
        "That company is no longer active. Choose another company.",
      ),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByText(
        "Review the highlighted fields and try again.",
      ),
    ).not.toBeInTheDocument();
    expect(idempotencyInput.value).not.toBe(failedIdempotencyKey);
  });

  it("reuses the idempotency key after an unavailable result and an edit", async () => {
    mocks.createRoleDraftAction
      .mockResolvedValueOnce({
        code: "unavailable",
        field: null,
        status: "error",
      })
      .mockResolvedValueOnce({ status: "idle" });
    const dialog = renderDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(await screen.findByRole("option", { name: /Acme/u }));
    const title = within(dialog).getByLabelText("Role title *");
    fireEvent.change(title, { target: { value: "Founding AE" } });

    const submit = within(dialog).getByRole("button", {
      name: "Create as Draft",
    });
    fireEvent.click(submit);
    expect(
      await within(dialog).findByText(
        "The role could not be created. Your entries are still here; try again.",
      ),
    ).toBeVisible();

    const idempotencyInput = dialog.querySelector<HTMLInputElement>(
      'input[name="idempotencyKey"]',
    );
    if (idempotencyInput === null) {
      throw new Error("Create Role idempotency input is missing");
    }
    const ambiguousIdempotencyKey = idempotencyInput.value;
    fireEvent.change(title, {
      target: { value: "Founding Account Executive" },
    });

    expect(idempotencyInput.value).toBe(ambiguousIdempotencyKey);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(mocks.createRoleDraftAction).toHaveBeenCalledTimes(2),
    );
    const firstRequest = mocks.createRoleDraftAction.mock.calls[0]?.[1];
    const retryRequest = mocks.createRoleDraftAction.mock.calls[1]?.[1];
    expect(firstRequest).toBeInstanceOf(FormData);
    expect(retryRequest).toBeInstanceOf(FormData);
    expect((firstRequest as FormData).get("idempotencyKey")).toBe(
      ambiguousIdempotencyKey,
    );
    expect((retryRequest as FormData).get("idempotencyKey")).toBe(
      ambiguousIdempotencyKey,
    );
  });

  it.each(["cancel", "close", "escape", "backdrop"] as const)(
    "routes dirty %s dismissal through the same confirmation and resets on discard",
    async (dismissal) => {
      const dialog = renderDialog();
      const title = within(dialog).getByLabelText("Role title *");
      fireEvent.change(title, { target: { value: "Founding AE" } });

      if (dismissal === "cancel") {
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      } else if (dismissal === "close") {
        fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      } else if (dismissal === "escape") {
        fireEvent.keyDown(document, { key: "Escape" });
      } else {
        const overlay = document.querySelector('[data-slot="dialog-overlay"]');
        if (overlay === null) throw new Error("Dialog overlay is missing");
        fireEvent.pointerDown(overlay);
        fireEvent.pointerUp(overlay);
        fireEvent.click(overlay);
      }

      const discard = await screen.findByRole("dialog", {
        name: "Discard this role draft?",
      });
      expect(discard).toBeVisible();
      await waitFor(() =>
        expect(discard).toContainElement(document.activeElement as HTMLElement),
      );

      fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "New Role" }),
        ).not.toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "New Role" })).toHaveFocus(),
      );

      fireEvent.click(screen.getByRole("button", { name: "New Role" }));
      expect(screen.getByLabelText("Role title *")).toHaveValue("");
      expect(screen.getByLabelText("Weekly approval target")).toHaveValue(3);
    },
  );

  it("keeps a dirty form and returns focus to editing when discard is cancelled", async () => {
    const dialog = renderDialog();
    const title = within(dialog).getByLabelText("Role title *");
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    fireEvent.change(title, { target: { value: "Founding AE" } });
    cancel.focus();
    fireEvent.click(cancel);
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );

    expect(screen.getByLabelText("Role title *")).toHaveValue("Founding AE");
    expect(screen.getByRole("dialog", { name: "New Role" })).toBeVisible();
    await waitFor(() => expect(cancel).toHaveFocus());
  });

  it("blocks duplicate submit and every dismissal path while creation is pending", async () => {
    let settle: ((state: { status: "idle" }) => void) | undefined;
    mocks.createRoleDraftAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const dialog = renderDialog();
    const companyInput = within(dialog).getByLabelText("Company *");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.change(companyInput, { target: { value: "Acme" } });
    fireEvent.click(await screen.findByRole("option", { name: /Acme/u }));
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding AE" },
    });

    const submit = within(dialog).getByRole("button", {
      name: "Create as Draft",
    });
    fireEvent.click(submit);
    await waitFor(() => expect(submit).toBeDisabled());
    fireEvent.click(submit);
    expect(mocks.createRoleDraftAction).toHaveBeenCalledOnce();

    const close = within(dialog).getByRole("button", { name: "Close" });
    expect(close).toBeDisabled();
    fireEvent.click(close);
    fireEvent.keyDown(document, { key: "Escape" });
    const overlay = document.querySelector('[data-slot="dialog-overlay"]');
    if (overlay === null) throw new Error("Dialog overlay is missing");
    fireEvent.pointerDown(overlay);
    fireEvent.pointerUp(overlay);
    fireEvent.click(overlay);
    expect(screen.getByRole("dialog", { name: "New Role" })).toBeVisible();
    expect(
      screen.queryByRole("dialog", { name: "Discard this role draft?" }),
    ).not.toBeInTheDocument();

    await act(async () => settle?.({ status: "idle" }));
    await waitFor(() => expect(submit).toBeEnabled());
  });
});
