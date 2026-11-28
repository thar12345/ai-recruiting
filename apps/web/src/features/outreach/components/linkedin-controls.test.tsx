import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  pause: vi.fn(),
  stop: vi.fn(),
  resume: vi.fn(),
  activate: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/features/outreach/linkedin-control-actions", () => ({
  pauseLinkedInRoleAction: mocks.pause,
  stopLinkedInEnrollmentAction: mocks.stop,
  resumeLinkedInRoleAction: mocks.resume,
  activateLinkedInRoleAction: mocks.activate,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
import {
  LinkedInEnrollmentControlStates,
  LinkedInRoleControls,
  LinkedInEnrollmentStop,
} from "./linkedin-controls";
import type {
  LinkedInControlData,
  LinkedInControlExecutionItem,
  LinkedInControlExecutionsView,
} from "../linkedin-control-view";
import { renderWithIntl } from "@/test/render-with-intl";
import { outreachRefreshIsBlocked } from "./members-refresher";
import messages from "../../../../messages/en.json";
const copy = messages.Product.Outreach.linkedinControls;
const roleId = "00000000-0000-4000-8000-000000000101";
const enrollmentId = "00000000-0000-4000-8000-000000000102";
const noExecutions: Extract<
  LinkedInControlExecutionsView,
  { status: "ready" }
