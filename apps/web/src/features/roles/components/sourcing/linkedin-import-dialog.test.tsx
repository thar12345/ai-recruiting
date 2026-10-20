import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  pollHold: vi.fn<(pending: boolean) => void>(),
}));
vi.mock("@/features/roles/linkedin-import-actions", () => ({
  importLinkedInProfilesAction: mocks.action,
}));
vi.mock("./sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => mocks.pollHold(pending),
}));

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { LinkedInImportDialog } from "./linkedin-import-dialog";

const copy = englishMessages.Product.Role.sourcing.linkedinImport;
const roleId = "11111111-1111-4111-8111-111111111111";
const threadId = "22222222-2222-4222-8222-222222222222";

function renderDialog(
  props: Partial<Parameters<typeof LinkedInImportDialog>[0]> = {},
) {
  return renderWithIntl(
    <LinkedInImportDialog roleId={roleId} threadId={threadId} {...props} />,
  );
}

function open(name: string = copy.action) {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("dialog");
}

function paste(value: string) {
  fireEvent.change(screen.getByLabelText(copy.dialog.label), {
    target: { value },
  });
}

async function submit() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: copy.dialog.submit }));
  });
}

describe("LinkedInImportDialog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.action.mockResolvedValue({
      duplicateCount: 0,
      importId: "33333333-3333-4333-8333-333333333333",
      status: "queued",
      urlCount: 1,
    });
  });

  it("opens from a button named for the action and says what importing does", () => {
    renderDialog();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const dialog = open();

    expect(dialog).toHaveAccessibleName(copy.dialog.title);
    expect(dialog).toHaveTextContent(copy.dialog.consequence);
    expect(screen.getByLabelText(copy.dialog.label)).toHaveValue("");
  });

  it("disables the trigger while another import is running", () => {
    renderDialog({ disabled: true });
    expect(screen.getByRole("button", { name: copy.action })).toBeDisabled();
  });

  it("names the retry and pre-fills the failed URLs", () => {
    renderDialog({
      initialUrls: [
        "https://www.linkedin.com/in/gone",
        "https://www.linkedin.com/in/slow",
      ],
      retryCount: 2,
    });

    const dialog = open("Retry 2 failed URLs");

    expect(dialog).toHaveTextContent(copy.dialog.retryDescription);
    expect(screen.getByLabelText(copy.dialog.label)).toHaveValue(
      "https://www.linkedin.com/in/gone\nhttps://www.linkedin.com/in/slow",
    );
  });

  it("posts the Role, chat, pasted text and one idempotency key, then closes", async () => {
    renderDialog();
    open();
    paste("https://www.linkedin.com/in/jane-doe");

    await submit();

    expect(mocks.action).toHaveBeenCalledOnce();
    const formData = mocks.action.mock.calls[0]?.[1] as FormData;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("threadId")).toBe(threadId);
    expect(formData.get("urls")).toBe("https://www.linkedin.com/in/jane-doe");
    expect(formData.get("idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/u);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("refuses an empty paste before calling the action", async () => {
    renderDialog();
    open();

    await submit();

    expect(mocks.action).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(copy.validation.empty);
    expect(screen.getByLabelText(copy.dialog.label)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("names each refused line and sends nothing", async () => {
    renderDialog();
    open();
    paste(
      "https://www.linkedin.com/in/jane-doe\nhttps://example.com/in/x\nnope",
    );

    await submit();

    expect(mocks.action).not.toHaveBeenCalled();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Line 2 is not a LinkedIn profile URL.");
    expect(alert).toHaveTextContent("Line 3 is not a LinkedIn profile URL.");
    expect(alert).not.toHaveTextContent("Line 1");
  });

  it("names a paste past the limit", async () => {
    renderDialog();
    open();
    paste(
      Array.from(
        { length: 51 },
        (_, index) => `https://www.linkedin.com/in/person-${index}`,
      ).join("\n"),
    );

    await submit();

    expect(mocks.action).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "past the limit of 50 profiles",
    );
  });

  it("keeps the dialog open and tells a refusal in words", async () => {
    mocks.action.mockResolvedValue({ code: "import-active", status: "error" });
    renderDialog();
    open();
    paste("https://www.linkedin.com/in/jane-doe");

    await submit();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.errors.importActive,
    );
  });

  it("keeps the pasted text after a refusal so it is not typed again", async () => {
    mocks.action.mockResolvedValue({ code: "unavailable", status: "error" });
    renderDialog();
    open();
    paste("https://www.linkedin.com/in/jane-doe");

    await submit();

    expect(screen.getByLabelText(copy.dialog.label)).toHaveValue(
      "https://www.linkedin.com/in/jane-doe",
    );
  });

  it("repeats one idempotency key for an unchanged retry and renews it after an edit", async () => {
    mocks.action.mockResolvedValue({ code: "unavailable", status: "error" });
    renderDialog();
    open();
    paste("https://www.linkedin.com/in/jane-doe");

    await submit();
    await submit();
    paste("https://www.linkedin.com/in/john-roe");
    await submit();

    const keys = mocks.action.mock.calls.map((call) =>
      (call[1] as FormData).get("idempotencyKey"),
    );
    expect(keys).toHaveLength(3);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("holds the status poll while a submit is pending", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.action.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderDialog();
    open();
    paste("https://www.linkedin.com/in/jane-doe");

    await submit();

    expect(mocks.pollHold).toHaveBeenLastCalledWith(true);
    expect(
      screen.getByRole("button", { name: copy.dialog.submitting }),
    ).toBeDisabled();
    await act(async () => {
      finish({ code: "unavailable", status: "error" });
    });
    expect(mocks.pollHold).toHaveBeenLastCalledWith(false);
  });
});
