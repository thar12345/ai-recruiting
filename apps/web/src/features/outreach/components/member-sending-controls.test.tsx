import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("../member-sending-control-actions", () => ({
  stopEnrollmentAction: vi.fn(),
  resumeEnrollmentAction: vi.fn(),
}));

import type {
  ResumeEnrollmentActionState,
  StopEnrollmentActionState,
} from "../member-sending-control-state";
import {
  ResumeEnrollmentControl,
  StopEnrollmentDialog,
} from "./member-sending-controls";

const roleId = "10000000-0000-4000-8000-000000000001";
const enrollmentId = "20000000-0000-4000-8000-000000000001";
const transitionId = "30000000-0000-4000-8000-000000000001";

describe("Stop Member sequence handoff", () => {
  it("confirms the exact consequence, submits exact ids and returns focus after acceptance", async () => {
    const action = vi.fn(
      async (
        _previous: StopEnrollmentActionState,
        formData: FormData,
      ): Promise<StopEnrollmentActionState> => {
        expect(Object.fromEntries(formData)).toEqual({ roleId, enrollmentId });
        return { status: "success", enrollmentId, transitionId };
      },
    );
    renderWithIntl(
      <StopEnrollmentDialog
        action={action}
        candidateName="Dana Fox"
        enrollmentId={enrollmentId}
        roleId={roleId}
      />,
    );
    const opener = screen.getByRole("button", { name: "Stop" });
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", {
      name: "Stop Dana Fox's sequence?",
    });
    expect(dialog).toHaveTextContent(
      "Nothing more is sent to them from this Role.",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Stop sequence" }),
    );
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(opener).toHaveFocus();
  });

  it("locks exits and suppresses a double submit while the request is pending", async () => {
    let settle: ((state: StopEnrollmentActionState) => void) | undefined;
    const action = vi.fn(
      () =>
        new Promise<StopEnrollmentActionState>((resolve) => {
          settle = resolve;
        }),
    );
    renderWithIntl(
      <StopEnrollmentDialog
        action={action}
        candidateName="Dana Fox"
        defaultOpen
        enrollmentId={enrollmentId}
        roleId={roleId}
      />,
    );
    const submit = screen.getByRole("button", { name: "Stop sequence" });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stopping…" })).toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stopping…" }));
    expect(action).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Close the Stop sequence dialog" }),
    ).toBeDisabled();
    await act(async () => {
      settle?.({ status: "error", code: "not_stoppable" });
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This sequence can no longer be stopped.",
    );
  });
});

describe("Resume Member sequence handoff", () => {
  it("keeps a disabled reason keyboard-focusable and never submits", () => {
    const action =
      vi.fn<
        (
          previous: ResumeEnrollmentActionState,
          formData: FormData,
        ) => Promise<ResumeEnrollmentActionState>
      >();
    renderWithIntl(
      <ResumeEnrollmentControl
        action={action}
        disabledReason="mailbox_not_releasable"
        enrollmentId={enrollmentId}
        roleId={roleId}
      />,
    );
    const button = screen.getByRole("button", { name: "Resume" });
    button.focus();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("This mailbox cannot send yet.");
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: "Enter" });
    expect(action).not.toHaveBeenCalled();
  });

  it("submits exact ids once and announces a controlled refusal", async () => {
    const action = vi.fn(
      async (
        _previous: ResumeEnrollmentActionState,
        formData: FormData,
      ): Promise<ResumeEnrollmentActionState> => {
        expect(Object.fromEntries(formData)).toEqual({ roleId, enrollmentId });
        return { status: "error", code: "held" };
      },
    );
    renderWithIntl(
      <ResumeEnrollmentControl
        action={action}
        enrollmentId={enrollmentId}
        roleId={roleId}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Another hold still prevents this candidate from sending.",
    );
  });

  it("disables Resume while its one request is pending", async () => {
    let settle: ((state: ResumeEnrollmentActionState) => void) | undefined;
    const action = vi.fn(
      () =>
        new Promise<ResumeEnrollmentActionState>((resolve) => {
          settle = resolve;
        }),
    );
    renderWithIntl(
      <ResumeEnrollmentControl
        action={action}
        enrollmentId={enrollmentId}
        roleId={roleId}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Resuming…" })).toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Resuming…" }));
    expect(action).toHaveBeenCalledOnce();
    await act(async () => {
      settle?.({ status: "success", enrollmentId, transitionId });
    });
  });
});
