import { StrictMode } from "react";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Link from "next/link";

const actions = vi.hoisted(() => ({
  requestCampaignCopyDraftAction: vi.fn(),
  saveCampaignSequenceAction: vi.fn(),
}));
vi.mock("@/features/outreach/sequence-actions", () => actions);
const reviewActions = vi.hoisted(() => ({
  pauseCampaignAction: vi.fn(),
  resumeCampaignAction: vi.fn(),
  setCampaignClientReviewAction: vi.fn(),
}));
vi.mock("@/features/outreach/campaign-review-actions", () => reviewActions);
vi.mock("@/features/outreach/campaign-runtime-availability", () => ({
  campaignReleaseRuntimeAvailable: true,
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { SequenceEditor } from "./sequence-editor";
import { SequenceDraftProvider } from "@/features/outreach/sequence-drafts";
import type { SequenceMutationState } from "@/features/outreach/sequence-action-state";
import type {
  CampaignSequenceLinkInsertsView,
  CampaignSequenceStepView,
  CampaignSequenceView,
} from "@/features/outreach/sequence-view-model";

/**
 * `screens.md` C. The five refusals are the reason this slice exists, so each
 * is asserted as the sentence a CPL reads, against the field it is about. The
 * refusals themselves are produced from real copy in `sequence-actions.test.ts`;
 * what is covered here is that the editor puts each one where it belongs.
 *
 * Focus is asserted through `waitFor` rather than read once. The refusal is in
 * the DOM at commit and focus moves in the effect that runs after it, so there
 * is a real window -- narrow on a developer's machine, wide enough on a loaded
 * CI worker -- where the message is visible and focus has not moved yet. The
 * retry closes that window without weakening the assertion: with the editor's
 * focus effect removed, every one of these still fails, each on timeout.
 *
 * The window opens only after an awaited query. Testing Library turns the `act`
 * environment off for the duration of one, so React flushes the effect on its
 * own schedule; a focus read placed straight after `fireEvent`, `render` or
 * `rerender` is inside `act`, which flushes the effect before returning. Those
 * reads stay synchronous on purpose -- they catch a focus that lands even a
 * microtask late, which a retry would let through.
 */

const sequence = englishMessages.Product.Outreach.sequence;
const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "33333333-3333-4333-8333-333333333333";

/**
 * The preview's own states are covered in `sequence-preview.test.tsx`; here it
 * is a required prop the card forwards, so one Role's worth of senders is
 * enough to render it.
 */
const previewContext = Object.freeze({
  companyName: "Warp",
  roleTitle: "Senior SDR",
  senders: Object.freeze([
    Object.freeze({
      email: "priya@warpcareers.example",
      firstName: "Priya",
      id: "55555555-5555-4555-8555-555555555551",
      lastName: "Nair",
      title: "Talent Partner",
    }),
  ]),
});

function step(
  position: number,
  dayOffset: number,
  subject: string | null,
): CampaignSequenceStepView {
  return Object.freeze({
    body: Object.freeze([
      Object.freeze({
        children: Object.freeze([
          Object.freeze({ kind: "text" as const, text: `Step ${position}.` }),
        ]),
        kind: "paragraph" as const,
      }),
    ]),
    dayOffset,
    id: `44444444-4444-4444-8444-44444444444${position}`,
    position,
    subject,
    variables: Object.freeze([]),
  });
}

function view(
  steps: readonly CampaignSequenceStepView[] = [
    step(1, 0, "quick one"),
    step(2, 3, null),
    step(3, 7, null),
  ],
  paused = false,
  linkInserts: CampaignSequenceLinkInsertsView = {
    companyDomainHref: null,
    jobDescriptionHref: null,
  },
): CampaignSequenceView {
  return Object.freeze({
    campaignId: "22222222-2222-4222-8222-222222222222",
    campaignLockVersion: "4",
    clientReview: paused
      ? ({
          kind: "current",
          reviewedAt: "2026-09-02T15:00:00.000Z",
          reviewedBy: "Sam Whitfield",
          versionNumber: 4,
        } as const)
      : ({ kind: "not_reviewed" } as const),
    clientReviewedVersionId: paused ? versionId : null,
    companyBrainPending: false,
    draft: null,
    currentVersion: Object.freeze({
      authorName: "Sam Whitfield",
      createdAt: "2026-09-02T15:00:00.000Z",
      id: versionId,
      origin: "cpl_edited" as const,
      steps,
      versionNumber: 4,
    }),
    currentVersionId: versionId,
    generatedAt: "2026-09-04T12:00:00.000Z",
    linkInserts,
    roleBrainApproved: true,
    roleId,
    summaryLine: paused
      ? Object.freeze({ kind: "paused_for_editing" as const })
      : Object.freeze({
          dayOffsets: Object.freeze(steps.map((entry) => entry.dayOffset)),
          kind: "unreviewed" as const,
          stepCount: steps.length,
        }),
  });
}

const savedState = Object.freeze({
  campaignId: "22222222-2222-4222-8222-222222222222",
  code: "saved" as const,
  lockVersion: "5",
  origin: "cpl_edited" as const,
  status: "success" as const,
  versionId: "44444444-4444-4444-8444-444444444444",
  versionNumber: 5,
});

function editorForm(): HTMLElement {
  return screen.getByRole("form", { name: sequence.editor.formLabel });
}

function stepCard(position: number): HTMLElement {
  return within(editorForm()).getByRole("region", {
    name: `Step ${String(position)}`,
  });
}

async function save(state: SequenceMutationState): Promise<void> {
  actions.saveCampaignSequenceAction.mockResolvedValue(state);
  fireEvent.click(screen.getByRole("button", { name: sequence.editor.save }));
  await waitFor(() =>
    expect(actions.saveCampaignSequenceAction).toHaveBeenCalled(),
  );
}

describe("the sequence editor", () => {
  beforeEach(() => {
    actions.saveCampaignSequenceAction.mockReset();
  });

  it("restores a history draft with incomplete offsets and its original save fence", async () => {
    function workspace(show: boolean, latest = view()) {
      return (
        <SequenceDraftProvider memberId="member-a">
          {show ? (
            <SequenceEditor preview={previewContext} view={latest} />
          ) : (
            <p>Overview</p>
          )}
        </SequenceDraftProvider>
      );
    }
    const rendered = renderWithIntl(workspace(true));
    fireEvent.change(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
      { target: { value: "Retained subject" } },
    );
    fireEvent.change(
      within(stepCard(2)).getByLabelText(sequence.editor.dayLabel),
      { target: { value: "" } },
    );
    const body = within(stepCard(1)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    body.textContent = "Keep {unregistered_variable} too";
    fireEvent.input(body);
    rendered.rerender(workspace(false));
    rendered.rerender(
      workspace(true, {
        ...view(),
        campaignLockVersion: "99",
        currentVersionId: "77777777-7777-4777-8777-777777777777",
      }),
    );
    expect(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("Retained subject");
    expect(
      within(stepCard(3)).getByLabelText(sequence.editor.dayLabel),
    ).toHaveValue(null);
    expect(
      within(stepCard(1)).getByRole("textbox", {
        name: sequence.editor.bodyLabel,
      }),
    ).toHaveTextContent("Keep {unregistered_variable} too");
    expect(editorForm().querySelector('[name="currentVersionId"]')).toHaveValue(
      versionId,
    );
    expect(editorForm().querySelector('[name="lockVersion"]')).toHaveValue("4");
    fireEvent.change(
      within(stepCard(3)).getByLabelText(sequence.editor.dayLabel),
      { target: { value: "3" } },
    );
    await save({ status: "error", code: "unavailable" });
    const posted = actions.saveCampaignSequenceAction.mock
      .calls[0]?.[1] as FormData;
    expect(posted.get("steps")).toContain("{unregistered_variable}");
    expect(posted.get("lockVersion")).toBe("4");
  });

  it("retains all fields across repeated history remounts in StrictMode without further edits", () => {
    function workspace(show: boolean) {
      return (
        <StrictMode>
          <SequenceDraftProvider memberId="member-a">
            {show ? (
              <SequenceEditor preview={previewContext} view={view()} />
            ) : (
              <p>Overview</p>
            )}
          </SequenceDraftProvider>
        </StrictMode>
      );
    }
    const rendered = renderWithIntl(workspace(true));
    fireEvent.change(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
      { target: { value: "Repeated history subject" } },
    );
    const body = within(stepCard(1)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    body.textContent = "Repeated {unsupported_variable} body";
    fireEvent.input(body);
    fireEvent.change(
      within(stepCard(2)).getByLabelText(sequence.editor.dayLabel),
      { target: { value: "" } },
    );
    for (let count = 0; count < 4; count++) {
      rendered.rerender(workspace(false));
      rendered.rerender(workspace(true));
      expect(
        within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
      ).toHaveValue("Repeated history subject");
      expect(
        within(stepCard(1)).getByRole("textbox", {
          name: sequence.editor.bodyLabel,
        }),
      ).toHaveTextContent("Repeated {unsupported_variable} body");
      expect(
        within(stepCard(3)).getByLabelText(sequence.editor.dayLabel),
      ).toHaveValue(null);
    }
  });

  it("captures an input before a same-task history unmount", () => {
    function workspace(show: boolean) {
      return (
        <SequenceDraftProvider memberId="member-a">
          {show ? (
            <SequenceEditor preview={previewContext} view={view()} />
          ) : null}
        </SequenceDraftProvider>
      );
    }
    const rendered = renderWithIntl(workspace(true));
    act(() => {
      fireEvent.change(
        within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
        { target: { value: "Immediate edit" } },
      );
      rendered.rerender(workspace(false));
    });
    rendered.rerender(workspace(true));
    expect(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("Immediate edit");
  });

  it("warns when the latest draft cannot fit and never restores an older snapshot", () => {
    function workspace(show: boolean) {
      return (
        <SequenceDraftProvider memberId="member-a">
          {show ? (
            <SequenceEditor preview={previewContext} view={view()} />
          ) : null}
        </SequenceDraftProvider>
      );
    }
    const rendered = renderWithIntl(workspace(true));
    const subject = within(editorForm()).getByLabelText(
      sequence.editor.subjectLabel,
    );
    fireEvent.change(subject, { target: { value: "Earlier draft" } });
    fireEvent.change(subject, { target: { value: "x".repeat(500_001) } });
    expect(screen.getByRole("status")).toHaveTextContent(
      sequence.editor.historyDraftUnavailable,
    );
    rendered.rerender(workspace(false));
    rendered.rerender(workspace(true));
    expect(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("quick one");
  });

  it("keeps a newer draft when a save from the previous editor completes late", async () => {
    function workspace(show: boolean) {
      return (
        <SequenceDraftProvider memberId="member-a">
          {show ? (
            <SequenceEditor preview={previewContext} view={view()} />
          ) : (
            <p>Overview</p>
          )}
        </SequenceDraftProvider>
      );
    }
    let finish: (value: SequenceMutationState) => void = () => undefined;
    actions.saveCampaignSequenceAction.mockImplementation(
      () =>
        new Promise<SequenceMutationState>((resolve) => {
          finish = resolve;
        }),
    );
    const rendered = renderWithIntl(workspace(true));
    fireEvent.change(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
      { target: { value: "Submitted" } },
    );
    fireEvent.click(screen.getByRole("button", { name: sequence.editor.save }));
    await waitFor(() =>
      expect(actions.saveCampaignSequenceAction).toHaveBeenCalledOnce(),
    );
    rendered.rerender(workspace(false));
    rendered.rerender(workspace(true));
    fireEvent.change(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
      { target: { value: "Newer unsaved copy" } },
    );
    await act(async () => {
      finish(savedState);
    });
    rendered.rerender(workspace(false));
    rendered.rerender(workspace(true));
    expect(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("Newer unsaved copy");
  });

  it("does not carry drafts between members or campaigns", () => {
    function workspace(member: string, show: boolean, current = view()) {
      return (
        <SequenceDraftProvider memberId={member}>
          {show ? (
            <SequenceEditor
              key={current.campaignId}
              preview={previewContext}
              view={current}
            />
          ) : (
            <p>Overview</p>
          )}
        </SequenceDraftProvider>
      );
    }
    const rendered = renderWithIntl(workspace("member-a", true));
    fireEvent.change(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
      { target: { value: "Member A only" } },
    );
    rendered.rerender(
      workspace("member-a", true, {
        ...view(),
        campaignId: "another-campaign",
      }),
    );
    expect(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("quick one");
    rendered.rerender(workspace("member-a", true));
    expect(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("Member A only");
    rendered.rerender(workspace("member-b", true));
    expect(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("quick one");
    rendered.rerender(workspace("member-a", true));
    expect(
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("quick one");
  });

  it("clears a saved draft and an explicitly discarded draft", async () => {
    const navigate = vi.fn((event: React.MouseEvent<HTMLAnchorElement>) =>
      event.preventDefault(),
    );
    function workspace(show: boolean) {
      return (
        <SequenceDraftProvider memberId="member-a">
          <Link href={`/roles/${roleId}`} onClick={navigate}>
            Overview
          </Link>
          {show ? (
            <SequenceEditor preview={previewContext} view={view()} />
          ) : null}
        </SequenceDraftProvider>
      );
    }
    const rendered = renderWithIntl(workspace(true));
    const subject = () =>
      within(editorForm()).getByLabelText(sequence.editor.subjectLabel);
    fireEvent.change(subject(), { target: { value: "Saved edit" } });
    await save(savedState);
    rendered.rerender(workspace(false));
    rendered.rerender(workspace(true));
    expect(subject()).toHaveValue("quick one");
    fireEvent.change(subject(), { target: { value: "Discarded edit" } });
    fireEvent.click(screen.getByRole("link", { name: "Overview" }));
    fireEvent.click(
      screen.getByRole("button", { name: sequence.editor.leave.discard }),
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    rendered.rerender(workspace(false));
    rendered.rerender(workspace(true));
    expect(subject()).toHaveValue("quick one");
  });

  it("retains invalid link source without reactivating pasted attributes", async () => {
    function workspace(show: boolean) {
      return (
        <SequenceDraftProvider memberId="member-a">
          {show ? (
            <SequenceEditor preview={previewContext} view={view()} />
          ) : null}
        </SequenceDraftProvider>
      );
    }
    const rendered = renderWithIntl(workspace(true));
    const body = within(stepCard(1)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    const link = document.createElement("a");
    link.setAttribute("href", "javascript:alert(1)");
    link.setAttribute("onclick", "alert(1)");
    link.textContent = "Invalid link text";
    body.replaceChildren(link);
    fireEvent.input(body);
    rendered.rerender(workspace(false));
    rendered.rerender(workspace(true));
    const restoredBody = within(stepCard(1)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    expect(restoredBody).toHaveTextContent("Invalid link text");
    expect(restoredBody.querySelector("[onclick], [href] ")).toBeNull();
    await save({ status: "error", code: "unavailable" });
    const posted = actions.saveCampaignSequenceAction.mock
      .calls[0]?.[1] as FormData;
    expect(posted.get("steps")).toContain("javascript:alert(1)");
  });

  it("starts an unwritten manual sequence with three steps on days 0, 3 and 7", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view([])} />);

    expect(
      within(editorForm()).getAllByRole("region", { name: /^Step \d+$/u }),
    ).toHaveLength(3);
    expect(
      [1, 2, 3].map((position) =>
        within(stepCard(position)).getByLabelText(sequence.editor.dayLabel),
      ),
    ).toEqual([
      expect.objectContaining({ value: "0" }),
      expect.objectContaining({ value: "3" }),
      expect.objectContaining({ value: "7" }),
    ]);
  });

  // SC7. A follow-up replies on the first email's thread, so its subject is
  // shown and not offered.
  it("offers a subject on the first step alone and shows the inherited one", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);

    expect(
      within(stepCard(1)).getByLabelText(sequence.editor.subjectLabel),
    ).toHaveValue("quick one");
    expect(
      within(stepCard(2)).queryByLabelText(sequence.editor.subjectLabel),
    ).not.toBeInTheDocument();
    expect(within(stepCard(2)).getByText("Re: quick one")).toBeVisible();
    expect(
      within(stepCard(2)).getByText(
        sequence.editor.inheritedSubjectDescription,
      ),
    ).toBeVisible();
  });

  it("renders the stored copy into each step's document", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    const body = within(stepCard(1)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    expect(body).toHaveTextContent("Step 1.");
    expect(body).toHaveAttribute("contenteditable", "true");
    expect(body).toHaveAccessibleDescription(sequence.editor.bodyDescription);
    expect(body).not.toHaveAttribute("aria-invalid");
  });

  // SC8. Three is the ceiling, and the reason is shown rather than left to a
  // greyed-out control.
  it("stops offering a fourth step and says why", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    const addStep = screen.getByRole("button", {
      name: sequence.editor.addStep,
    });
    expect(addStep).toBeDisabled();
    expect(
      screen.getByText(
        "A sequence is at most 3 emails. Remove one to add another.",
      ),
    ).toBeVisible();
  });

  it("adds a third step to a two-step sequence", () => {
    renderWithIntl(
      <SequenceEditor
        preview={previewContext}
        view={view([step(1, 0, "quick one"), step(2, 3, null)])}
      />,
    );
    // Scoped to the form and named: the preview beside it is a region too, so
    // a page-wide count would report it and every email inside it as a step.
    const stepCards = () =>
      within(
        screen.getByRole("form", { name: sequence.editor.formLabel }),
      ).getAllByRole("region", { name: /^Step \d+$/u });

    expect(stepCards()).toHaveLength(2);
    fireEvent.click(
      screen.getByRole("button", { name: sequence.editor.addStep }),
    );
    expect(stepCards()).toHaveLength(3);
    expect(
      within(stepCard(3)).getByLabelText(sequence.editor.dayLabel),
    ).toHaveValue(6);
  });

  // SC11. A CPL who navigates away mid-edit is warned, and the marker says so
  // before they get that far.
  it("marks the sequence unsaved as soon as anything is typed", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    expect(screen.getByText(sequence.editor.saved)).toBeVisible();
    expect(screen.getByRole("form")).toHaveAttribute(
      "data-outreach-dirty",
      "false",
    );
    fireEvent.change(
      within(stepCard(1)).getByLabelText(sequence.editor.subjectLabel),
      { target: { value: "quick one, {first_name}" } },
    );
    expect(screen.getByText(sequence.editor.unsaved)).toBeVisible();
    expect(screen.getByRole("form")).toHaveAttribute(
      "data-outreach-dirty",
      "true",
    );
  });

  it("keeps dirty copy when internal navigation is cancelled, and only navigates after discard", async () => {
    const navigate = vi.fn();
    renderWithIntl(
      <>
        <Link
          href="/roles"
          onClick={(event) => {
            event.preventDefault();
            expect(document.querySelector('[role="dialog"]')).toBeNull();
            navigate();
          }}
        >
          Another Role
        </Link>
        <SequenceEditor preview={previewContext} view={view()} />
      </>,
    );
    const link = screen.getByRole("link", { name: "Another Role" });
    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);
    fireEvent.click(link);
    expect(navigate).toHaveBeenCalledTimes(1);
    navigate.mockClear();
    const subject = within(stepCard(1)).getByLabelText(
      sequence.editor.subjectLabel,
    );
    fireEvent.change(subject, { target: { value: "Keep this draft" } });
    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole("link", { name: "Another Role" }));
    expect(navigate).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", {
      name: "Discard unsaved sequence changes?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    expect(subject).toHaveValue("Keep this draft");
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: "Another Role" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Discard and leave",
      }),
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    // A canceled/SPA click did not leave this test editor's document. It must
    // not silently disable the next genuine unload warning.
    const laterUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(laterUnload);
    expect(laterUnload.defaultPrevented).toBe(true);
    expect(actions.saveCampaignSequenceAction).not.toHaveBeenCalled();
  });

  it("posts the campaign lock version back as the decimal string it arrived as", () => {
    const { container } = renderWithIntl(
      <SequenceEditor preview={previewContext} view={view()} />,
    );
    expect(
      container.querySelector<HTMLInputElement>('input[name="lockVersion"]')
        ?.value,
    ).toBe("4");
    expect(
      container.querySelector<HTMLInputElement>(
        'input[name="currentVersionId"]',
      )?.value,
    ).toBe(versionId);
  });

  it("preserves dirty copy and its original lock when the route refreshes", () => {
    const rendered = renderWithIntl(
      <SequenceEditor preview={previewContext} view={view()} />,
    );
    const subject = within(stepCard(1)).getByLabelText(
      sequence.editor.subjectLabel,
    );
    fireEvent.change(subject, { target: { value: "My unsaved subject" } });

    rendered.rerender(
      <SequenceEditor
        preview={previewContext}
        view={{
          ...view(),
          campaignLockVersion: "5",
          currentVersionId: "77777777-7777-4777-8777-777777777777",
        }}
      />,
    );

    expect(subject).toHaveValue("My unsaved subject");
    expect(
      document.querySelector<HTMLInputElement>(
        'input[name="currentVersionId"]',
      ),
    ).toHaveValue(versionId);
    expect(
      document.querySelector<HTMLInputElement>('input[name="lockVersion"]'),
    ).toHaveValue("4");
  });

  it("adopts a lock-only refresh while the editor is clean", () => {
    const rendered = renderWithIntl(
      <SequenceEditor preview={previewContext} view={view()} />,
    );

    rendered.rerender(
      <SequenceEditor
        preview={previewContext}
        view={{ ...view(), campaignLockVersion: "5" }}
      />,
    );

    expect(
      document.querySelector<HTMLInputElement>('input[name="lockVersion"]'),
    ).toHaveValue("5");
  });

  // `screens.md` C, refusal one.
  it("names the step and the token when a variable does not exist", async () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    await save({
      bodyRefusals: [
        {
          refusal: {
            code: "variable_unregistered",
            registeredVariables: [
              "{first_name}",
              "{sender_first_name}",
              "{sender_title}",
              "{role_title}",
              "{company_name}",
            ],
            token: "{company}",
          },
          stepNumber: 2,
        },
      ],
      code: "refused",
      shapeRefusals: [],
      status: "error",
    });

    const message =
      "Step 2 uses a variable that doesn't exist: {company}. Available: {first_name}, {sender_first_name}, {sender_title}, {role_title}, {company_name}.";
    await waitFor(() =>
      expect(within(stepCard(2)).getByText(message)).toBeVisible(),
    );
    expect(within(stepCard(1)).queryByText(message)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(stepCard(2)).getByRole("textbox", {
          name: sequence.editor.bodyLabel,
        }),
      ).toHaveFocus(),
    );
    const body = within(stepCard(2)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    expect(body).toHaveAttribute("aria-invalid", "true");
    expect(body).toHaveAccessibleDescription(message);

    body.textContent = "The corrected body.";
    fireEvent.input(body);
    await waitFor(() => expect(body).not.toHaveAttribute("aria-invalid"));
    expect(within(stepCard(2)).queryByText(message)).not.toBeInTheDocument();
  });

  // Refusal two.
  it("names the step and the link when a link is not https", async () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    await save({
      bodyRefusals: [
        {
          refusal: {
            code: "link_scheme_refused",
            href: "http://warp.com/product",
          },
          stepNumber: 1,
        },
      ],
      code: "refused",
      shapeRefusals: [],
      status: "error",
    });

    await waitFor(() =>
      expect(
        within(stepCard(1)).getByText(
          "Step 1 has a link that isn't https. http://warp.com/product — links must be https:// or mailto:.",
        ),
      ).toBeVisible(),
    );
  });

  // Refusal three. The stored subject is blank here, so the editor renders the
  // state the refusal is about rather than showing a filled field beside a
  // message saying one is missing.
  it("names the step that needs a subject, on the subject field", async () => {
    renderWithIntl(
      <SequenceEditor
        preview={previewContext}
        view={view([step(1, 0, ""), step(2, 3, null), step(3, 7, null)])}
      />,
    );
    await save({
      bodyRefusals: [],
      code: "refused",
      shapeRefusals: [{ code: "subject_missing", stepNumber: 1 }],
      status: "error",
    });

    await waitFor(() =>
      expect(
        within(stepCard(1)).getByText(
          "Step 1 needs a subject. Only the first email carries one; the follow-ups reply on its thread.",
        ),
      ).toBeVisible(),
    );
    await waitFor(() =>
      expect(
        within(stepCard(1)).getByLabelText(sequence.editor.subjectLabel),
      ).toHaveFocus(),
    );
    const subject = within(stepCard(1)).getByLabelText(
      sequence.editor.subjectLabel,
    );
    fireEvent.change(subject, { target: { value: "A corrected subject" } });
    expect(subject).toHaveAttribute("aria-invalid", "false");
    expect(
      within(stepCard(1)).queryByText(/Step 1 needs a subject/u),
    ).not.toBeInTheDocument();
  });

  // Refusal four. It names both steps, because a CPL cannot fix a collision
  // knowing only one side of it.
  it("names both steps when two of them go out on the same day", async () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    fireEvent.change(
      within(stepCard(3)).getByLabelText(sequence.editor.dayLabel),
      { target: { value: "3" } },
    );
    await save({
      bodyRefusals: [],
      code: "refused",
      shapeRefusals: [
        { code: "day_offset_not_after_previous", dayOffset: 3, stepNumber: 3 },
      ],
      status: "error",
    });

    await waitFor(() =>
      expect(
        within(stepCard(3)).getByText(
          "Step 3 is on day 3, the same as step 2. Each step goes out at least a day after the one before it, and no later than day 14.",
        ),
      ).toBeVisible(),
    );
    await waitFor(() =>
      expect(
        within(stepCard(3)).getByLabelText(sequence.editor.dayLabel),
      ).toHaveFocus(),
    );
    const day = within(stepCard(3)).getByLabelText(sequence.editor.dayLabel);
    fireEvent.change(day, { target: { value: "8" } });
    expect(day).toHaveAttribute("aria-invalid", "false");
    expect(
      within(stepCard(3)).queryByText(/the same as step 2/u),
    ).not.toBeInTheDocument();
  });

  // Refusal five. SC12: it says who, and that nothing was overwritten.
  it("names whose save landed first and says nothing was overwritten", async () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    await save({ authorName: "Sarah Chen", code: "conflict", status: "error" });

    await waitFor(() =>
      expect(within(editorForm()).getByRole("alert")).toHaveTextContent(
        "Sarah Chen saved a change while this was open. Nothing was overwritten. Reload to see their version, then reapply your edits.",
      ),
    );
  });

  it("still reports a conflict when the other author cannot be named", async () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    await save({ authorName: null, code: "conflict", status: "error" });

    await waitFor(() =>
      expect(within(editorForm()).getByRole("alert")).toHaveTextContent(
        sequence.refusals.conflictUnattributed,
      ),
    );
  });

  it("reports a saved version and clears the unsaved marker", async () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    fireEvent.change(
      within(stepCard(1)).getByLabelText(sequence.editor.subjectLabel),
      { target: { value: "a different subject" } },
    );
    await save({
      campaignId: "22222222-2222-4222-8222-222222222222",
      code: "saved",
      lockVersion: "5",
      origin: "cpl_edited",
      status: "success",
      versionId: "44444444-4444-4444-8444-444444444444",
      versionNumber: 5,
    });

    await waitFor(() =>
      expect(within(editorForm()).getByRole("status")).toHaveTextContent(
        "Saved as version 5.",
      ),
    );
    expect(screen.getByText(sequence.editor.saved)).toBeVisible();
  });

  it("reports a no-op save as leaving the client review untouched", async () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);
    await save({
      campaignId: "22222222-2222-4222-8222-222222222222",
      code: "unchanged",
      lockVersion: "4",
      origin: "cpl_edited",
      status: "success",
      versionId: versionId,
      versionNumber: 4,
    });

    await waitFor(() =>
      expect(within(editorForm()).getByRole("status")).toHaveTextContent(
        sequence.editor.feedback.unchanged,
      ),
    );
  });
});

