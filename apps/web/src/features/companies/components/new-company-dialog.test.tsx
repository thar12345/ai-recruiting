import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));
vi.mock("@/features/companies/company-creation-actions", () => ({
  createCompanyAction: mocks.create,
}));
import { NewCompanyDialog } from "./new-company-dialog";
const copy = englishMessages.Product.Companies.create;
const training = englishMessages.Product.Roles.create.company.trainingUse;
async function open() {
  renderWithIntl(<NewCompanyDialog />);
  fireEvent.click(screen.getByRole("button", { name: copy.trigger }));
  return screen.findByRole("dialog", { name: copy.title });
}
async function fill() {
  await open();
  fireEvent.change(screen.getByLabelText(copy.name), {
    target: { value: "Acme" },
  });
  fireEvent.change(screen.getByLabelText(copy.domain), {
    target: { value: "acme.example" },
  });
}
function submit() {
  fireEvent.click(screen.getByRole("button", { name: copy.submit }));
}
describe("NewCompanyDialog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.create.mockResolvedValue({ status: "success", companySlug: "acme" });
  });
  it("opens a labelled dialog with training consent unchecked", async () => {
    await open();
    expect(
      screen.getByRole("checkbox", { name: training.label }),
    ).not.toBeChecked();
    expect(screen.getByLabelText(copy.domain)).toHaveAccessibleDescription(
      copy.domainHelp,
    );
    expect(
      screen.getByRole("button", {
        name: englishMessages.Product.Common.close,
      }),
    ).toBeVisible();
  });
  it("creates with explicit denied policy and navigates to its Brain", async () => {
    await fill();
    submit();
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/companies/acme"),
    );
    const f = mocks.create.mock.calls[0]?.[1];
    expect(f.get("name")).toBe("Acme");
    expect(f.get("primaryDomain")).toBe("acme.example");
    expect(f.get("trainingUse")).toBe("denied");
  });
  it("records opt-in only after checking the existing consent control", async () => {
    await fill();
    fireEvent.click(screen.getByRole("checkbox", { name: training.label }));
    submit();
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    expect(mocks.create.mock.calls[0]?.[1].get("trainingUse")).toBe("allowed");
  });
  it("starts the next Company with blank details and fresh denied consent", async () => {
    await fill();
    fireEvent.click(screen.getByRole("checkbox", { name: training.label }));
    submit();
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/companies/acme"),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: copy.title }),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: copy.trigger }));
    await screen.findByRole("dialog", { name: copy.title });
    expect(screen.getByLabelText(copy.name)).toHaveValue("");
    expect(screen.getByLabelText(copy.domain)).toHaveValue("");
    expect(
      screen.getByRole("checkbox", { name: training.label }),
    ).not.toBeChecked();
  });
  it("identifies the invalid domain without marking the valid company name", async () => {
    mocks.create.mockResolvedValue({ status: "error", code: "invalid" });
    await fill();
    fireEvent.change(screen.getByLabelText(copy.domain), {
      target: { value: "https://acme.example/path" },
    });
    submit();
    await screen.findByText(copy.errors.invalid);
    expect(screen.getByLabelText(copy.domain)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText(copy.name)).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    expect(screen.getByLabelText(copy.domain)).toHaveAccessibleDescription(
      `${copy.domainHelp} ${copy.errors.invalid}`,
    );
  });
  it("keeps failed input and reuses its key for an unchanged retry", async () => {
    mocks.create.mockResolvedValue({ status: "error", code: "unavailable" });
    await fill();
    submit();
    await screen.findByText(copy.errors.unavailable);
    const first = mocks.create.mock.calls[0]?.[1].get("idempotencyKey");
    expect(screen.getByLabelText(copy.name)).toHaveValue("Acme");
    submit();
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls[1]?.[1].get("idempotencyKey")).toBe(first);
    expect(mocks.push).not.toHaveBeenCalled();
  });
  it("gives changed input a new key after a refusal", async () => {
    mocks.create.mockResolvedValue({ status: "error", code: "duplicate" });
    await fill();
    submit();
    await screen.findByText(copy.errors.duplicate);
    const first = mocks.create.mock.calls[0]?.[1].get("idempotencyKey");
    fireEvent.change(screen.getByLabelText(copy.name), {
      target: { value: "Other" },
    });
    submit();
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls[1]?.[1].get("idempotencyKey")).not.toBe(
      first,
    );
  });
  it("prevents repeat submission and closing while the save is pending", async () => {
    mocks.create.mockReturnValue(new Promise(() => {}));
    await fill();
    submit();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: copy.pending })).toBeDisabled(),
    );
    expect(screen.getByLabelText(copy.name)).toBeDisabled();
    expect(
      screen.getByRole("button", {
        name: englishMessages.Product.Common.cancel,
      }),
    ).toBeDisabled();
  });
});
