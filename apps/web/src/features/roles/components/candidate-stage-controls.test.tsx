import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  record: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/features/roles/candidate-stage-actions", () => ({
  recordCandidateStageAction: mocks.record,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { CandidateStageControls } from "./candidate-stage-controls";

const roleId = "11111111-1111-4111-8111-111111111111";
const candidacyId = "22222222-2222-4222-8222-222222222222";
const success = {
  status: "success",
  saved: {
    candidacyId,
    occurredAt: "2020-01-02T03:04:00.000Z",
    resultingLockVersion: "5",
    toState: "scheduled",
  },
} as const;
const dialogCopy = englishMessages.Product.Role.candidates.progress.dialog;
const errorCopy = englishMessages.Product.Role.candidates.progress.errors;

function render() {
  return renderWithIntl(
    <CandidateStageControls
      candidacyId={candidacyId}
      expectedLockVersion="4"
      fullName="Ada Stage"
      nextState="scheduled"
      roleId={roleId}
    />,
  );
}

function trigger() {
  return screen.getByRole("button", {
    name: "Record Scheduled stage for Ada Stage",
  });
}

async function openDialog() {
  await act(async () => {
    fireEvent.click(trigger());
  });
  return screen.getByRole("dialog");
}

function setTime(dialog: HTMLElement, value: string) {
  fireEvent.change(within(dialog).getByLabelText(dialogCopy.occurredAtLabel), {
    target: { value },
  });
}

async function save(dialog: HTMLElement) {
  await act(async () => {
    fireEvent.click(
      within(dialog).getByRole("button", { name: dialogCopy.save }),
    );
  });
}

function posted(index: number) {
  const data = mocks.record.mock.calls[index]?.[1] as FormData | undefined;
  if (data === undefined) throw new Error("Expected a stage request.");
  return Object.fromEntries(data.entries());
}

beforeEach(() => {
  mocks.record.mockReset();
  mocks.refresh.mockReset();
});

describe("CandidateStageControls", () => {
  it("names the next stage and the candidate on its button", () => {
    render();

    expect(trigger()).toHaveTextContent("Record scheduled");
    expect(trigger()).toBeEnabled();
  });

  it("opens with the time defaulted to now and an empty note", async () => {
    render();
    const dialog = await openDialog();

    expect(
      within(dialog).getByRole("heading", {
        name: "Record Scheduled stage for Ada Stage",
      }),
    ).toBeVisible();
    expect(
      (
        within(dialog).getByLabelText(
          dialogCopy.occurredAtLabel,
        ) as HTMLInputElement
      ).value,
    ).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u);
    expect(within(dialog).getByLabelText(dialogCopy.reasonLabel)).toHaveValue(
      "",
    );
    expect(within(dialog).getByText("0 of 1,000 characters")).toBeVisible();
  });

  it("posts exactly the seven fields, then closes and states what was recorded", async () => {
    mocks.record.mockResolvedValue(success);
    render();
    const dialog = await openDialog();
    setTime(dialog, "2020-01-02T03:04");
    fireEvent.change(within(dialog).getByLabelText(dialogCopy.reasonLabel), {
      target: { value: "  Phone screen booked " },
    });
    await save(dialog);

    expect(mocks.record).toHaveBeenCalledOnce();
    const data = posted(0);
    expect(Object.keys(data).sort()).toEqual([
      "candidacyId",
      "expectedLockVersion",
      "idempotencyKey",
      "occurredAt",
      "reason",
      "roleId",
      "toState",
    ]);
    expect(data).toMatchObject({
      candidacyId,
      expectedLockVersion: "4",
      occurredAt: new Date("2020-01-02T03:04").toISOString(),
      reason: "  Phone screen booked ",
      roleId,
      toState: "scheduled",
    });
    expect(data.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Scheduled stage recorded for Ada Stage",
    );
  });

  it("disables Save for a time in the future or a note over 1000 characters", async () => {
    render();
    const dialog = await openDialog();
    const saveButton = within(dialog).getByRole("button", {
      name: dialogCopy.save,
    });

    expect(saveButton).toBeEnabled();
    setTime(dialog, "2999-01-01T00:00");
    expect(saveButton).toBeDisabled();
    setTime(dialog, "2020-01-02T03:04");
    expect(saveButton).toBeEnabled();
    fireEvent.change(within(dialog).getByLabelText(dialogCopy.reasonLabel), {
      target: { value: "x".repeat(1001) },
    });
    expect(saveButton).toBeDisabled();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("keeps the dialog open on a refusal and offers a reload when the view is stale", async () => {
    mocks.record.mockResolvedValue({ status: "error", code: "conflict" });
    render();
    const dialog = await openDialog();
    setTime(dialog, "2020-01-02T03:04");
    await save(dialog);

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      errorCopy.conflict,
    );
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: errorCopy.reload }),
      );
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("uses a fresh key after a definitive refusal", async () => {
    mocks.record.mockResolvedValue({ status: "error", code: "invalid" });
    render();
    const dialog = await openDialog();
    setTime(dialog, "2020-01-02T03:04");
    await save(dialog);
    await save(dialog);

    expect(mocks.record).toHaveBeenCalledTimes(2);
    expect(posted(0).idempotencyKey).not.toBe(posted(1).idempotencyKey);
  });

  it("retries an unconfirmed save as the same request", async () => {
    mocks.record
      .mockResolvedValueOnce({ status: "error", code: "unavailable" })
      .mockResolvedValueOnce(success);
    render();
    const dialog = await openDialog();
    setTime(dialog, "2020-01-02T03:04");
    await save(dialog);

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      errorCopy.unavailable,
    );
    expect(
      within(dialog).queryByRole("button", { name: dialogCopy.save }),
    ).toBeNull();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: dialogCopy.retry }),
      );
    });

    expect(mocks.record).toHaveBeenCalledTimes(2);
    expect(posted(1)).toEqual(posted(0));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("treats a thrown action as unconfirmed rather than failed", async () => {
    mocks.record.mockRejectedValue(new Error("synthetic"));
    render();
    const dialog = await openDialog();
    setTime(dialog, "2020-01-02T03:04");
    await save(dialog);

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      errorCopy.unavailable,
    );
  });
});