/**
 * `screens.md`'s paused card. Its primary button is two commands rather than
 * one, and what matters is that the resume is fenced against the pointers the
 * save just wrote rather than the ones the page was rendered with.
 */
async function confirmResume(): Promise<void> {
  fireEvent.click(
    within(editorForm()).getByRole("button", {
      name: sequence.resume.saveAndResume,
    }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: sequence.retick.title,
  });
  expect(actions.saveCampaignSequenceAction).not.toHaveBeenCalled();
  expect(reviewActions.resumeCampaignAction).not.toHaveBeenCalled();
  fireEvent.click(
    within(dialog).getByRole("button", { name: sequence.retick.resumeConfirm }),
  );
}

describe("the paused card's resume", () => {
  beforeEach(() => {
    actions.saveCampaignSequenceAction.mockReset();
    reviewActions.resumeCampaignAction.mockReset();
  });

  it("keeps Save only available and refuses a forged resume intent before saving", async () => {
    renderWithIntl(
      <SequenceEditor
        preview={previewContext}
        runtimeAvailable={false}
        view={view(undefined, true)}
      />,
    );

    const form = editorForm();
    const intent = document.createElement("input");
    intent.name = "intent";
    intent.value = "resume";
    form.append(intent);

    expect(
      within(form).getByRole("button", {
        name: sequence.resume.saveAndResume,
      }),
    ).toBeDisabled();
    expect(
      within(form).getByRole("button", { name: sequence.resume.saveOnly }),
    ).toBeEnabled();
    expect(screen.getByText(sequence.resume.runtimeUnavailable)).toBeVisible();

    fireEvent.submit(form);
    await waitFor(() =>
      expect(within(form).getByRole("alert")).toHaveTextContent(
        sequence.review.feedback.unavailable,
      ),
    );
    expect(actions.saveCampaignSequenceAction).not.toHaveBeenCalled();
    expect(reviewActions.resumeCampaignAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("saves, then resumes against the version the save wrote", async () => {
    actions.saveCampaignSequenceAction.mockResolvedValue(savedState);
    reviewActions.resumeCampaignAction.mockResolvedValue({
      code: "resumed",
      status: "success",
    });
    renderWithIntl(
      <SequenceEditor preview={previewContext} view={view(undefined, true)} />,
    );

    await confirmResume();
    await waitFor(() =>
      expect(reviewActions.resumeCampaignAction).toHaveBeenCalled(),
    );

    const [, formData] = reviewActions.resumeCampaignAction.mock.calls[0]!;
    expect(formData.get("versionId")).toBe(savedState.versionId);
    expect(formData.get("lockVersion")).toBe("5");
    expect(formData.get("clientReviewed")).toBe("true");
    await waitFor(() =>
      expect(within(editorForm()).getByRole("status")).toHaveTextContent(
        "Saved as version 5. Resume requested; check Sending progress for Instantly confirmation.",
      ),
    );
  });

  it("saves without resuming when Save only is pressed", async () => {
    actions.saveCampaignSequenceAction.mockResolvedValue(savedState);
    renderWithIntl(
      <SequenceEditor preview={previewContext} view={view(undefined, true)} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: sequence.resume.saveOnly }),
    );
    await waitFor(() =>
      expect(actions.saveCampaignSequenceAction).toHaveBeenCalled(),
    );
    expect(reviewActions.resumeCampaignAction).not.toHaveBeenCalled();
  });

  it("says the copy is stored when the save lands and the resume does not", async () => {
    actions.saveCampaignSequenceAction.mockResolvedValue(savedState);
    reviewActions.resumeCampaignAction.mockResolvedValue({
      code: "conflict",
      status: "error",
    });
    renderWithIntl(
      <SequenceEditor preview={previewContext} view={view(undefined, true)} />,
    );

    await confirmResume();
    await waitFor(() =>
      expect(within(editorForm()).getByRole("alert")).toHaveTextContent(
        sequence.review.feedback.conflict,
      ),
    );
  });

  it("does not resume when the save itself was refused", async () => {
    actions.saveCampaignSequenceAction.mockResolvedValue({
      code: "campaign-locked",
      status: "error",
    });
    renderWithIntl(
      <SequenceEditor preview={previewContext} view={view(undefined, true)} />,
    );

    await confirmResume();
    await waitFor(() =>
      expect(actions.saveCampaignSequenceAction).toHaveBeenCalled(),
    );
    expect(reviewActions.resumeCampaignAction).not.toHaveBeenCalled();
  });

  it("shows unsaved changes against the still-current reviewed version and cancel writes nothing", async () => {
    renderWithIntl(
      <SequenceEditor preview={previewContext} view={view(undefined, true)} />,
    );
    const body = within(stepCard(1)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    body.textContent = "Proposed role copy.";
    fireEvent.input(body);
    const resume = within(editorForm()).getByRole("button", {
      name: sequence.resume.saveAndResume,
    });
    resume.focus();
    fireEvent.click(resume);
    const dialog = await screen.findByRole("dialog", {
      name: sequence.retick.title,
    });
    expect(within(dialog).getByText("Step 1.")).toBeVisible();
    expect(within(dialog).getByText("Proposed role copy.")).toBeVisible();
    expect(
      within(dialog).getByText(
        `${sequence.retick.guidance} ${sequence.retick.resumeGuidance}`,
      ),
    ).toBeVisible();
    expect(actions.saveCampaignSequenceAction).not.toHaveBeenCalled();
    expect(reviewActions.resumeCampaignAction).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: sequence.retick.cancel }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(resume).toHaveFocus());
    expect(body).toHaveTextContent("Proposed role copy.");
    expect(actions.saveCampaignSequenceAction).not.toHaveBeenCalled();
    expect(reviewActions.resumeCampaignAction).not.toHaveBeenCalled();
  });

  it("uses the last reviewed version when the stored copy is already stale", async () => {
    const current = view(undefined, true);
    renderWithIntl(
      <SequenceEditor
        preview={previewContext}
        view={{
          ...current,
          clientReview: {
            kind: "stale",
            reviewedAt: "2026-09-01T15:00:00.000Z",
            reviewedBy: "Sam Whitfield",
            reviewedVersion: {
              ...current.currentVersion!,
              id: "33333333-3333-4333-8333-333333333332",
              versionNumber: 3,
              steps: [step(1, 0, "Client approved subject"), step(2, 5, null)],
            },
          },
        }}
      />,
    );
    fireEvent.change(
      within(stepCard(1)).getByLabelText(sequence.editor.subjectLabel),
      { target: { value: "Proposed subject" } },
    );
    fireEvent.click(
      within(editorForm()).getByRole("button", {
        name: sequence.resume.saveAndResume,
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: sequence.retick.title,
    });
    expect(dialog).toHaveTextContent(
      "Subject: Client approved subject → Proposed subject",
    );
    expect(dialog).toHaveTextContent("Day 5 → day 3");
    expect(dialog).toHaveTextContent("Step 3 is new");
    expect(actions.saveCampaignSequenceAction).not.toHaveBeenCalled();
  });

  it("keeps the confirmed payload and original lock even if the underlying editor and props change", async () => {
    actions.saveCampaignSequenceAction.mockResolvedValue(savedState);
    reviewActions.resumeCampaignAction.mockResolvedValue({
      status: "success",
      code: "resumed",
    });
    const original = view(undefined, true);
    const rendered = renderWithIntl(
      <SequenceEditor preview={previewContext} view={original} />,
    );
    const body = within(stepCard(1)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    body.textContent = "Copy shown in confirmation.";
    fireEvent.input(body);
    fireEvent.click(
      within(editorForm()).getByRole("button", {
        name: sequence.resume.saveAndResume,
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: sequence.retick.title,
    });
    const captured = dialog.querySelector<HTMLInputElement>(
      'input[name="steps"]',
    )?.value;
    expect(captured).toContain("Copy shown in confirmation.");
    body.textContent = "Later underlying edit.";
    fireEvent.input(body);
    rendered.rerender(
      <SequenceEditor
        preview={previewContext}
        view={{ ...original, campaignLockVersion: "99" }}
      />,
    );
    expect(dialog).not.toHaveTextContent("Later underlying edit.");
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: sequence.retick.resumeConfirm,
      }),
    );
    await waitFor(() =>
      expect(reviewActions.resumeCampaignAction).toHaveBeenCalledTimes(1),
    );
    const [, posted] = actions.saveCampaignSequenceAction.mock.calls[0]!;
    expect([...posted.keys()].sort()).toEqual([
      "currentVersionId",
      "idempotencyKey",
      "lockVersion",
      "roleId",
      "steps",
    ]);
    expect(posted.get("steps")).toBe(captured);
    expect(posted.get("lockVersion")).toBe("4");
    expect(posted.get("currentVersionId")).toBe(versionId);
    const [, resumed] = reviewActions.resumeCampaignAction.mock.calls[0]!;
    expect(resumed.get("versionId")).toBe(savedState.versionId);
    expect(resumed.get("lockVersion")).toBe(savedState.lockVersion);
  });

  it("keeps unchanged copy a no-op save and resumes using its exact returned version", async () => {
    actions.saveCampaignSequenceAction.mockResolvedValue({
      ...savedState,
      code: "unchanged",
      versionId,
      lockVersion: "4",
      versionNumber: 4,
    });
    reviewActions.resumeCampaignAction.mockResolvedValue({
      status: "success",
      code: "resumed",
    });
    renderWithIntl(
      <SequenceEditor preview={previewContext} view={view(undefined, true)} />,
    );
    fireEvent.click(
      within(editorForm()).getByRole("button", {
        name: sequence.resume.saveAndResume,
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: sequence.retick.title,
    });
    expect(within(dialog).getByText(sequence.retick.noChanges)).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: sequence.retick.resumeConfirm,
      }),
    );
    await waitFor(() =>
      expect(reviewActions.resumeCampaignAction).toHaveBeenCalled(),
    );
    const [, resumed] = reviewActions.resumeCampaignAction.mock.calls[0]!;
    expect(resumed.get("versionId")).toBe(versionId);
    expect(resumed.get("lockVersion")).toBe("4");
  });

  it("cannot resume after a conflicting save", async () => {
    actions.saveCampaignSequenceAction.mockResolvedValue({
      status: "error",
      code: "conflict",
      authorName: "Sam Whitfield",
    });
    renderWithIntl(
      <SequenceEditor preview={previewContext} view={view(undefined, true)} />,
    );
    await confirmResume();
    await waitFor(() =>
      expect(within(editorForm()).getByRole("alert")).toHaveTextContent(
        "Sam Whitfield",
      ),
    );
    expect(reviewActions.resumeCampaignAction).not.toHaveBeenCalled();
  });

  it("submits refused edited markup to the server without displaying stale copy as its review", async () => {
    actions.saveCampaignSequenceAction.mockResolvedValue({
      status: "error",
      code: "refused",
      bodyRefusals: [
        {
          position: 1,
          refusal: { code: "variable_unknown", variable: "unknown" },
        },
      ],
      shapeRefusals: [],
    });
    renderWithIntl(
      <SequenceEditor preview={previewContext} view={view(undefined, true)} />,
    );
    const body = within(stepCard(1)).getByRole("textbox", {
      name: sequence.editor.bodyLabel,
    });
    body.textContent = "Hello {unknown}.";
    fireEvent.input(body);
    fireEvent.click(
      within(editorForm()).getByRole("button", {
        name: sequence.resume.saveAndResume,
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: sequence.retick.title,
    });
    expect(
      within(dialog).getByText(sequence.retick.proposedUnavailable),
    ).toBeVisible();
    expect(
      within(dialog).queryByText(sequence.retick.noChanges),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: sequence.retick.resumeConfirm,
      }),
    );
    await waitFor(() =>
      expect(actions.saveCampaignSequenceAction).toHaveBeenCalled(),
    );
    expect(
      actions.saveCampaignSequenceAction.mock.calls[0]![1].get("steps"),
    ).toContain("{unknown}");
    expect(reviewActions.resumeCampaignAction).not.toHaveBeenCalled();
  });
});

