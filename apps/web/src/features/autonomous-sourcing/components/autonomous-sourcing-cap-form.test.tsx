import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-cap-actions",
  () => ({
    setAutonomousSourcingMonthlyCapAction: (
      state: unknown,
      formData: FormData,
    ) => mocks.save(state, formData),
  }),
);

import englishMessages from "../../../../messages/en.json";
import {
  activityRoleId,
  screenActivityView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-activity-test-fixtures";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingCapForm } from "./autonomous-sourcing-cap-form";

const copy = englishMessages.Product.AutonomousSourcing.role.activity.cap;
const cap = screenActivityView.cap;
const resetsAt = screenActivityView.month.resetsAt;
const saved = { deferred: false, result: "saved", status: "success" } as const;

function show(overrides: Partial<typeof cap> = {}) {
  return renderWithIntl(
    <AutonomousSourcingCapForm
      cap={{ ...cap, ...overrides }}
      resetsAt={resetsAt}
      roleId={activityRoleId}
    />,
  );
}
const input = () =>
  screen.getByRole("textbox", { name: copy.label }) as HTMLInputElement;
const save = () => screen.getByRole("button", { name: copy.save });
const useDefault = () => screen.getByRole("button", { name: copy.useDefault });
type Posted = Readonly<Record<string, string>>;
function posted(call = 0): Posted {
  const formData = mocks.save.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

describe("AutonomousSourcingCapForm", () => {
  beforeEach(() => {
    mocks.save.mockReset();
    mocks.save.mockResolvedValue(saved);
  });

  it("shows the cap in force, says it is the default, and explains the cap", () => {
    show();
    expect(input()).toHaveValue("500");
    expect(
      screen.getByRole("heading", { name: copy.heading }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.description)).toBeInTheDocument();
    expect(
      screen.getByText("Right now: $500.00, the default for every Role."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Whole dollars from $1.00 to $10,000.00."),
    ).toBeInTheDocument();
  });

  it("says when the cap is the Role's own and disables going back to the default only when it already is", () => {
    show({ effectiveCapUsd: 50, monthlyCapUsd: 50 });
    expect(input()).toHaveValue("50");
    expect(
      screen.getByText("Right now: $50.00, set for this Role."),
    ).toBeInTheDocument();
    expect(useDefault()).toBeEnabled();
  });

  it("has nothing to reset when the Role already uses the default", () => {
    show();
    expect(useDefault()).toBeDisabled();
  });

  it("posts exactly the Role, the cap in whole dollars, the lock version and a fresh key", async () => {
    show();
    fireEvent.change(input(), { target: { value: "75" } });
    fireEvent.click(save());

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(Object.keys(posted()).sort()).toEqual([
      "expectedLockVersion",
      "idempotencyKey",
      "monthlyCapUsd",
      "roleId",
    ]);
    expect(posted()).toMatchObject({
      expectedLockVersion: "3",
      monthlyCapUsd: "75",
      roleId: activityRoleId,
    });
    expect(posted().idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("posts default from Use the default", async () => {
    show({ effectiveCapUsd: 50, monthlyCapUsd: 50 });
    fireEvent.click(useDefault());
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(posted()).toMatchObject({ monthlyCapUsd: "default" });
  });

  it.each([
    ["", copy.validation.empty],
    ["12.5", copy.validation.not_whole],
    ["$50", copy.validation.not_whole],
    ["-5", copy.validation.not_whole],
    ["0", "Use a cap from $1.00 to $10,000.00."],
    ["10001", "Use a cap from $1.00 to $10,000.00."],
  ])("refuses %j with a sentence and posts nothing", (typed, sentence) => {
    show();
    fireEvent.change(input(), { target: { value: typed } });
    fireEvent.click(save());

    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(input()).toHaveAttribute("aria-invalid", "true");
    expect(input().getAttribute("aria-describedby")).toContain(
      screen.getByText(sentence).id,
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("clears the sentence when the Member types again", () => {
    show();
    fireEvent.change(input(), { target: { value: "x" } });
    fireEvent.click(save());
    expect(screen.getByText(copy.validation.not_whole)).toBeInTheDocument();
    fireEvent.change(input(), { target: { value: "60" } });
    expect(
      screen.queryByText(copy.validation.not_whole),
    ).not.toBeInTheDocument();
    expect(input()).not.toHaveAttribute("aria-invalid");
  });

  it("announces a saved cap in the status region", async () => {
    show();
    fireEvent.change(input(), { target: { value: "75" } });
    fireEvent.click(save());
    expect(await screen.findByText(copy.saved)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(copy.saved);
  });

  it.each([
    [
      "a cap that paused the Role",
      { deferred: false, result: "paused", status: "success" },
      "Cap saved. This Role has already spent more than that this month, so it paused itself. It starts again on December 1, 2026 (UTC), or when the cap is raised.",
    ],
    [
      "a cap that cleared the pause",
      { deferred: false, result: "unpaused", status: "success" },
      copy.unpaused,
    ],
    [
      "a cap below the spend while work is open",
      { deferred: true, result: "saved", status: "success" },
      copy.savedDeferred,
    ],
    [
      "a cap that was already set",
      { deferred: false, result: "unchanged", status: "success" },
      copy.unchanged,
    ],
  ] as const)("says what %s did", async (_name, answer, sentence) => {
    mocks.save.mockResolvedValue(answer);
    show();
    fireEvent.change(input(), { target: { value: "1" } });
    fireEvent.click(save());
    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });

  it.each([
    ["invalid", copy.errors.invalid],
    ["not_found", copy.errors.not_found],
    ["not_switched_on", copy.errors.not_switched_on],
    ["state_conflict", copy.errors.state_conflict],
    ["unavailable", copy.errors.unavailable],
  ] as const)(
    "says why a %s answer refused the cap",
    async (code, sentence) => {
      mocks.save.mockResolvedValue({ code, status: "error" });
      show();
      fireEvent.change(input(), { target: { value: "75" } });
      fireEvent.click(save());
      expect(await screen.findByText(sentence)).toBeInTheDocument();
    },
  );

  it("repeats the request with the same key after an answer that never arrived, and uses a new one for another cap", async () => {
    mocks.save.mockResolvedValue({ code: "unavailable", status: "error" });
    show();
    fireEvent.change(input(), { target: { value: "75" } });
    fireEvent.click(save());
    await screen.findByText(copy.errors.unavailable);
    fireEvent.change(input(), { target: { value: "75" } });
    fireEvent.click(save());
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(posted(1).idempotencyKey).toBe(posted(0).idempotencyKey);
    await screen.findByText(copy.errors.unavailable);
    fireEvent.change(input(), { target: { value: "80" } });
    fireEvent.click(save());
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(3));
    expect(posted(2).idempotencyKey).not.toBe(posted(0).idempotencyKey);
  });

  it("uses a new key after the database answered, even to refuse", async () => {
    mocks.save.mockResolvedValue({ code: "state_conflict", status: "error" });
    show();
    fireEvent.change(input(), { target: { value: "75" } });
    fireEvent.click(save());
    await screen.findByText(copy.errors.state_conflict);
    fireEvent.change(input(), { target: { value: "75" } });
    fireEvent.click(save());
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(posted(1).idempotencyKey).not.toBe(posted(0).idempotencyKey);
  });

  it("is disabled with its reason for a Role that was never switched on", () => {
    show({ enabled: false, hasSettings: false, lockVersion: "0" });
    expect(input()).toBeDisabled();
    expect(save()).toBeDisabled();
    expect(useDefault()).toBeDisabled();
    const reason = screen.getByText(copy.notSwitchedOn);
    expect(input().getAttribute("aria-describedby")).toContain(reason.id);
  });

  it("is keyboard operable: Enter in the field saves", async () => {
    show();
    fireEvent.change(input(), { target: { value: "75" } });
    fireEvent.submit(input().closest("form")!);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  });
});
