import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({ upload: vi.fn() }));

vi.mock("@/features/companies/company-logo-actions", () => ({
  uploadCompanyLogoAction: mocks.upload,
}));

import { companyLogoMaximumBytes } from "@provena/domain";

import englishMessages from "../../../../messages/en.json";

import { CompanyPageHeader } from "./company-page-header";

const copy = englishMessages.Product.Company.logo;
const companyId = "00000000-0000-4000-8000-000000000301";
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function renderHeader(logoVersion: string | null = null) {
  return renderWithIntl(
    <CompanyPageHeader
      companyId={companyId}
      companySlug="warp"
      logoVersion={logoVersion}
      name="Warp"
      primaryDomain={null}
      title={<span>Warp</span>}
    />,
  );
}

function fileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("no file input");
  return input;
}

function choose(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  fireEvent.change(input);
}

describe("CompanyPageHeader", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.upload.mockResolvedValue({ lockVersion: "0", status: "success" });
  });

  it("keeps the upload control outside the heading and names it for adding a logo", () => {
    renderHeader();

    expect(
      screen.getByRole("heading", { level: 1, name: "Warp" }),
    ).toBeVisible();
    const button = screen.getByRole("button", {
      name: "Upload a logo for Warp",
    });
    expect(button).toBeEnabled();
    expect(button.closest("h1")).toBeNull();
    expect(screen.getByText("W")).toBeVisible();
  });

  it("names the control for replacing an uploaded logo and draws it", () => {
    const { container } = renderHeader("2");

    expect(
      screen.getByRole("button", { name: "Replace the logo for Warp" }),
    ).toBeVisible();
    expect(
      container.querySelector('input[name="expectedLockVersion"]'),
    ).toHaveValue("2");
  });

  it("opens the file picker from the keyboard-reachable button and accepts only raster images", () => {
    const { container } = renderHeader();
    const input = fileInput(container);
    const click = vi.spyOn(input, "click");

    fireEvent.click(
      screen.getByRole("button", { name: "Upload a logo for Warp" }),
    );

    expect(click).toHaveBeenCalledOnce();
    expect(input).toHaveAttribute("accept", "image/png,image/jpeg,image/webp");
    expect(input).toHaveAttribute("tabindex", "-1");
  });

  it("submits the chosen file with the Company, an empty expected version and a key", async () => {
    const { container } = renderHeader();
    const file = new File([png], "logo.png", { type: "image/png" });

    await act(async () => {
      choose(fileInput(container), file);
    });

    await waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());
    const posted = mocks.upload.mock.calls[0]?.[1] as FormData;
    expect(posted.get("companyId")).toBe(companyId);
    expect(posted.get("companySlug")).toBe("warp");
    expect(posted.get("expectedLockVersion")).toBe("");
    expect(posted.get("idempotencyKey")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    // jsdom cannot attach a chosen file to a form; the browser suite proves
    // the bytes arrive.
    expect(posted.get("logoFile")).toBeInstanceOf(File);
    expect(await screen.findByText(copy.uploaded)).toBeVisible();
  });

  it("uses a fresh key for the next upload after one settles", async () => {
    const { container } = renderHeader();
    const file = new File([png], "logo.png", { type: "image/png" });

    await act(async () => {
      choose(fileInput(container), file);
    });
    await screen.findByText(copy.uploaded);
    await act(async () => {
      choose(fileInput(container), file);
    });

    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(2));
    const first = (mocks.upload.mock.calls[0]?.[1] as FormData).get(
      "idempotencyKey",
    );
    const second = (mocks.upload.mock.calls[1]?.[1] as FormData).get(
      "idempotencyKey",
    );
    expect(second).not.toBe(first);
  });

  it("refuses a file over the cap without submitting it", async () => {
    const { container } = renderHeader();
    const file = new File(
      [new Uint8Array(companyLogoMaximumBytes + 1)],
      "big.png",
      {
        type: "image/png",
      },
    );

    await act(async () => {
      choose(fileInput(container), file);
    });

    expect(screen.getByText(copy.errors.tooLarge)).toBeVisible();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it.each([
    ["unsupported", copy.errors.unsupported],
    ["conflict", copy.errors.conflict],
    ["company-inactive", copy.errors.companyInactive],
    ["forbidden", copy.errors.forbidden],
    ["unavailable", copy.errors.unavailable],
  ])("announces the %s refusal", async (code, message) => {
    mocks.upload.mockResolvedValueOnce({ code, status: "error" });
    const { container } = renderHeader();

    await act(async () => {
      choose(
        fileInput(container),
        new File([png], "logo.png", { type: "image/png" }),
      );
    });

    const shown = await screen.findByText(message);
    expect(shown.closest("[aria-live='polite']")).not.toBeNull();
  });

  it("disables the control and announces the upload while it is pending", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.upload.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { container } = renderHeader();

    await act(async () => {
      choose(
        fileInput(container),
        new File([png], "logo.png", { type: "image/png" }),
      );
    });

    const button = screen.getByRole("button", {
      name: "Upload a logo for Warp",
    });
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText(copy.uploading)).toBeVisible();

    await act(async () => {
      finish({ lockVersion: "0", status: "success" });
    });
    await waitFor(() => expect(button).toBeEnabled());
  });
});
