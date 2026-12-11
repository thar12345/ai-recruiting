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
    logoVersion: null,
    name: "Acme",
    primaryDomain: "acme.example",
    slug: "acme",
  }),
  Object.freeze({
    companyId: "22222222-2222-4222-8222-222222222222",
    logoVersion: null,
    name: "Beta Labs",
    primaryDomain: null,
    slug: "beta-labs",
  }),
]);

function renderDialog(
  companyOptions: readonly (typeof companies)[number][] = companies,
) {
  renderWithIntl(<CreateRoleDialog companies={companyOptions} />);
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

  it("opens in Paste text mode empty except for target three", () => {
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
    expect(within(dialog).getByLabelText("Do-not-contact CSV")).toBeEnabled();
    expect(
      within(dialog).getByPlaceholderText("Paste the job description"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Paste text" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(dialog).queryByPlaceholderText("https://docs.google.com/…"),
    ).not.toBeInTheDocument();
  });

  it("shows the optional DNC CSV picker and required column guidance", () => {
    const dialog = renderDialog();
    const input = within(dialog).getByLabelText("Do-not-contact CSV");

    expect(input).toBeVisible();
    expect(input).toBeEnabled();
    expect(input).not.toHaveAttribute("name");
    expect(input).toHaveAttribute("accept", ".csv,text/csv");
    expect(
      within(dialog).getByText(
        "Optional. Use name,email,linkedin or Name,Email Address,LinkedIn URL columns. Each person needs a name and an email or LinkedIn URL. Up to 1,000 people and 500 KB. Added to the Company suppression list across all its roles when you create the Draft.",
      ),
    ).toBeVisible();

    const formElement = input.closest("form");
    if (formElement === null) throw new Error("Create Role form is missing");
    expect(new FormData(formElement).has("doNotContactCsv")).toBe(false);
  });

  it("posts only a selected CSV, including a selected empty file", () => {
    const dialog = renderDialog();
    const input = within(dialog).getByLabelText("Do-not-contact CSV");
    fireEvent.change(input, {
      target: { files: [new File([], "empty.csv", { type: "text/csv" })] },
    });
    expect(input).toHaveAttribute("name", "doNotContactCsv");
    fireEvent.change(input, { target: { files: [] } });
    expect(input).not.toHaveAttribute("name");
  });

  it("blocks oversized files locally before the server body limit can reject them", () => {
    const dialog = renderDialog();
    const input = within(dialog).getByLabelText("Do-not-contact CSV");
    fireEvent.change(input, {
      target: {
        files: [
          new File(["x".repeat(2_100_000)], "too-large.csv", {
            type: "text/csv",
          }),
        ],
      },
    });
    expect(
      within(dialog).getByText(
        "Upload a CSV with at most 1,000 people and 500 KB.",
      ),
    ).toBeVisible();
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );
    expect(mocks.createRoleDraftAction).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { files: [] } });
    expect(input).toHaveAttribute("aria-invalid", "false");
  });

  it("creates an inline Company intent from an empty searchable picker", async () => {
    mocks.searchRoleCompaniesAction.mockResolvedValue({
      companies: [],
      status: "loaded",
    });
    const dialog = renderDialog([]);
    const companyInput = within(dialog).getByLabelText("Company *");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.change(companyInput, { target: { value: "  Nova Systems  " } });

    expect(
      screen.queryByRole("option", { name: "Add new company" }),
    ).not.toBeInTheDocument();
    const addCompany = await screen.findByRole("option", {
      name: "Add new company",
    });
    fireEvent.click(addCompany);

    expect(mocks.createRoleDraftAction).not.toHaveBeenCalled();
    const companyName = within(dialog).getByLabelText("Company name *");
    await waitFor(() => expect(companyName).toHaveFocus());
    expect(companyName).toHaveValue("Nova Systems");
    expect(
      within(dialog).getByRole("button", {
        name: "Choose an existing company",
      }),
    ).toBeVisible();
    const companyDomain = within(dialog).getByLabelText("Company domain");
    expect(companyDomain).toHaveAttribute("placeholder", "example.com");
    const trainingUse = within(dialog).getByRole("checkbox", {
      name: "This client has opted in to training use",
    });
    expect(trainingUse).not.toBeChecked();
    expect(trainingUse).toHaveAccessibleDescription(
      /Unchecked records training use as denied/u,
    );
    const roleTitle = within(dialog).getByLabelText("Role title *");
    const tabbableControls = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    );
    const companyNameIndex = tabbableControls.indexOf(companyName);
    expect(companyNameIndex).toBeGreaterThanOrEqual(0);
    expect(
      tabbableControls.slice(companyNameIndex, companyNameIndex + 4),
    ).toEqual([companyName, companyDomain, trainingUse, roleTitle]);

    fireEvent.change(companyDomain, {
      target: { value: "https://nova.example/careers" },
    });
    fireEvent.blur(companyDomain);
    expect(
      within(dialog).getByText("Enter a valid hostname such as example.com."),
    ).toBeVisible();
    fireEvent.change(companyDomain, { target: { value: "" } });
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding AE" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );

    await waitFor(() =>
      expect(mocks.createRoleDraftAction).toHaveBeenCalledOnce(),
    );
    const request = mocks.createRoleDraftAction.mock.calls[0]?.[1];
    expect(request).toBeInstanceOf(FormData);
    expect((request as FormData).get("companyKind")).toBe("new");
    expect((request as FormData).get("companyId")).toBe("");
    expect((request as FormData).get("newCompanyName")).toBe("Nova Systems");
    expect((request as FormData).get("newCompanyDomain")).toBe("");
    expect((request as FormData).get("newCompanyTrainingUse")).toBe("denied");
  });

  it("posts allowed only after the opt-in is checked and resets it when the Company changes", async () => {
    const dialog = renderDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Add new company" }));
    const formElement = within(dialog)
      .getByLabelText("Company name *")
      .closest("form");
    if (formElement === null) throw new Error("Create Role form is missing");
    const trainingUse = within(dialog).getByRole("checkbox", {
      name: "This client has opted in to training use",
    });

    expect(new FormData(formElement).get("newCompanyTrainingUse")).toBe(
      "denied",
    );
    fireEvent.click(trainingUse);
    expect(trainingUse).toBeChecked();
    expect(new FormData(formElement).get("newCompanyTrainingUse")).toBe(
      "allowed",
    );

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Choose an existing company",
      }),
    );
    expect(new FormData(formElement).get("newCompanyTrainingUse")).toBe("");
    expect(
      within(dialog).queryByRole("checkbox", {
        name: "This client has opted in to training use",
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Add new company" }));
    expect(
      within(dialog).getByRole("checkbox", {
        name: "This client has opted in to training use",
      }),
    ).not.toBeChecked();
    expect(new FormData(formElement).get("newCompanyTrainingUse")).toBe(
      "denied",
    );
  });

  it("removes the create row while Company search is pending or unavailable", async () => {
    mocks.searchRoleCompaniesAction.mockResolvedValue({
      status: "unavailable",
    });
    const dialog = renderDialog([]);
    const companyInput = within(dialog).getByLabelText("Company *");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: "Add new company" }),
      ).toBeVisible(),
    );

    fireEvent.change(companyInput, { target: { value: "Missing Company" } });
    expect(
      screen.queryByRole("option", { name: "Add new company" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByText("Company search is unavailable. Try again."),
    ).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "Add new company" }),
    ).not.toBeInTheDocument();
  });

  it("submits only the active Company intent and clears stale inline values", async () => {
    const dialog = renderDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Add new company" }));
    fireEvent.change(within(dialog).getByLabelText("Company name *"), {
      target: { value: "Unsaved Company" },
    });
    fireEvent.change(within(dialog).getByLabelText("Company domain"), {
      target: { value: "unsaved.example" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Choose an existing company",
      }),
    );
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Company *")).toHaveFocus(),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(screen.getByRole("option", { name: /Acme/u }));

    const formElement = within(dialog)
      .getByLabelText("Company *")
      .closest("form");
    if (formElement === null) throw new Error("Create Role form is missing");
    const request = new FormData(formElement);
    expect(request.get("companyKind")).toBe("existing");
    expect(request.get("companyId")).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(request.get("newCompanyName")).toBe("");
    expect(request.get("newCompanyDomain")).toBe("");
    expect(request.get("newCompanyTrainingUse")).toBe("");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.change(within(dialog).getByLabelText("Company *"), {
      target: { value: "Fresh Company" },
    });
    fireEvent.click(
      await screen.findByRole("option", { name: "Add new company" }),
    );
    expect(within(dialog).getByLabelText("Company name *")).toHaveValue(
      "Fresh Company",
    );
    expect(within(dialog).getByLabelText("Company domain")).toHaveValue("");
  });

  it("validates required and optional fields inline before dispatch", async () => {
    const dialog = renderDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );

    expect(within(dialog).getByText("Select or add a company.")).toBeVisible();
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Use a URL" }));
    fireEvent.change(
      within(dialog).getByPlaceholderText("https://docs.google.com/…"),
      { target: { value: "http://jobs.example.test/role" } },
    );
    fireEvent.blur(
      within(dialog).getByPlaceholderText("https://docs.google.com/…"),
    );

    expect(
      within(dialog).getByText("Enter a valid hiring manager email."),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        "Enter a valid Cal.com, Calendly or Google Calendar booking link.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText("Enter a weekly target from 1 to 50."),
    ).toBeVisible();
    expect(
      within(dialog).getByText("Enter a public HTTPS Google Doc or ATS URL."),
    ).toBeVisible();
  });

  it("preserves both JD entries while submitting only the active mode", async () => {
    const dialog = renderDialog();
    const paste = within(dialog).getByPlaceholderText(
      "Paste the job description",
    );
    fireEvent.change(paste, { target: { value: "Pasted role text" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Use a URL" }));
    const url = within(dialog).getByPlaceholderText(
      "https://docs.google.com/…",
    );
    fireEvent.change(url, {
      target: { value: "https://jobs.example.test/founding-ae" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Paste text" }));
    expect(
      within(dialog).getByPlaceholderText("Paste the job description"),
    ).toHaveValue("Pasted role text");
    fireEvent.click(within(dialog).getByRole("button", { name: "Use a URL" }));
    expect(
      within(dialog).getByPlaceholderText("https://docs.google.com/…"),
    ).toHaveValue("https://jobs.example.test/founding-ae");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(await screen.findByRole("option", { name: /Acme/u }));
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding AE" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );

    await waitFor(() =>
      expect(mocks.createRoleDraftAction).toHaveBeenCalledOnce(),
    );
    const request = mocks.createRoleDraftAction.mock.calls[0]?.[1];
    expect(request).toBeInstanceOf(FormData);
    expect((request as FormData).get("jobDescriptionMode")).toBe("url");
    expect((request as FormData).get("jobDescriptionValue")).toBe(
      "https://jobs.example.test/founding-ae",
    );
    expect((request as FormData).has("pastedJobDescription")).toBe(false);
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

  it("targets and clears an inline Company collision with a fresh idempotency key", async () => {
    mocks.createRoleDraftAction.mockResolvedValue({
      code: "company-already-exists",
      field: "newCompanyName",
      status: "error",
    });
    const dialog = renderDialog([]);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Add new company" }));
    const companyName = within(dialog).getByLabelText("Company name *");
    fireEvent.change(companyName, { target: { value: "Archived Company" } });
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding AE" },
    });
    const idempotencyInput = dialog.querySelector<HTMLInputElement>(
      'input[name="idempotencyKey"]',
    );
    if (idempotencyInput === null) {
      throw new Error("Create Role idempotency input is missing");
    }
    const failedIdempotencyKey = idempotencyInput.value;

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );

    expect(
      await within(dialog).findByText(
        "A company with that name already exists.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        "Choose the existing company or use a more specific name.",
      ),
    ).toBeVisible();
    expect(companyName).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(within(dialog).getByLabelText("Company domain"), {
      target: { value: "archived.example" },
    });
    expect(
      within(dialog).getByText("A company with that name already exists."),
    ).toBeVisible();
    expect(idempotencyInput.value).toBe(failedIdempotencyKey);

    fireEvent.change(companyName, {
      target: { value: "Different Company" },
    });
    expect(
      within(dialog).queryByText("A company with that name already exists."),
    ).not.toBeInTheDocument();
    expect(companyName).toHaveAttribute("aria-invalid", "false");
    expect(idempotencyInput.value).not.toBe(failedIdempotencyKey);
  });

  it("rotates idempotency after correcting an archived inline Company collision", async () => {
    mocks.createRoleDraftAction.mockResolvedValue({
      code: "company-inactive",
      field: "newCompanyName",
      status: "error",
    });
    const dialog = renderDialog([]);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Add new company" }));
    const companyName = within(dialog).getByLabelText("Company name *");
    fireEvent.change(companyName, { target: { value: "Archived Company" } });
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding AE" },
    });
    const idempotencyInput = dialog.querySelector<HTMLInputElement>(
      'input[name="idempotencyKey"]',
    );
    if (idempotencyInput === null) {
      throw new Error("Create Role idempotency input is missing");
    }
    const failedIdempotencyKey = idempotencyInput.value;

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );
    expect(
      await within(dialog).findByText(
        "That company is no longer active. Choose another company.",
      ),
    ).toBeVisible();
    expect(companyName).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(companyName, {
      target: { value: "Different Company" },
    });
    expect(idempotencyInput.value).not.toBe(failedIdempotencyKey);
    expect(companyName).toHaveAttribute("aria-invalid", "false");
  });

  it("preserves the form and focuses paste fallback after URL extraction fails", async () => {
    mocks.createRoleDraftAction.mockResolvedValueOnce({
      code: "jd-blocked-destination",
      field: "jobDescription",
      status: "error",
    });
    const dialog = renderDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(await screen.findByRole("option", { name: /Acme/u }));
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding AE" },
    });
    fireEvent.change(within(dialog).getByLabelText("Hiring manager name"), {
      target: { value: "Ari Manager" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Use a URL" }));
    fireEvent.change(
      within(dialog).getByPlaceholderText("https://docs.google.com/…"),
      { target: { value: "https://localhost/private-job" } },
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );

    expect(
      await within(dialog).findByText(
        "That URL does not resolve to a public page. Paste the job description to continue.",
      ),
    ).toBeVisible();
    const paste = within(dialog).getByPlaceholderText(
      "Paste the job description",
    );
    await waitFor(() => expect(paste).toHaveFocus());
    expect(within(dialog).getByLabelText("Role title *")).toHaveValue(
      "Founding AE",
    );
    expect(within(dialog).getByLabelText("Hiring manager name")).toHaveValue(
      "Ari Manager",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Use a URL" }));
    expect(
      within(dialog).getByPlaceholderText("https://docs.google.com/…"),
    ).toHaveValue("https://localhost/private-job");
    expect(
      within(dialog).queryByText(
        "That URL does not resolve to a public page. Paste the job description to continue.",
      ),
    ).not.toBeInTheDocument();
  });

  it("submits an explicit omit intent from the URL failure fallback", async () => {
    mocks.createRoleDraftAction
      .mockResolvedValueOnce({
        code: "jd-timeout",
        field: "jobDescription",
        status: "error",
      })
      .mockResolvedValueOnce({ status: "idle" });
    const dialog = renderDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open company options" }),
    );
    fireEvent.click(await screen.findByRole("option", { name: /Acme/u }));
    fireEvent.change(within(dialog).getByLabelText("Role title *"), {
      target: { value: "Founding AE" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Use a URL" }));
    fireEvent.change(
      within(dialog).getByPlaceholderText("https://docs.google.com/…"),
      { target: { value: "https://jobs.example.test/slow" } },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create as Draft" }),
    );
    fireEvent.click(
      await within(dialog).findByRole("button", {
        name: "Create without a JD",
      }),
    );

    await waitFor(() =>
      expect(mocks.createRoleDraftAction).toHaveBeenCalledTimes(2),
    );
    const retry = mocks.createRoleDraftAction.mock.calls[1]?.[1];
    expect(retry).toBeInstanceOf(FormData);
    expect((retry as FormData).get("jobDescriptionFallback")).toBe("omit");
    expect((retry as FormData).get("jobDescriptionMode")).toBe("pasted_text");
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