/**
 * `screens.md` SC7 and SC24. A step carries its own redraft, and the form it
 * opens names which step it is about before the agent is asked for anything.
 */
describe("redrafting one step", () => {
  it("offers each stored step its own redraft", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);

    for (const position of [1, 2, 3]) {
      expect(
        within(stepCard(position)).getByRole("button", {
          name: sequence.redraft.step,
        }),
      ).toBeVisible();
    }
  });

  it("names the step the form is about", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);

    fireEvent.click(
      within(stepCard(2)).getByRole("button", { name: sequence.redraft.step }),
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("Redraft step 2")).toBeVisible();
    expect(dialog.getByText(sequence.redraft.complaintsLabel)).toBeVisible();
    expect(
      dialog.getByRole("checkbox", {
        name: sequence.redraft.complaints.tooGeneric,
      }),
    ).toBeVisible();
  });

  it("starts another step with empty feedback after cancellation", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);

    fireEvent.click(
      within(stepCard(2)).getByRole("button", { name: sequence.redraft.step }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: sequence.redraft.complaints.tooGeneric,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: sequence.redraft.cancel }),
    );
    fireEvent.click(
      within(stepCard(3)).getByRole("button", { name: sequence.redraft.step }),
    );

    expect(
      screen.getByRole("checkbox", {
        name: sequence.redraft.complaints.tooGeneric,
      }),
    ).not.toBeChecked();
  });

  it("withdraws the action while there are unsaved edits", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);

    fireEvent.change(
      within(stepCard(2)).getByRole("spinbutton", {
        name: sequence.editor.dayLabel,
      }),
      { target: { value: "4" } },
    );

    expect(
      within(stepCard(2)).queryByRole("button", {
        name: sequence.redraft.step,
      }),
    ).not.toBeInTheDocument();
  });
});

