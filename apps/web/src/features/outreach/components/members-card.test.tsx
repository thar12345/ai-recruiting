vi.mock("@/features/outreach/linkedin-control-actions", () => ({
  pauseLinkedInRoleAction: vi.fn(),
  stopLinkedInEnrollmentAction: vi.fn(),
}));
import type { Route } from "next";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CampaignPublicationRequest } from "@provena/domain";

const mocks = vi.hoisted(() => ({
  router: { refresh: vi.fn(), prefetch: vi.fn() },
  search: "",
  dismissMembersBatchAction: vi.fn(),
  publishCampaignMembersAction: vi.fn(),
  loadReadyPoolAction: vi.fn(),
  retryEnrichmentBatchAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => "/roles/00000000-0000-4000-8000-000000000301/outreach",
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/features/outreach/members-actions", () => ({
  dismissMembersBatchAction: mocks.dismissMembersBatchAction,
  publishCampaignMembersAction: mocks.publishCampaignMembersAction,
}));
vi.mock("@/features/outreach/publish-selection-actions", () => ({
  loadReadyPoolAction: mocks.loadReadyPoolAction,
}));
vi.mock("@/features/outreach/enrichment-actions", () => ({
  retryEnrichmentBatchAction: mocks.retryEnrichmentBatchAction,
}));
vi.mock("@/features/outreach/member-sending-control-actions", () => ({
  stopEnrollmentAction: vi.fn(),
  resumeEnrollmentAction: vi.fn(),
}));

import {
  membersBatchId,
  memberFixture,
  membersNow,
  membersRoleId,
  membersSnapshot,
} from "@/test/members-fixture";
import {
  candidate,
  candidateId,
  published,
} from "@/test/publish-selection-fixture";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  toMembersView,
  type MembersData,
  type MembersView,
  type MemberView,
} from "../members-view-model";
import { MembersCard, MembersSkeleton } from "./members-card";

function view(overrides: Partial<MembersView> = {}): MembersView {
  const initial = toMembersView(
    membersSnapshot(),
    { outcome: "unavailable" },
    membersNow,
    null,
  );
  return {
    ...initial,
    batches:
      initial.batches.status === "available"
        ? {
            ...initial.batches,
            value: initial.batches.value.map((batch) => ({
              ...batch,
              dismissed: true,
            })),
          }
        : initial.batches,
    ...overrides,
  };
}
function data(overrides: Partial<MembersView> = {}): MembersData {
  return { status: "ready", view: view(overrides) };
}
function advance(milliseconds = 20_000) {
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
}