> = {
  status: "ready",
  items: [],
  pendingPauseIntentCount: 0,
  summarizedStops: {
    observedPaused: 0,
    observedInactive: 0,
    noRemoteResource: 0,
  },
  reviewFingerprint: "sha256:empty",
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.pause.mockResolvedValue({ status: "success", outcome: "paused" });
  mocks.stop.mockResolvedValue({ status: "success", outcome: "stopping" });
  mocks.resume.mockResolvedValue({ status: "success", generation: 5 });
  mocks.activate.mockResolvedValue({ status: "success" });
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
  it("offers Pause again after another Member resumes the role", async () => {
    const running = (generation: number): LinkedInControlData => ({
      status: "ready",
      view: {
        generation,
        enabled: true,
        pauseKind: null,
        pausedAt: null,
        executions: noExecutions,
      },
    });
    const rendered = renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={running(4)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.pauseTrigger }));
    submit(copy.pauseConfirm);
    expect(await screen.findByText(copy.pauseRequested)).toBeVisible();
    rendered.rerender(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={running(5)}
      />,
    );
    expect(
      await screen.findByRole("button", { name: copy.pauseTrigger }),
    ).toBeVisible();
    expect(screen.queryByText(copy.pauseRequested)).not.toBeInTheDocument();
  });
  it("pauses only LinkedIn using its activation generation", async () => {
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={{
          status: "ready",
          view: {
            generation: 4,
            enabled: true,
            pauseKind: null,
            pausedAt: null,
            executions: noExecutions,
          },
        }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: copy.resume.trigger }),
    ).not.toBeInTheDocument();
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
  const notActivated: LinkedInControlData = {
    status: "ready",
    view: {
      generation: null,
      enabled: false,
      pauseKind: null,
      pausedAt: null,
      executions: noExecutions,
    },
  };
  const activation = {
    versionId: "00000000-0000-4000-8000-000000000201",
    senderContextId: "00000000-0000-4000-8000-000000000202",
    lockVersion: "3",
  };
  it("asks for a client review before a role can start LinkedIn outreach", () => {
    renderWithIntl(
      <LinkedInRoleControls
        roleId={roleId}
        data={notActivated}
        activation={null}
      />,
    );
    expect(screen.getByText(copy.activate.needsReview)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: copy.activate.trigger }),
    ).not.toBeInTheDocument();
  });
  it("starts LinkedIn outreach with the reviewed version and sender after confirmation", async () => {
    renderWithIntl(
      <LinkedInRoleControls
        roleId={roleId}
        data={notActivated}
        activation={activation}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.activate.trigger }),
    );
    expect(
      screen.getByRole("heading", { name: copy.activate.title }),
    ).toBeVisible();
    expect(mocks.activate).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: copy.activate.confirm }),
    );
    await waitFor(() => expect(mocks.activate).toHaveBeenCalledTimes(1));
    const form = mocks.activate.mock.calls[0]?.[1] as FormData;
    expect(form.get("roleId")).toBe(roleId);
    expect(form.get("versionId")).toBe(activation.versionId);
    expect(form.get("senderContextId")).toBe(activation.senderContextId);
    expect(form.get("lockVersion")).toBe("3");
    expect(form.get("idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/u);
    const status = await screen.findByText(copy.activate.activated);
    await waitFor(() => expect(status).toHaveFocus());
  });
  it("explains a refused activation and keeps the dialog open", async () => {
    mocks.activate.mockResolvedValue({
      status: "error",
      code: "sender_unavailable",
    });
    renderWithIntl(
      <LinkedInRoleControls
        roleId={roleId}
        data={notActivated}
        activation={activation}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.activate.trigger }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.activate.confirm }),
    );
    expect(
      await screen.findByText(copy.activate.errors.senderUnavailable),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: copy.activate.confirm }),
    ).toBeEnabled();
  });
  it("keeps not activated, unavailable and archived role states read-only", () => {
    const rendered = renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={{
          status: "ready",
          view: {
            generation: null,
            enabled: false,
            pauseKind: null,
            pausedAt: null,
            executions: noExecutions,
          },
        }}
      />,
    );
    expect(screen.getByText(copy.notActivated)).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rendered.rerender(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={{ status: "unavailable" }}
      />,
    );
    expect(screen.getByText(copy.unavailable)).toBeVisible();
    rendered.rerender(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={{
          status: "ready",
          view: {
            generation: 2,
            enabled: false,
            pauseKind: "role_archived",
            pausedAt: "2026-11-22T10:00:00.000Z",
            executions: noExecutions,
          },
        }}
      />,
    );
    expect(screen.getByText(copy.roleInactive)).toBeVisible();
    expect(screen.getByText(copy.remote.empty)).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

const stageId = "00000000-0000-4000-8000-000000000201";
function item(
  overrides: Partial<LinkedInControlExecutionItem>,
): LinkedInControlExecutionItem {
  return {
    executionId: crypto.randomUUID(),
    operation: "pause_campaign",
    stageId,
    enrollmentId: null,
    progress: "observed_paused",
    unknownReason: null,
    operatorReason: null,
    ...overrides,
  };
}
function paused(
  items: readonly LinkedInControlExecutionItem[],
  reviewFingerprint = "sha256:first",
  generation = 4,
  extra: Partial<
    Pick<
      Extract<LinkedInControlExecutionsView, { status: "ready" }>,
      "pendingPauseIntentCount" | "summarizedStops"
    >
  > = {},
): LinkedInControlData {
  return {
    status: "ready",
    view: {
      generation,
      enabled: false,
      pauseKind: "manual_pause",
      pausedAt: "2026-11-22T10:00:00.000Z",
      executions: { ...noExecutions, ...extra, items, reviewFingerprint },
    },
  };
}
const unknownStop = item({
  operation: "stop_lead",
  enrollmentId,
  progress: "unknown",
  unknownReason: "mutation_unresolved",
});
const unknownText = copy.remote.progress.unknown.replace(
  "{reason}",
  copy.remote.unknownReasons.mutationUnresolved,
);
function submitResume() {
  const form = screen
    .getByRole("button", { name: copy.resume.confirm })
    .closest("form");
  if (!form) throw new Error("Missing Resume form");
  fireEvent.submit(form);
}

describe("HeyReach control state", () => {
  it("labels every stage and candidate state in text", () => {
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused([
          item({}),
          item({ stageId: "00000000-0000-4000-8000-000000000202" }),
          item({
            stageId: "00000000-0000-4000-8000-000000000203",
            progress: "needs_review",
            operatorReason: "provider_rejected",
          }),
          unknownStop,
          item({
            operation: "stop_lead",
            enrollmentId: "00000000-0000-4000-8000-000000000105",
            stageId: null,
            progress: "needs_review",
            operatorReason: "participation_unresolved",
          }),
        ])}
      />,
    );
    const region = screen.getByRole("region", { name: copy.remote.title });
    expect(region).toHaveTextContent(
      `HeyReach campaign: ${copy.remote.progress.observedPaused}`,
    );
    expect(region).toHaveTextContent(
      `HeyReach campaign: ${copy.remote.progress.needsReview.replace("{reason}", copy.remote.operatorReasons.providerRejected)}`,
    );
    expect(region.textContent).not.toMatch(/Campaign \d/u);
    expect(region).toHaveTextContent(`1 candidate: ${unknownText}`);
    expect(region).toHaveTextContent(
      copy.remote.operatorReasons.participationUnresolved,
    );
    expect(region.textContent).not.toMatch(/stopped remotely|quiescen/iu);
  });

  it("labels retries, inactive readbacks, scope mismatches and summarized stops truthfully", () => {
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused(
          [
            item({ progress: "observed_inactive" }),
            item({
              progress: "unknown",
              unknownReason: "scope_mismatch",
            }),
            item({
              operation: "stop_lead",
              enrollmentId,
              progress: "retrying",
            }),
            item({
              operation: "stop_lead",
              enrollmentId: "00000000-0000-4000-8000-000000000106",
              progress: "unknown",
              unknownReason: "scope_mismatch",
            }),
          ],
          "sha256:first",
          4,
          {
            summarizedStops: {
              observedPaused: 2,
              observedInactive: 1,
              noRemoteResource: 0,
            },
          },
        )}
      />,
    );
    const region = screen.getByRole("region", { name: copy.remote.title });
    expect(region).toHaveTextContent(
      `HeyReach campaign: ${copy.remote.progress.observedInactive}`,
    );
    expect(region).toHaveTextContent(
      copy.remote.unknownReasons.scopeMismatchCampaign,
    );
    expect(region).toHaveTextContent(
      `1 candidate: ${copy.remote.progress.retrying}`,
    );
    expect(region).toHaveTextContent(
      copy.remote.unknownReasons.scopeMismatchLead,
    );
    expect(region).toHaveTextContent(
      `2 candidates: ${copy.remote.progress.observedPaused}`,
    );
    expect(region).toHaveTextContent(
      `1 candidate: ${copy.remote.progress.observedInactive}`,
    );
    expect(region).not.toHaveTextContent(copy.remote.progress.requested);
  });

  it("disables Resume while pause intents are still being prepared", () => {
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused([], "sha256:first", 4, { pendingPauseIntentCount: 2 })}
      />,
    );
    expect(
      screen.getByRole("region", { name: copy.remote.title }),
    ).toHaveTextContent("2 HeyReach pause requests are still being prepared.");
    expect(screen.queryByText(copy.remote.empty)).not.toBeInTheDocument();
    const resume = screen.getByRole("button", { name: copy.resume.trigger });
    expect(resume).toBeDisabled();
    expect(resume).toHaveAccessibleDescription(copy.resume.blockedPending);
  });

  it("keeps local controls when the HeyReach read is unavailable and blocks Resume", () => {
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={{
          status: "ready",
          view: {
            ...(paused([]) as Extract<LinkedInControlData, { status: "ready" }>)
              .view,
            executions: { status: "unavailable" },
          },
        }}
      />,
    );
    expect(screen.getByText(copy.remote.unavailable)).toBeVisible();
    expect(screen.getByText(copy.pauseRequested)).toBeVisible();
    const resume = screen.getByRole("button", { name: copy.resume.trigger });
    expect(resume).toBeDisabled();
    expect(resume).toHaveAccessibleDescription(copy.resume.blockedUnavailable);
  });

  it.each([
    "requested",
    "retrying",
    "sent",
    "acknowledged",
    "contradiction",
  ] as const)(
    "disables Resume with an explanation while a pause is %s",
    (progress) => {
      renderWithIntl(
        <LinkedInRoleControls
          activation={null}
          roleId={roleId}
          data={paused([item({ progress })])}
        />,
      );
      const resume = screen.getByRole("button", { name: copy.resume.trigger });
      expect(resume).toBeDisabled();
      expect(resume).toHaveAccessibleDescription(copy.resume.blockedInFlight);
      fireEvent.click(resume);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it("shows each candidate's HeyReach state on their Members row", () => {
    renderWithIntl(
      <LinkedInEnrollmentControlStates items={[unknownStop]}>
        {row("stopping")}
      </LinkedInEnrollmentControlStates>,
    );
    expect(screen.getByText(copy.stopRequested)).toBeVisible();
    expect(
      screen.getByText(copy.remote.enrollment.replace("{status}", unknownText)),
    ).toBeVisible();
  });
});