/**
 * `screens.md` SC9. Two addresses a CPL would otherwise leave the editor to
 * look up, each one click away.
 *
 * A control is absent rather than disabled when there is no address to insert:
 * the view resolved both against the copy policy already, so a button that is
 * rendered always carries an `href` the save command accepts.
 */
describe("the toolbar's link inserts", () => {
  const inserts = {
    companyDomainHref: "https://warp.dev",
    jobDescriptionHref: "https://warp.dev/careers/senior-sdr",
  };

  /** The bodies the form posted, as the editor serialised them. */
  function postedBodies(): readonly string[] {
    const call = actions.saveCampaignSequenceAction.mock.calls.at(-1);
    const formData: unknown = call?.[1];
    if (!(formData instanceof FormData)) throw new Error("no save was posted");
    const steps: unknown = JSON.parse(String(formData.get("steps")));
    if (!Array.isArray(steps)) throw new Error("no steps were posted");
    return steps.map((entry: { body: string }) => entry.body);
  }

  it("offers neither insert when there is no address to insert", () => {
    renderWithIntl(<SequenceEditor preview={previewContext} view={view()} />);

    expect(
      within(stepCard(1)).queryByRole("button", {
        name: sequence.editor.toolbar.jobDescription,
      }),
    ).not.toBeInTheDocument();
    expect(
      within(stepCard(1)).queryByRole("button", {
        name: sequence.editor.toolbar.companyWebsite,
      }),
    ).not.toBeInTheDocument();
  });

  it("offers each insert independently of the other", () => {
    renderWithIntl(
      <SequenceEditor
        preview={previewContext}
        view={view(undefined, false, {
          companyDomainHref: "https://warp.dev",
          jobDescriptionHref: null,
        })}
      />,
    );

    expect(
      within(stepCard(1)).queryByRole("button", {
        name: sequence.editor.toolbar.jobDescription,
      }),
    ).not.toBeInTheDocument();
    expect(
      within(stepCard(1)).getByRole("button", {
        name: sequence.editor.toolbar.companyWebsite,
      }),
    ).toBeVisible();
  });

  // The proof at this layer: the inserted anchor survives the browser
  // sanitiser into the canonical body the form posts. A body the policy
  // refused would have no canonical form, and the editor would post the
  // document's own markup instead.
  it.each([
    ["jobDescription", "https://warp.dev/careers/senior-sdr"],
    ["companyWebsite", "https://warp.dev"],
  ] as const)(
    "inserts the %s address as a link the policy keeps",
    async (control, href) => {
      renderWithIntl(
        <SequenceEditor
          preview={previewContext}
          view={view(undefined, false, inserts)}
        />,
      );

      fireEvent.click(
        within(stepCard(1)).getByRole("button", {
          name: sequence.editor.toolbar[control],
        }),
      );

      const body = within(stepCard(1)).getByRole("textbox", {
        name: sequence.editor.bodyLabel,
      });
      const anchor = body.querySelector("a");
      expect(anchor?.getAttribute("href")).toBe(href);
      expect(anchor?.textContent).toBe(href);

      await save(savedState);
      expect(postedBodies()[0]).toContain(`<a href="${href}">${href}</a>`);
    },
  );

  // The Outreach tab builds the preview context with no senders when the
  // sending read failed. Both inserts come from the sequence read, so a sending
  // half that could not be read must not take either of them away.
  it("keeps both inserts when the sending half could not be read", () => {
    renderWithIntl(
      <SequenceEditor
        preview={{ ...previewContext, senders: [] }}
        view={view(undefined, false, inserts)}
      />,
    );

    expect(
      within(stepCard(1)).getByRole("button", {
        name: sequence.editor.toolbar.jobDescription,
      }),
    ).toBeVisible();
    expect(
      within(stepCard(1)).getByRole("button", {
        name: sequence.editor.toolbar.companyWebsite,
      }),
    ).toBeVisible();
  });

  it("marks the sequence unsaved as soon as an address is inserted", () => {
    renderWithIntl(
      <SequenceEditor
        preview={previewContext}
        view={view(undefined, false, inserts)}
      />,
    );

    expect(screen.getByText(sequence.editor.saved)).toBeVisible();
    fireEvent.click(
      within(stepCard(1)).getByRole("button", {
        name: sequence.editor.toolbar.companyWebsite,
      }),
    );
    expect(screen.getByText(sequence.editor.unsaved)).toBeVisible();
  });
});