describe("persisted Members card", () => {
  beforeEach(() => {
    mocks.search = "";
    mocks.dismissMembersBatchAction.mockResolvedValue({
      status: "success",
      batchId: membersBatchId,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders stored identity, four semantic columns and no inactive mutation controls", () => {
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    expect(screen.getByRole("region", { name: "Members" })).toBeVisible();
    expect(
      screen.getByRole("table", { name: "Stored candidates in this campaign" }),
    ).toBeVisible();
    expect(
      screen.getAllByRole("columnheader").map((cell) => cell.textContent),
    ).toEqual(["Candidate", "Status", "Detail", "What now"]);
    expect(screen.getByText("Synthetic candidate 1")).toBeVisible();
    expect(screen.getByText("Finding email")).toBeVisible();
    // Publish is now the one live entry in this header; the rest stay inactive
    // until their own slices land.
    expect(screen.getByRole("button", { name: "Publish more" })).toBeVisible();
    for (const name of [
      /export to/i,
      /download/i,
      /^stop$/i,
      /^resume$/i,
      /retry batch/i,
    ])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(
      screen.queryByText(/taking longer than usual/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/email hit rate/i)).not.toBeInTheDocument();
  });

  it.each([
    [
      "all_mailboxes_halted",
      "Not sending — every mailbox on this Role is paused.",
    ],
    [
      "provider_disconnected",
      "Not sending — the Instantly connection is disconnected.",
    ],
  ] as const)(
    "renders persisted whole-Role Sending reason %s",
    (reason, copy) => {
      renderWithIntl(
        <MembersCard
          data={data({
            preLaunch: false,
            sendingAvailable: true,
            notSendingReason: reason,
          })}
          gate="open"
        />,
      );
      expect(screen.getByText(copy)).toBeVisible();
    },
  );

  it("renders PS0 no-sequence and PS3 exact review copy without duplicating the Sequence pill", () => {
    const empty = {
      ...view(),
      total: 0,
      rows: [],
      pending: false,
      summary: { kind: "empty" as const, readyCount: 3 },
    };
    const rendered = renderWithIntl(
      <MembersCard
        data={{ status: "ready", view: empty }}
        gate="no_sequence"
      />,
    );
    expect(
      screen.getByText("Draft or write the sequence first."),
    ).toBeVisible();
    rendered.rerender(
      <MembersCard
        data={{ status: "ready", view: empty }}
        gate="review_needed"
      />,
    );
    expect(
      screen.getByText(
        "Client review needed before publishing — mark the current sequence as client-reviewed first.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("Review needed", { exact: true }),
    ).not.toBeInTheDocument();
  });

  it.each([0, 31, null])(
    "renders the real empty Ready pool count %j",
    (readyCount) => {
      renderWithIntl(
        <MembersCard
          data={data({
            total: 0,
            rows: [],
            pending: false,
            summary: { kind: "empty", readyCount },
          })}
          gate="open"
        />,
      );
      expect(
        screen.getByText(
          readyCount === null
            ? /Ready pool unavailable/
            : readyCount === 0
              ? /No candidates in the Ready pool yet/
              : /31 approved candidates are in the Ready pool/,
        ),
      ).toBeVisible();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    },
  );

  it("uses the Sequence card's Brain lock and reveals no member rows or controls", () => {
    renderWithIntl(<MembersCard data={data()} gate="brain_locked" />);
    expect(
      screen.getByText("The Role Brain is not approved yet"),
    ).toBeVisible();
    expect(screen.queryByText("Synthetic candidate 1")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps archived rows/history readable even with a stale Brain, with no dismissal", () => {
    renderWithIntl(
      <MembersCard
        data={data({ archived: true, summary: { kind: "archived", total: 1 } })}
        gate="brain_locked"
      />,
    );
    expect(screen.getByText("Synthetic candidate 1")).toBeVisible();
    expect(
      screen.getByText(
        "This Role is archived, so nothing more can be published to it.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Batches" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Dismiss summary" }),
    ).not.toBeInTheDocument();
  });

  it("renders a loading skeleton and an independently retryable failure", () => {
    const rendered = renderWithIntl(<MembersSkeleton />);
    expect(screen.getByRole("region", { name: "Members" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(
      rendered.container.querySelectorAll('[data-slot="skeleton"]'),
    ).toHaveLength(6);
    rendered.rerender(
      <MembersCard data={{ status: "unavailable" }} gate="unavailable" />,
    );
    expect(screen.getByText("Members could not be loaded")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });

  it("shows Sending status unavailable rather than completed/replied without a facet", () => {
    const snapshot = membersSnapshot([
      memberFixture(1, { status: "completed" }),
    ]);
    renderWithIntl(
      <MembersCard
        data={{
          status: "ready",
          view: toMembersView(
            {
              ...snapshot,
              base: { ...snapshot.base, campaignStatus: "launched" },
            },
            { outcome: "unavailable" },
            membersNow,
            null,
          ),
        }}
        gate="open"
      />,
    );
    expect(screen.getAllByText("Status unavailable").length).toBeGreaterThan(0);
    expect(
      screen.queryByText("Replied", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Completed · no response"),
    ).not.toBeInTheDocument();
  });

  it("preserves page and other query operands without sorting the reader's rows", () => {
    mocks.search = "membersPage=2&context=kept";
    const initial = view();
    const first = initial.rows[0]!;
    renderWithIntl(
      <MembersCard
        data={data({
          total: 101,
          page: 2,
          pageCount: 3,
          rows: [
            { ...first, id: "z", fullName: "Zoe" },
            { ...first, id: "a", fullName: "Ada" },
          ],
        })}
        gate="open"
      />,
    );
    expect(
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0]?.textContent),
    ).toEqual([expect.stringContaining("Zoe"), expect.stringContaining("Ada")]);
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      `/roles/${membersRoleId}/outreach?membersPage=3&context=kept`,
    );
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      `/roles/${membersRoleId}/outreach?context=kept`,
    );
    expect(screen.getByText("Page 2 of 3 · 101 members")).toBeVisible();
  });

  it("keeps campaign totals and recovery navigation on an empty requested page", () => {
    renderWithIntl(
      <MembersCard
        data={data({
          total: 101,
          page: 4,
          pageCount: 3,
          rows: [],
          summary: {
            kind: "members",
            total: 101,
            counts: [{ bucket: "still_finding", count: 101 }],
            phase: "working",
            acknowledgeBouncesToken: null,
          },
        })}
        gate="open"
      />,
    );
    expect(screen.getByText("101 members")).toBeVisible();
    expect(screen.getByText(/No members on this page/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      expect.stringContaining("membersPage=3"),
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("isolates failed disclosures and retains their open state and focused trigger across refresh", () => {
    const rendered = renderWithIntl(
      <MembersCard
        data={data({ batches: { status: "unavailable" } })}
        gate="open"
      />,
    );
    const trigger = screen.getByRole("button", { name: "Batches" });
    fireEvent.click(trigger);
    trigger.focus();
    expect(screen.getByText("Batches could not be loaded")).toBeVisible();
    rendered.rerender(
      <MembersCard
        data={data({ batches: { status: "unavailable" } })}
        gate="open"
      />,
    );
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Synthetic candidate 1")).toBeVisible();
  });

  it("dismisses only the newest summary, focuses the heading and preserves named exclusions in Batches", async () => {
    const initial = view();
    if (initial.batches.status !== "available")
      throw new Error("Missing fixture batches");
    const latest = {
      ...initial.batches.value[0]!,
      dismissed: false,
      exclusions: [
        {
          candidacyId: "excluded",
          fullName: "Saved excluded candidate",
          reason: "suppressed" as const,
        },
      ],
    };
    const older = {
      ...latest,
      id: "older",
      exclusions: [],
      confirmedAt: "2026-09-01T12:00:00.000Z",
    };
    const next = data({
      batches: { status: "available", value: [latest, older] },
    });
    renderWithIntl(<MembersCard data={next} gate="open" />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss summary" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Latest batch" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Members" })).toHaveFocus(),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Summary dismissed. The batch and its exclusions remain in Batches.",
    );
    expect(mocks.dismissMembersBatchAction).toHaveBeenCalledOnce();
    const posted = mocks.dismissMembersBatchAction.mock.calls[0]?.[1];
    expect(posted).toBeInstanceOf(FormData);
    expect(Array.from(posted.keys())).toEqual(["roleId", "batchId"]);
    fireEvent.click(screen.getByRole("button", { name: "Batches" }));
    expect(screen.getByText("Saved excluded candidate")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Dismiss summary" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the banner and stored history intact on a dismissal failure", async () => {
    mocks.dismissMembersBatchAction.mockResolvedValue({
      status: "error",
      code: "unavailable",
    });
    const initial = toMembersView(
      membersSnapshot(),
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    renderWithIntl(
      <MembersCard data={{ status: "ready", view: initial }} gate="open" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss summary" }));
    await waitFor(() =>
      expect(
        screen.getByText(/The summary could not be dismissed. Try again/),
      ).toBeVisible(),
    );
    expect(
      screen.getByRole("complementary", { name: "Latest batch" }),
    ).toBeVisible();
  });

  it("does not announce old acknowledgements on initial render", () => {
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("retains the dismissal acknowledgement if a refreshed latest batch replaces the submitted banner", async () => {
    let finish:
      ((value: { status: "success"; batchId: string }) => void) | undefined;
    mocks.dismissMembersBatchAction.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const original = toMembersView(
      membersSnapshot(),
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    const rendered = renderWithIntl(
      <MembersCard data={{ status: "ready", view: original }} gate="open" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss summary" }));
    await waitFor(() =>
      expect(mocks.dismissMembersBatchAction).toHaveBeenCalledOnce(),
    );
    if (original.batches.status !== "available")
      throw new Error("Missing fixture batch");
    rendered.rerender(
      <MembersCard
        data={{
          status: "ready",
          view: {
            ...original,
            batches: {
              status: "available",
              value: [
                { ...original.batches.value[0]!, id: "newer-batch" },
                { ...original.batches.value[0]!, dismissed: true },
              ],
            },
          },
        }}
        gate="open"
      />,
    );
    await act(async () => {
      finish?.({ status: "success", batchId: membersBatchId });
    });
    expect(screen.getByRole("heading", { name: "Members" })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Summary dismissed. The batch and its exclusions remain in Batches.",
    );
    expect(
      screen.getByRole("complementary", { name: "Latest batch" }),
    ).toBeVisible();
  });

  it("serializes automatic and manual refresh requests under one card owner", async () => {
    vi.useFakeTimers();
    let complete: (() => void) | undefined;
    const inFlight = () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      });
    mocks.router.refresh
      .mockImplementationOnce(inFlight)
      .mockImplementationOnce(inFlight);
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    advance();
    const refresh = screen.getByRole("button", { name: "Refresh members" });
    expect(refresh).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
    fireEvent.click(refresh);
    expect(screen.getByText("Updating…")).toBeInTheDocument();
    advance(60_000);
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    await act(async () => {
      complete?.();
    });
    expect(refresh).toHaveAttribute("aria-disabled", "false");
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
    await act(async () => {
      complete?.();
    });
  });

  it("leaves refresh on return to the tab to the Sending card while members are pending", () => {
    vi.useFakeTimers();
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });

  it("polls at 20 seconds, pauses for any open dialog/sheet, then stops without pending members", () => {
    vi.useFakeTimers();
    const rendered = renderWithIntl(<MembersCard data={data()} gate="open" />);
    advance(19_999);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    document.body.append(overlay);
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    overlay.remove();
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
    rendered.rerender(
      <MembersCard data={data({ pending: false })} gate="open" />,
    );
    advance(60_000);
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
    rendered.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refreshes active Sending while its setup read is unavailable and stops when that fallback is removed", () => {
    vi.useFakeTimers();
    const rendered = renderWithIntl(
      <MembersCard
        data={data({ pending: false, preLaunch: false })}
        gate="open"
        refreshSending
      />,
    );
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    rendered.rerender(
      <MembersCard
        data={data({ pending: false, preLaunch: false, campaignPaused: true })}
        gate="review_needed"
        refreshSending
      />,
    );
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
    rendered.rerender(
      <MembersCard
        data={data({ pending: false, preLaunch: false, archived: true })}
        gate="open"
      />,
    );
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
  });

  it("re-checks settled provider evidence every 5 minutes and on return to the tab, announcing only a manual refresh", async () => {
    vi.useFakeTimers();
    const settle: (() => void)[] = [];
    mocks.router.refresh.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settle.push(resolve);
        }),
    );
    const finish = async () => {
      await act(async () => {
        settle.shift()?.();
      });
    };
    renderWithIntl(
      <MembersCard
        data={data({ pending: false, preLaunch: false, archived: true })}
        gate="open"
        sendingLapseMilliseconds={3_600_000}
      />,
    );
    advance(299_999);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
    await finish();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
    await finish();

    fireEvent.click(screen.getByRole("button", { name: "Refresh members" }));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(3);
    expect(screen.getByText("Updating…")).toBeInTheDocument();
    await finish();
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
  });

  it("re-checks a confirmed stop just after its readback lapses and clears its timers on unmount", () => {
    vi.useFakeTimers();
    const rendered = renderWithIntl(
      <MembersCard
        data={data({ pending: false, preLaunch: false, archived: true })}
        gate="open"
        sendingLapseMilliseconds={90_000}
      />,
    );
    advance(90_999);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
    rendered.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries a lapse re-check that an open dialog blocked at the waiting poll's cadence", () => {
    vi.useFakeTimers();
    renderWithIntl(
      <MembersCard
        data={data({ pending: false, preLaunch: false, archived: true })}
        gate="open"
        sendingLapseMilliseconds={90_000}
      />,
    );
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    document.body.append(overlay);
    advance(91_000);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    overlay.remove();
    advance(19_999);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });

  it("clears a blocked lapse re-check's retry on unmount", () => {
    vi.useFakeTimers();
    const rendered = renderWithIntl(
      <MembersCard
        data={data({ pending: false, preLaunch: false, archived: true })}
        gate="open"
        sendingLapseMilliseconds={90_000}
      />,
    );
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    document.body.append(overlay);
    advance(91_000);
    rendered.unmount();
    overlay.remove();
    expect(vi.getTimerCount()).toBe(0);
    advance(60_000);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
  });

  it("re-checks a lapse seconds away just after it, and one already due no sooner than the waiting poll", () => {
    vi.useFakeTimers();
    const soon = renderWithIntl(
      <MembersCard
        data={data({ pending: false, preLaunch: false, archived: true })}
        gate="open"
        sendingLapseMilliseconds={5_000}
      />,
    );
    advance(5_999);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    soon.unmount();
    mocks.router.refresh.mockClear();
    renderWithIntl(
      <MembersCard
        data={data({ pending: false, preLaunch: false, archived: true })}
        gate="open"
        sendingLapseMilliseconds={0}
      />,
    );
    advance(19_999);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });

  it("pauses automatic refresh while the sequence has unsaved changes", () => {
    vi.useFakeTimers();
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    const editor = document.createElement("form");
    editor.setAttribute("data-outreach-dirty", "true");
    document.body.append(editor);
    advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    editor.setAttribute("data-outreach-dirty", "false");
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    editor.remove();
  });

  it("refreshes persisted campaign progress when its Members read is unavailable", () => {
    vi.useFakeTimers();
    renderWithIntl(
      <MembersCard
        data={{ status: "unavailable" }}
        gate="unavailable"
        refreshSending
      />,
    );
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });

  it("pauses automatic refresh during a Sending mutation", () => {
    vi.useFakeTimers();
    const rendered = renderWithIntl(
      <>
        <form data-outreach-mutation aria-busy="true" />
        <MembersCard
          data={data({ pending: false, preLaunch: false })}
          gate="open"
          refreshSending
        />
      </>,
    );
    advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    rendered.rerender(
      <MembersCard
        data={data({ pending: false, preLaunch: false })}
        gate="open"
        refreshSending
      />,
    );
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });

  it("shows Role-wide unmatched replies even when there are no campaign members", () => {
    renderWithIntl(
      <MembersCard
        data={data({
          total: 0,
          rows: [],
          pending: false,
          unmatchedReplies: 2,
          summary: { kind: "empty", readyCount: 0 },
        })}
        gate="open"
      />,
    );
    expect(screen.getByText(/2 email replies await a match/u)).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("links unmatched replies to Triage only when the inbox is open", () => {
    const href =
      "/triage?tab=unmatched&role=11111111-1111-4111-8111-111111111111";
    renderWithIntl(
      <MembersCard
        data={data({ unmatchedReplies: 2 })}
        gate="open"
        triageUnmatchedHref={href as Route}
      />,
    );
    expect(
      screen.getByRole("link", { name: "2 unmatched replies → Triage" }),
    ).toHaveAttribute("href", href);
    expect(
      screen.queryByText(/Reply matching is not available here yet/u),
    ).not.toBeInTheDocument();
  });

  it("does not poll a hidden page, hidden closed overlay, or active dismissal incorrectly", () => {
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.hidden = true;
    document.body.append(overlay);
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    overlay.remove();
    const mutation = document.createElement("form");
    mutation.setAttribute("data-members-mutation", "");
    mutation.setAttribute("aria-busy", "true");
    document.body.append(mutation);
    advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    mutation.remove();
  });

  it("preserves focused controls, row identity and disclosures on a polling refresh", () => {
    vi.useFakeTimers();
    const rendered = renderWithIntl(<MembersCard data={data()} gate="open" />);
    const row = screen.getByText("Synthetic candidate 1");
    const trigger = screen.getByRole("button", { name: "Batches" });
    fireEvent.click(trigger);
    trigger.focus();
    advance();
    rendered.rerender(<MembersCard data={data()} gate="open" />);
    expect(screen.getByText("Synthetic candidate 1")).toBe(row);
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });
});

describe("the real Publish entry", () => {
  function open() {
    fireEvent.click(screen.getByRole("button", { name: "Publish more" }));
  }
  async function selectOne() {
    const row = await screen.findByRole("checkbox", {
      name: "Synthetic candidate 1",
    });
    fireEvent.click(row);
    return row;
  }
  function confirmButton() {
    return screen.getByRole("button", { name: /^Publish \d+ candidate/u });
  }
  function request() {
    const call: unknown =
      mocks.publishCampaignMembersAction.mock.calls[0]?.[0] ?? null;
    return call as CampaignPublicationRequest | null;
  }

  beforeEach(() => {
    mocks.loadReadyPoolAction.mockResolvedValue({
      outcome: "loaded",
      rows: [candidate(1)],
    });
    mocks.publishCampaignMembersAction.mockImplementation(
      async (input: CampaignPublicationRequest) => published(input),
    );
  });

  it("reads the Ready pool through the protected action for this exact Role", async () => {
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    open();
    await selectOne();
    expect(mocks.loadReadyPoolAction).toHaveBeenCalledWith({
      roleId: membersRoleId,
    });
  });

  it("publishes the selection, announces the committed count and refreshes", async () => {
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    open();
    await selectOne();
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(
        screen.getByText("Published 1 candidate. The batch summary is below."),
      ).toBeInTheDocument(),
    );
    expect(request()).toMatchObject({
      roleId: membersRoleId,
      candidacyIds: [candidateId(1)],
    });
    expect(mocks.router.refresh).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Publish candidates" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("keeps the dialog, the selection and the exact key when the response is lost", async () => {
    mocks.publishCampaignMembersAction.mockResolvedValue({
      outcome: "outcome_unknown",
    });
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    open();
    await selectOne();
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(
        screen.getByText(
          "We could not confirm whether these candidates were published. Retry to check.",
        ),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("dialog", { name: "Publish candidates" }),
    ).toBeVisible();
    const first = request();
    fireEvent.click(screen.getByRole("button", { name: "Retry to check" }));
    await waitFor(() =>
      expect(mocks.publishCampaignMembersAction).toHaveBeenCalledTimes(2),
    );
    // A retry must replay the original intent, never mint a second one.
    expect(mocks.publishCampaignMembersAction.mock.calls[1]?.[0]).toEqual(
      first,
    );
    expect(mocks.router.refresh).not.toHaveBeenCalled();
  });

  it("announces a whole-batch refusal in the dialog without publishing", async () => {
    mocks.publishCampaignMembersAction.mockResolvedValue({
      outcome: "client_review_required",
    });
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    open();
    await selectOne();
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(
        screen.getByText(
          "Client review needed before publishing — mark the current sequence as client-reviewed first.",
        ),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("dialog", { name: "Publish candidates" }),
    ).toBeVisible();
    expect(
      screen.queryByText(/^Published \d+ candidate/u),
    ).not.toBeInTheDocument();
  });

  it("shows an all-excluded result accurately rather than as a success", async () => {
    mocks.publishCampaignMembersAction.mockImplementation(
      async (input: CampaignPublicationRequest) => ({
        outcome: "nothing_published",
        exclusions: {
          schemaVersion: 1,
          excluded: input.candidacyIds.map((candidacyId) => ({
            candidacyId,
            reason: "suppressed",
          })),
        },
      }),
    );
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    open();
    await selectOne();
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(screen.getByText("Nothing was published.")).toBeInTheDocument(),
    );
    expect(
      screen.queryByText(/^Published \d+ candidate/u),
    ).not.toBeInTheDocument();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
  });

  it.each([
    [
      "an archived Role",
      { archived: true, summary: { kind: "archived" as const, total: 1 } },
      "open" as const,
    ],
    ["a locked Brain", {}, "brain_locked" as const],
  ])("offers no Publish entry at all for %s", (_name, overrides, gate) => {
    renderWithIntl(<MembersCard data={data(overrides)} gate={gate} />);
    expect(
      screen.queryByRole("button", {
        name: /^Publish (?:candidates|more)$/u,
      }),
    ).not.toBeInTheDocument();
  });

  // PS0/PS1/PS3: the entry stays present so the reader can see publishing is
  // what this card is for, and is aria-disabled so it never opens onto a
  // refusal. The card body carries the reason.
  it.each(["no_sequence", "review_needed", "unavailable"] as const)(
    "keeps the Publish entry present but unavailable while the gate is %s",
    (gate) => {
      renderWithIntl(<MembersCard data={data()} gate={gate} />);
      const entry = screen.getByRole("button", { name: "Publish more" });
      expect(entry).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(entry);
      expect(
        screen.queryByRole("dialog", { name: "Publish candidates" }),
      ).not.toBeInTheDocument();
      expect(mocks.loadReadyPoolAction).not.toHaveBeenCalled();
    },
  );

  it("keeps the entry unavailable when the Ready pool is known to be empty", () => {
    renderWithIntl(
      <MembersCard
        data={data({
          total: 0,
          rows: [],
          pending: false,
          summary: { kind: "empty", readyCount: 0 },
        })}
        gate="open"
      />,
    );
    const entry = screen.getByRole("button", { name: "Publish candidates" });
    expect(entry).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(entry);
    expect(
      screen.queryByRole("dialog", { name: "Publish candidates" }),
    ).not.toBeInTheDocument();
  });

  // An unreadable pool is not an empty one; the dialog reports what it finds.
  it("leaves the entry available when the Ready pool count is unknown", async () => {
    mocks.loadReadyPoolAction.mockResolvedValue({ outcome: "unavailable" });
    renderWithIntl(
      <MembersCard
        data={data({
          total: 0,
          rows: [],
          pending: false,
          summary: { kind: "empty", readyCount: null },
        })}
        gate="open"
      />,
    );
    const entry = screen.getByRole("button", { name: "Publish candidates" });
    expect(entry).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(entry);
    expect(
      await screen.findByText(
        "The Ready pool could not be loaded — nothing was published.",
      ),
    ).toBeVisible();
  });

  it("returns focus to the header entry when the dialog closes", async () => {
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    const trigger = screen.getByRole("button", { name: "Publish more" });
    fireEvent.click(trigger);
    await selectOne();
    // The dialog offers both a header and a footer Close; either returns focus.
    const [close] = within(
      screen.getByRole("dialog", { name: "Publish candidates" }),
    ).getAllByRole("button", { name: "Close" });
    fireEvent.click(close!);
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
describe("Enrichment's words on the row", () => {
  function row(overrides: Partial<MemberView>): MemberView {
    return {
      managedLinkedIn: false,
      id: "10000000-0000-4000-8000-000000000001",
      fullName: "Synthetic candidate 1",
      title: "Engineer",
      company: "Synthetic Company",
      otherRoleTitle: null,
      bucket: "still_finding",
      blockedReason: null,
      detailUnavailable: null,
      findingMinutes: null,
      slowPending: false,
      failureReason: null,
      failureAttempts: 0,
      missReason: null,
      sending: { kind: "unavailable" },
      ...overrides,
    };
  }
  function render(member: MemberView) {
    renderWithIntl(
      <MembersCard
        data={data({ rows: [member], enrichmentAvailable: true })}
        gate="open"
      />,
    );
  }

  it("PS18 states the pending age with no slowness claim", () => {
    render(row({ findingMinutes: 4 }));
    expect(screen.getByText("Finding email")).toBeVisible();
    expect(screen.getByText(/4 min/u)).toBeVisible();
    expect(
      screen.queryByText(/taking longer than usual/u),
    ).not.toBeInTheDocument();
  });

  it("PS19 adds the slowness signal the stored threshold justified", () => {
    render(row({ findingMinutes: 22, slowPending: true }));
    expect(screen.getByText("22 min · taking longer than usual")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /retry/iu }),
    ).not.toBeInTheDocument();
  });

  it("PS20 pairs the pill and words with Enrichment's own line", () => {
    render(row({ bucket: "failed", failureReason: "provider_rate_limited" }));
    expect(screen.getByText("Failed")).toBeVisible();
    expect(screen.getByText("Enrichment failed")).toBeVisible();
    expect(
      screen.getAllByText("Crust Data is rate limiting — will retry")[0],
    ).toBeVisible();
  });

  it("PS20 counts the tries actually recorded rather than a policy figure", () => {
    render(
      row({
        bucket: "failed",
        failureReason: "retries_exhausted",
        failureAttempts: 3,
      }),
    );
    expect(screen.getAllByText("Gave up after 3 tries")[0]).toBeVisible();
  });

  it("PS20 says the reason is unavailable rather than borrowing one", () => {
    render(row({ bucket: "failed", failureReason: null }));
    expect(
      screen.getAllByText("Enrichment named no reason for this failure")[0],
    ).toBeVisible();
  });

  it("PS26 keeps the words and carries the miss reason in Detail", () => {
    render(row({ bucket: "linkedin_only", missReason: "work_only" }));
    expect(screen.getByText("No verified email")).toBeVisible();
    expect(
      screen.getAllByText("Only a work email found — not used")[0],
    ).toBeVisible();
  });

  it("says the detail is unavailable when Enrichment cannot be read", () => {
    renderWithIntl(
      <MembersCard
        data={data({
          rows: [row({ detailUnavailable: "enrichment" })],
          enrichmentAvailable: false,
        })}
        gate="open"
      />,
    );
    expect(
      screen.getAllByText("Enrichment details unavailable")[0],
    ).toBeVisible();
  });

  function replied(
    outcome: Extract<MemberView["sending"], { kind: "replied" }>["outcome"],
  ): MemberView["sending"] {
    return {
      kind: "replied",
      enrollmentId: "00000000-0000-4000-8000-000000000701",
      mailbox: "sender@synthetic.example",
      senderName: "Synthetic Sender",
      stepPosition: 1,
      stepCount: 2,
      holdCodes: [],
      unknownCodes: [],
      evidence: null,
      actions: { stop: false, resume: null, reassignUnavailable: false },
      receivedAt: "2026-09-03T09:00:00.000Z",
      triage: "unavailable",
      outcome,
    };
  }

  it("shows Submitted with the pending-delivery detail after submission", () => {
    render(
      row({
        sending: replied({
          kind: "submitted",
          handledAt: "2026-09-04T15:00:00.000Z",
        }),
      }),
    );
    expect(screen.getByText("Submitted")).toBeVisible();
    expect(screen.queryByText("Replied")).toBeNull();
    expect(
      screen.getAllByText("Submitted Sep 4 · awaiting client delivery.")[0],
    ).toBeVisible();
    expect(
      screen.queryByText("Reply recorded; Triage unavailable."),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["accepted", "Replied"],
    ["pending", "Processing reply"],
    ["processing", "Processing reply"],
  ] as const)(
    "shows the %s later reply instead of the previous Submitted badge",
    (triage, badge) => {
      const sending = replied({
        kind: "submitted",
        handledAt: "2026-09-04T15:00:00.000Z",
      });
      if (sending.kind !== "replied")
        throw new Error("Expected a reply fixture");
      render(
        row({
          sending: {
            ...sending,
            receivedAt: "2026-09-05T09:00:00.000Z",
            triage,
          },
        }),
      );
      expect(screen.getByText(badge)).toBeVisible();
      expect(screen.queryByText("Submitted")).toBeNull();
      expect(
        screen.getAllByText("Submitted Sep 4 · awaiting client delivery.")[0],
      ).toBeVisible();
    },
  );

  it("shows the confirmed Not interested decision instead of the generic replied badge", () => {
    render(
      row({
        sending: replied({
          kind: "not_interested",
          handledAt: "2026-09-04T15:00:00.000Z",
        }),
      }),
    );
    expect(screen.getByText("Not interested")).toBeVisible();
    expect(screen.queryByText("Replied")).toBeNull();
    expect(screen.getAllByText(/Marked not interested/)[0]).toBeVisible();
  });

  it.each([
    [{ kind: "chip", code: "too_senior" }, "Declined Sep 4 · too senior."],
    [
      { kind: "text", text: "Agency-only background" },
      "Declined Sep 4 · Agency-only background.",
    ],
    [null, "Declined Sep 4."],
  ] as const)("T29 reads a decline with reason %j", (reason, line) => {
    render(
      row({
        sending: replied({
          kind: "declined",
          handledAt: "2026-09-04T23:30:00.000Z",
          reason,
        }),
      }),
    );
    expect(screen.getByText("Declined")).toBeVisible();
    expect(screen.queryByText("Replied")).toBeNull();
    expect(screen.getAllByText(line)[0]).toBeVisible();
  });

  it("does not label a later reply with the previous decline decision", () => {
    const sending = replied({
      kind: "declined",
      handledAt: "2026-09-04T23:30:00.000Z",
      reason: null,
    });
    if (sending.kind !== "replied") throw new Error("Expected a reply fixture");
    render(
      row({
        sending: {
          ...sending,
          receivedAt: "2026-09-05T09:00:00.000Z",
          triage: "accepted",
        },
      }),
    );
    expect(screen.getByText("Replied")).toBeVisible();
    expect(screen.queryByText("Declined")).toBeNull();
    expect(screen.getAllByText("Declined Sep 4.")[0]).toBeVisible();
  });

  it("keeps the Triage line when no outcome is recorded", () => {
    render(row({ sending: replied(null) }));
    expect(screen.getByText("Reply received")).toBeVisible();
    expect(
      screen.getAllByText("Reply recorded; Triage unavailable.")[0],
    ).toBeVisible();
    expect(screen.queryByText(/^(Submitted|Declined) /u)).toBeNull();
  });

  it("shows an accepted reply in Triage before a decision is made", () => {
    render(
      row({
        sending: {
          ...replied(null),
          triage: "accepted",
        } as MemberView["sending"],
      }),
    );
    expect(screen.getAllByText("Reply received in Triage.")[0]).toBeVisible();
    expect(
      screen.queryByText("Reply recorded; Triage unavailable."),
    ).not.toBeInTheDocument();
  });
});