describe("Reviewed Resume", () => {
  it("requires explicit review and submits the reviewed fence without optimism", async () => {
    let resolve:
      ((value: { status: "success"; generation: number }) => void) | undefined;
    mocks.resume.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused([item({}), unknownStop])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.resume.trigger }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleName(copy.resume.title);
    expect(dialog).toHaveTextContent(copy.resume.description);
    expect(dialog).toHaveTextContent(`1 candidate: ${unknownText}`);
    expect(dialog).toHaveTextContent(copy.resume.notConfirmedPaused);
    expect(dialog.textContent).not.toMatch(/remain paused/iu);
    const confirm = screen.getByRole("button", { name: copy.resume.confirm });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription(copy.resume.confirmHint);
    fireEvent.click(
      screen.getByRole("checkbox", { name: copy.resume.confirmLabel }),
    );
    expect(confirm).toBeEnabled();
    submitResume();
    await waitFor(() => expect(mocks.resume).toHaveBeenCalledOnce());
    const form = mocks.resume.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(form.entries())).toEqual({
      roleId,
      expectedGeneration: "4",
      reviewFingerprint: "sha256:first",
      reviewed: "true",
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
    });
    expect(outreachRefreshIsBlocked()).toBe(true);
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.queryByText(copy.resume.resumed)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: copy.resume.pending }),
    ).toBeDisabled();
    await act(async () => resolve?.({ status: "success", generation: 5 }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(screen.getByText(copy.resume.resumed)).toHaveFocus(),
    );
    expect(
      screen.queryByRole("button", { name: copy.resume.trigger }),
    ).not.toBeInTheDocument();
    expect(mocks.pause).not.toHaveBeenCalled();
  });

  it("offers Resume with no review items and states nothing needs review", () => {
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused([item({})])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.resume.trigger }));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      copy.resume.noReviewItems,
    );
  });

  it("lists inactive results without claiming they were not confirmed paused", () => {
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused(
          [item({ progress: "observed_inactive" })],
          "sha256:first",
          4,
          {
            summarizedStops: {
              observedPaused: 0,
              observedInactive: 2,
              noRemoteResource: 0,
            },
          },
        )}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.resume.trigger }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      `HeyReach campaign: ${copy.remote.progress.observedInactive}`,
    );
    expect(dialog).toHaveTextContent(
      `2 candidates: ${copy.remote.progress.observedInactive}`,
    );
    expect(dialog).not.toHaveTextContent(copy.resume.notConfirmedPaused);
  });

  it("prompts a refresh on a stale review and starts a new reviewed command", async () => {
    mocks.resume.mockResolvedValue({ status: "error", code: "review_stale" });
    const rendered = renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused([unknownStop])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.resume.trigger }));
    fireEvent.click(
      screen.getByRole("checkbox", { name: copy.resume.confirmLabel }),
    );
    submitResume();
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        copy.resume.errors.reviewStale,
      ),
    );
    submitResume();
    await waitFor(() => expect(mocks.resume).toHaveBeenCalledTimes(2));
    const first = mocks.resume.mock.calls[0]?.[1] as FormData;
    const retry = mocks.resume.mock.calls[1]?.[1] as FormData;
    expect(retry.get("idempotencyKey")).toBe(first.get("idempotencyKey"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: copy.resume.confirm }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: copy.resume.refresh }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    rendered.rerender(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused(
          [
            {
              ...unknownStop,
              progress: "observed_paused",
              unknownReason: null,
            },
          ],
          "sha256:second",
        )}
      />,
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent(
      copy.resume.noReviewItems,
    );
    expect(
      screen.getByRole("heading", { name: copy.resume.reviewHeading }),
    ).toHaveFocus();
    expect(
      screen.getByRole("button", { name: copy.resume.confirm }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: copy.resume.confirmLabel }),
    );
    submitResume();
    await waitFor(() => expect(mocks.resume).toHaveBeenCalledTimes(3));
    const fresh = mocks.resume.mock.calls[2]?.[1] as FormData;
    expect(fresh.get("reviewFingerprint")).toBe("sha256:second");
    expect(fresh.get("idempotencyKey")).not.toBe(first.get("idempotencyKey"));
  });

  it.each([
    ["not_resumable", copy.resume.errors.notResumable, false],
    ["controls_in_flight", copy.resume.errors.controlsInFlight, true],
    ["conflict", copy.resume.errors.conflict, true],
    ["incomplete", copy.resume.errors.incomplete, false],
    ["unavailable", copy.resume.errors.unavailable, false],
  ] as const)("keeps the role paused on %s", async (code, text, refresh) => {
    mocks.resume.mockResolvedValue({ status: "error", code });
    renderWithIntl(
      <LinkedInRoleControls
        activation={null}
        roleId={roleId}
        data={paused([])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.resume.trigger }));
    fireEvent.click(
      screen.getByRole("checkbox", { name: copy.resume.confirmLabel }),
    );
    submitResume();
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(text),
    );
    expect(
      screen.queryByRole("button", { name: copy.resume.refresh }) !== null,
    ).toBe(refresh);
    expect(screen.queryByText(copy.resume.resumed)).not.toBeInTheDocument();
  });
});
