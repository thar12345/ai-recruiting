import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ pause: vi.fn(), stop: vi.fn() }));
vi.mock("@/features/outreach/linkedin-control-actions", () => ({
  pauseLinkedInRoleAction: mocks.pause,
  stopLinkedInEnrollmentAction: mocks.stop,
}));
import {
  LinkedInRoleControls,
  LinkedInEnrollmentStop,
} from "./linkedin-controls";
import { renderWithIntl } from "@/test/render-with-intl";
import { outreachRefreshIsBlocked } from "./members-refresher";
import messages from "../../../../messages/en.json";
const copy = messages.Product.Outreach.linkedinControls;
const roleId = "00000000-0000-4000-8000-000000000101";
const enrollmentId = "00000000-0000-4000-8000-000000000102";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.pause.mockResolvedValue({ status: "success", outcome: "paused" });
  mocks.stop.mockResolvedValue({ status: "success", outcome: "stopping" });
});
function row(
  status: "pending" | "active" | "paused" | "stopping" | "stopped" = "active",
) {
  return (
    <LinkedInEnrollmentStop
      roleId={roleId}
      enrollmentId={enrollmentId}
      status={status}
      candidateName="Synthetic candidate"
    />
  );
}
function submit(label: string) {
  const form = screen.getByRole("button", { name: label }).closest("form");
  if (!form) throw new Error("Missing control form");
  fireEvent.submit(form);
}
describe("LinkedIn local negative controls", () => {
  it.each(["pending", "active", "paused"] as const)(
    "offers one LinkedIn-specific stop for %s work",
    async (status) => {
      renderWithIntl(row(status));
      fireEvent.click(screen.getByRole("button", { name: copy.stopTrigger }));
      expect(screen.getByRole("dialog")).toHaveAccessibleName(
        copy.stopTitle.replace("{name}", "Synthetic candidate"),
      );
      submit(copy.stopConfirm);
      await waitFor(() => expect(mocks.stop).toHaveBeenCalledOnce());
      const form = mocks.stop.mock.calls[0]?.[1] as FormData;
      expect(Object.fromEntries(form.entries())).toMatchObject({
        roleId,
        enrollmentId,
        expectedStatus: status,
      });
      expect(form.has("companyId")).toBe(false);
      await waitFor(() =>
        expect(screen.getByText(copy.stopRequested)).toBeVisible(),
      );
      expect(
        screen.queryByRole("button", { name: copy.stopTrigger }),
      ).not.toBeInTheDocument();
      expect(mocks.pause).not.toHaveBeenCalled();
    },
  );
  it("keeps already-stopping read-only with no repeated confirmation", () => {
    renderWithIntl(row("stopping"));
    expect(screen.getByText(copy.stopRequested)).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(mocks.stop).not.toHaveBeenCalled();
  });
  it("announces proven local stop separately from a stop request", async () => {
    mocks.stop.mockResolvedValue({ status: "success", outcome: "stopped" });
    renderWithIntl(row());
    fireEvent.click(screen.getByRole("button", { name: copy.stopTrigger }));
    submit(copy.stopConfirm);
    await waitFor(() => expect(screen.getByText(copy.stopped)).toBeVisible());
    expect(screen.queryByText(copy.stopRequested)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status")).toHaveFocus());
  });
  it("shows conflicts inside confirmation and preserves the same retry pins/key", async () => {
    mocks.stop.mockResolvedValue({ status: "error", code: "conflict" });
    renderWithIntl(row());
    fireEvent.click(screen.getByRole("button", { name: copy.stopTrigger }));
    submit(copy.stopConfirm);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(copy.errors.conflict),
    );
    const first = mocks.stop.mock.calls[0]?.[1] as FormData;
    submit(copy.stopConfirm);
    await waitFor(() => expect(mocks.stop).toHaveBeenCalledTimes(2));
    const second = mocks.stop.mock.calls[1]?.[1] as FormData;
    expect(Object.fromEntries(second.entries())).toEqual(
      Object.fromEntries(first.entries()),
    );
  });
  it("blocks existing refresh predicate while stop is pending and cannot resubmit", async () => {
    let resolve:
      ((value: { status: "success"; outcome: "stopping" }) => void) | undefined;
    mocks.stop.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    renderWithIntl(row());
    fireEvent.click(screen.getByRole("button", { name: copy.stopTrigger }));
    submit(copy.stopConfirm);
    await waitFor(() =>
      expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true"),
    );
    expect(outreachRefreshIsBlocked()).toBe(true);
    expect(screen.getByRole("button", { name: copy.pending })).toBeDisabled();
    await act(async () =>
      resolve?.({ status: "success", outcome: "stopping" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
  it("pauses only LinkedIn using its activation generation", async () => {
    renderWithIntl(
      <LinkedInRoleControls
        roleId={roleId}
        data={{
          status: "ready",
          view: {
            generation: 4,
            enabled: true,
            pauseKind: null,
            pausedAt: null,
          },
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.pauseTrigger }));
    submit(copy.pauseConfirm);
    await waitFor(() => expect(mocks.pause).toHaveBeenCalledOnce());
    const form = mocks.pause.mock.calls[0]?.[1] as FormData;
    expect(form.get("expectedGeneration")).toBe("4");
    expect(form.get("roleId")).toBe(roleId);
    expect(mocks.stop).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByText(copy.pauseRequested)).toBeVisible(),
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
  it("keeps not activated, unavailable and archived role states read-only", () => {
    const rendered = renderWithIntl(
      <LinkedInRoleControls
        roleId={roleId}
        data={{
          status: "ready",
          view: {
            generation: null,
            enabled: false,
            pauseKind: null,
            pausedAt: null,
          },
        }}
      />,
    );
    expect(screen.getByText(copy.notActivated)).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rendered.rerender(
      <LinkedInRoleControls roleId={roleId} data={{ status: "unavailable" }} />,
    );
    expect(screen.getByText(copy.unavailable)).toBeVisible();
    rendered.rerender(
      <LinkedInRoleControls
        roleId={roleId}
        data={{
          status: "ready",
          view: {
            generation: 2,
            enabled: false,
            pauseKind: "role_archived",
            pausedAt: "2026-11-22T10:00:00.000Z",
          },
        }}
      />,
    );
    expect(screen.getByText(copy.roleInactive)).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
