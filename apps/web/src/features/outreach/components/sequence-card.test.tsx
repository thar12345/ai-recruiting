import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The editor the card now renders reaches the Server Action module, which is
// `server-only`. Mocking the module keeps this file about what the card shows.
const actions = vi.hoisted(() => ({
  requestCampaignCopyDraftAction: vi.fn(),
  saveCampaignSequenceAction: vi.fn(),
}));
vi.mock("@/features/outreach/sequence-actions", () => actions);
const navigation = vi.hoisted(() => ({
  router: { refresh: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation.router,
}));
const reviewActions = vi.hoisted(() => ({
  pauseCampaignAction: vi.fn(),
  resumeCampaignAction: vi.fn(),
  setCampaignClientReviewAction: vi.fn(),
}));
vi.mock("@/features/outreach/campaign-review-actions", () => reviewActions);

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { SequenceCard } from "./sequence-card";
import {
  SequenceMissingRoleCard,
  SequenceUnavailableCard,
} from "./sequence-unavailable-card";
import type {
  CampaignDraftFailure,
  CampaignSequenceSummaryLine,
  CampaignSequenceVersionView,
  CampaignSequenceView,
} from "@/features/outreach/sequence-view-model";

const sequence = englishMessages.Product.Outreach.sequence;
const roleId = "11111111-1111-4111-8111-111111111111";
const campaignId = "22222222-2222-4222-8222-222222222222";
const versionId = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-09-04T12:00:00.000Z");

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

function step(position: number, dayOffset: number, subject: string | null) {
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

function version(
  overrides: Partial<CampaignSequenceVersionView> = {},
): CampaignSequenceVersionView {
  return Object.freeze({
    authorName: "Sam Whitfield",
    createdAt: "2026-09-02T15:00:00.000Z",
    id: versionId,
    origin: "cpl_edited",
    steps: Object.freeze([
      step(1, 0, "quick one"),
      step(2, 3, null),
      step(3, 7, null),
    ]),
    versionNumber: 4,
    ...overrides,
  });
}

function view(
  summaryLine: CampaignSequenceSummaryLine,
  overrides: Partial<CampaignSequenceView> = {},
): CampaignSequenceView {
  return Object.freeze({
    campaignId,
    campaignLockVersion: "4",
    clientReview: { kind: "not_reviewed" } as const,
    clientReviewedVersionId: null,
    companyBrainPending: false,
    currentVersion: version(),
    currentVersionId: versionId,
    draft: null,
    generatedAt: now.toISOString(),
    linkInserts: { companyDomainHref: null, jobDescriptionHref: null },
    roleBrainApproved: true,
    roleId,
    summaryLine,
    ...overrides,
  });
}

// `screens.md` A. At thirty Roles this line is read far more often than the
// card is opened, so every state is asserted on the line and its pill.
describe("the collapsed sequence line", () => {
  it("says nothing has been written, and shows no status pill", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { kind: "not_written" },
          { currentVersion: null, currentVersionId: null },
        )}
      />,
    );
    expect(screen.getByText(sequence.summary.notWritten)).toBeVisible();
    expect(
      screen.queryByText(sequence.statuses.needsReview),
    ).not.toBeInTheDocument();
  });

  // PRD E5, CS7. Approving the Brain asked for a draft; the Company's own
  // research is not finished, so the line says what is being waited on and the
  // pill pairs its colour with a word.
  it("says drafting is waiting on the Company Brain", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { kind: "awaiting_company_brain" },
          {
            companyBrainPending: true,
            currentVersion: null,
            currentVersionId: null,
          },
        )}
      />,
    );
    expect(
      screen.getByText(sequence.summary.awaitingCompanyBrain),
    ).toBeVisible();
    expect(screen.getByText(sequence.statuses.waiting)).toBeVisible();
  });

  it("names the steps, their days and that no client has seen them", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          dayOffsets: [0, 3, 7],
          kind: "unreviewed",
          stepCount: 3,
        })}
      />,
    );
    expect(
      screen.getByText("3 steps · day 0, 3, and 7 · not client-reviewed"),
    ).toBeVisible();
    expect(screen.getByText(sequence.statuses.needsReview)).toBeVisible();
  });

  it("preserves unsaved copy when the sequence disclosure is closed and reopened", async () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "unreviewed", dayOffsets: [0, 3, 7], stepCount: 3 })}
      />,
    );
    const toggle = screen.getByRole("button", { name: sequence.toggle });
    fireEvent.change(
      screen.getByRole("textbox", { name: sequence.editor.subjectLabel }),
      { target: { value: "Keep this unsaved subject" } },
    );
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: sequence.editor.subjectLabel }),
      ).toBeNull(),
    );
    fireEvent.click(toggle);
    expect(
      await screen.findByRole("textbox", {
        name: sequence.editor.subjectLabel,
      }),
    ).toHaveValue("Keep this unsaved subject");
  });

  it("names the reviewer and the day they signed off", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          kind: "reviewed",
          reviewedAt: "2026-09-02T16:10:00.000Z",
          reviewedBy: "Sam Whitfield",
          stepCount: 3,
        })}
      />,
    );
    expect(
      screen.getByText("3 steps · reviewed by Sam Whitfield, Sep 2, 2026"),
    ).toBeVisible();
    expect(screen.getByText(sequence.statuses.clientReviewed)).toBeVisible();
  });

  it("falls back to an unattributed review when the reviewer cannot be named", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          kind: "reviewed",
          reviewedAt: "2026-09-02T16:10:00.000Z",
          reviewedBy: null,
          stepCount: 3,
        })}
      />,
    );
    expect(
      screen.getByText("3 steps · client-reviewed Sep 2, 2026"),
    ).toBeVisible();
  });

  it("states the recorded launch and version without claiming provider activation or sends", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          kind: "live",
          launchedAt: "2026-09-04T09:00:00.000Z",
          stepCount: 3,
          versionNumber: 4,
        })}
      />,
    );
    expect(
      screen.getByText("3 steps · launch recorded Sep 4, 2026 · v4"),
    ).toBeVisible();
    expect(screen.getByText(sequence.statuses.live)).toBeVisible();
    expect(screen.queryByText(/^live$/iu)).not.toBeInTheDocument();
  });

  // Campaign state changes before provider readback. The sequence card has no
  // provider projection, so it points to Sending progress instead of claiming
  // that a requested pause has physically stopped delivery.
  it("keeps a paused campaign explicit about provider confirmation", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "paused_for_editing" })}
      />,
    );
    expect(screen.getByText(sequence.summary.pausedForEditing)).toBeVisible();
    expect(screen.getByText(sequence.statuses.paused)).toBeVisible();
    expect(screen.getByText(sequence.paused.alertTitle)).toBeVisible();
    expect(screen.getByText(sequence.paused.alertDescription)).toBeVisible();
  });

  // SC5. A live campaign is read-only and carries the one action that makes
  // it editable again.
  it("offers a live campaign the pause and no tick", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          kind: "live",
          launchedAt: "2026-09-04T09:00:00.000Z",
          stepCount: 3,
          versionNumber: 4,
        })}
      />,
    );
    // A live card opens collapsed, and SC5's one action lives in the card it
    // expands into.
    fireEvent.click(screen.getByRole("button", { name: sequence.toggle }));
    expect(
      screen.getByRole("button", { name: sequence.live.pause }),
    ).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: sequence.review.checkboxLabel }),
    ).not.toBeInTheDocument();
  });

  it("keeps launched stored bodies, sender previews and thread subjects readable without editing", () => {
    renderWithIntl(
      <SequenceCard
        preview={{
          ...previewContext,
          senders: [
            ...previewContext.senders,
            {
              email: "mike@warpcareers.example",
              firstName: "Mike",
              id: "55555555-5555-4555-8555-555555555552",
              lastName: "Delgado",
              title: "Recruiting Lead",
            },
          ],
        }}
        view={view({
          kind: "live",
          launchedAt: "2026-09-04T09:00:00.000Z",
          stepCount: 3,
          versionNumber: 4,
        })}
      />,
    );
    expect(
      screen.queryByRole("region", { name: sequence.preview.title }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: sequence.toggle }));

    const preview = within(
      screen.getByRole("region", { name: sequence.preview.title }),
    );
    const emails = preview.getAllByRole("article");
    expect(emails).toHaveLength(3);
    for (const [index, email] of emails.entries()) {
      const contents = within(email);
      expect(
        contents.getByRole("region", { name: `Step ${index + 1} message` }),
      ).toHaveTextContent(`Step ${index + 1}.`);
      expect(
        contents.getByText(index === 0 ? "quick one" : "Re: quick one", {
          exact: true,
        }),
      ).toBeVisible();
      expect(contents.getByText("Priya Nair", { exact: true })).toBeVisible();
      expect(contents.getByText("Talent Partner @ Warp")).toBeVisible();
      expect(contents.getByText(sequence.preview.closingLabel)).toBeVisible();
    }

    fireEvent.click(
      preview.getByRole("button", { name: "Mike Delgado · Recruiting Lead" }),
    );
    for (const [index, email] of emails.entries()) {
      const contents = within(email);
      expect(
        contents.getByRole("region", { name: `Step ${index + 1} message` }),
      ).toHaveTextContent(`Step ${index + 1}.`);
      expect(contents.getByText("Mike Delgado", { exact: true })).toBeVisible();
      expect(contents.getByText("Recruiting Lead @ Warp")).toBeVisible();
    }
    expect(
      screen.getByRole("button", { name: sequence.history.open }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: sequence.live.pause }),
    ).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("form", { name: sequence.editor.formLabel }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: sequence.review.checkboxLabel }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(sequence.preview.unsavedMarker),
    ).not.toBeInTheDocument();
  });

  // The paused card's resume carries the attestation, so the tick is not
  // offered beside it: it would be refused while the campaign is paused.
  it("offers a paused campaign the resume rather than the tick", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "paused_for_editing" })}
      />,
    );
    expect(
      screen.getByRole("button", { name: sequence.resume.saveAndResume }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: sequence.resume.saveOnly }),
    ).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: sequence.review.checkboxLabel }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: sequence.live.pause }),
    ).not.toBeInTheDocument();
  });
});

describe("draft source provenance", () => {
  it("shows the pinned source versions and a warning when one is stale", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          {
            currentVersion: version({
              sourceProvenance: {
                companyBrainVersionNumber: 5,
                jobDescriptionVersionNumber: 3,
                roleBrainVersionNumber: 8,
                stale: true,
              },
            }),
          },
        )}
      />,
    );

    expect(screen.getByText(sequence.provenance.staleTitle)).toBeVisible();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Role Brain v8");
    expect(status).toHaveTextContent("Company Brain v5");
    expect(status).toHaveTextContent("JD v3");
    expect(status).toHaveTextContent(sequence.provenance.staleDescription);
  });
});

describe("the expanded sequence card", () => {
  // The read-only list is what a CPL sees when the card cannot be edited. A
  // Brain that is a draft again after an edit is that state with copy already
  // written, which is why this reads the stored steps rather than the editor.
  it("shows the version, who wrote it and each step's day and subject", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          { roleBrainApproved: false },
        )}
      />,
    );
    expect(
      screen.getByText(
        "Version 4 · Edited · Sam Whitfield · Sep 2, 2026, 03:00 PM",
      ),
    ).toBeVisible();

    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(3);
    expect(within(steps[0]!).getByText("Step 1")).toBeVisible();
    expect(within(steps[0]!).getByText("Day 0")).toBeVisible();
    expect(within(steps[0]!).getByText("Subject: quick one")).toBeVisible();
    // PRD V1-OUT-32: only the first email carries a subject; the follow-ups
    // reply on its thread, so the card says that rather than showing a field.
    expect(
      within(steps[1]!).getByText(sequence.steps.inheritedSubject),
    ).toBeVisible();
    expect(within(steps[2]!).getByText("Day 7")).toBeVisible();
  });

  // `app.members.display_name` is nullable, so a version whose author cannot be
  // named is still a version and still says when it was written.
  it("drops the author from the provenance line when it has no name", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          { currentVersion: version({ authorName: null }) },
        )}
      />,
    );
    expect(
      screen.getByText("Version 4 · Edited · Sep 2, 2026, 03:00 PM"),
    ).toBeVisible();
  });

  it("offers an empty state when no copy has been written", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { kind: "not_written" },
          {
            currentVersion: null,
            currentVersionId: null,
            roleBrainApproved: false,
          },
        )}
      />,
    );
    expect(screen.getByText(sequence.empty.title)).toBeVisible();
    expect(screen.getByText(sequence.empty.description)).toBeVisible();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  // PRD V1-OUT-27. `private.save_campaign_sequence` refuses a Role whose Brain
  // is still a draft, so the card says why rather than implying it would work.
  it("says why nothing can be written while the Role Brain is a draft", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "not_written" }, { roleBrainApproved: false })}
      />,
    );
    expect(screen.getByText(sequence.brainLocked.title)).toBeVisible();
    expect(screen.getByText(sequence.brainLocked.description)).toBeVisible();
  });

  it("does not mention the Brain once it is approved", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "not_written" })}
      />,
    );
    expect(
      screen.queryByText(sequence.brainLocked.title),
    ).not.toBeInTheDocument();
  });

  // PRD V1-OUT-8. An approved Brain is what turns the card into the editor,
  // and a launched campaign keeps it read-only whatever the Brain says.
  it("becomes the editor once the Brain is approved, and not before", () => {
    const { unmount } = renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          { roleBrainApproved: false },
        )}
      />,
    );
    expect(
      screen.queryByRole("button", { name: sequence.editor.save }),
    ).not.toBeInTheDocument();
    unmount();

    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          dayOffsets: [0, 3, 7],
          kind: "unreviewed",
          stepCount: 3,
        })}
      />,
    );
    expect(
      screen.getByRole("button", { name: sequence.editor.save }),
    ).toBeVisible();
  });

  // A reviewed or live sequence collapses so the tab leads with what is next.
  it("opens on the states a CPL came to act on and stays shut on the others", () => {
    const { unmount } = renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          { roleBrainApproved: false },
        )}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    unmount();

    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          {
            kind: "reviewed",
            reviewedAt: "2026-09-02T16:10:00.000Z",
            reviewedBy: "Sam Whitfield",
            stepCount: 3,
          },
          { roleBrainApproved: false },
        )}
      />,
    );
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: sequence.toggle }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});

// The two halves of the tab fail independently: a sequence that cannot be read
// leaves the sending cards standing, and says nothing about the copy it could
// not see.
describe("the sequence card when its own read failed", () => {
  it("reports the read failure without describing the copy", () => {
    renderWithIntl(<SequenceUnavailableCard />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      sequence.unavailableTitle,
    );
    expect(
      screen.queryByText(sequence.summary.notWritten),
    ).not.toBeInTheDocument();
  });

  it("reports a Role it has no record of", () => {
    renderWithIntl(<SequenceMissingRoleCard />);
    expect(screen.getByText(sequence.missingRoleTitle)).toBeVisible();
    expect(screen.getByText(sequence.missingRoleDescription)).toBeVisible();
  });
});

/**
 * `screens.md` SC3 and `architecture.md` §5.5. Six distinct states, each naming
 * what to do next and each keeping the manual path open.
 *
 * The table is the test: a case missing from it is a state nobody checked, and
 * the distinctness assertion below is what stops two of them quietly rendering
 * the same sentence, which is how a mapping regression would otherwise look.
 */
describe("the six drafting failures", () => {
  const failures = [
    "configuration",
    "credits",
    "exhausted",
    "invalidOutput",
    "refused",
    "timeout",
  ] as const;

  function failedView(failure: CampaignDraftFailure) {
    return view(
      { failure, kind: "draft_failed" },
      {
        currentVersion: null,
        currentVersionId: null,
        draft: {
          createdAt: "2026-09-04T11:00:00.000Z",
          failure,
          id: "66666666-6666-4666-8666-666666666666",
          inFlight: false,
          scope: "sequence",
          stepPosition: null,
        },
      },
    );
  }

  it.each(failures)(
    "names %s on its own, and keeps writing it open",
    (failure) => {
      renderWithIntl(
        <SequenceCard preview={previewContext} view={failedView(failure)} />,
      );

      const alert = within(screen.getByRole("alert"));
      expect(alert.getByText(sequence.drafting.errors[failure])).toBeVisible();
      expect(alert.getByText(sequence.drafting.manualPath)).toBeVisible();
      expect(
        screen.getByText(
          `Drafting failed — ${sequence.drafting.reasons[failure]}`,
        ),
      ).toBeVisible();
      expect(screen.getByText(sequence.statuses.failed)).toBeVisible();
    },
  );

  it("gives every one of the six a message of its own", () => {
    const messages = failures.map(
      (failure) => sequence.drafting.errors[failure],
    );
    expect(new Set(messages).size).toBe(failures.length);
    const reasons = failures.map(
      (failure) => sequence.drafting.reasons[failure],
    );
    expect(new Set(reasons).size).toBe(failures.length);
    // The seventh is deliberately not one of the six: everything the CPL can do
    // nothing about collapses into it.
    expect(messages).not.toContain(sequence.drafting.errors.unknown);
  });

  it("offers a retry that carries no complaint when there is no copy yet", () => {
    renderWithIntl(
      <SequenceCard preview={previewContext} view={failedView("timeout")} />,
    );

    expect(
      within(screen.getByRole("alert")).getByRole("button", {
        name: sequence.drafting.retry,
      }),
    ).toBeVisible();
  });

  it("asks for a reason instead when there is copy to object to", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { failure: "timeout", kind: "draft_failed" },
          {
            draft: {
              createdAt: "2026-09-04T11:00:00.000Z",
              failure: "timeout",
              id: "66666666-6666-4666-8666-666666666666",
              inFlight: false,
              scope: "sequence",
              stepPosition: null,
            },
          },
        )}
      />,
    );

    const alert = within(screen.getByRole("alert"));
    expect(
      alert.getByRole("button", { name: sequence.redraft.all }),
    ).toBeVisible();
    expect(
      alert.queryByRole("button", { name: sequence.drafting.retry }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: sequence.redraft.all }),
    ).toHaveLength(1);
  });
});

describe("an editable stored sequence", () => {
  it("withdraws Redraft all while the editor has unsaved changes", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          dayOffsets: [0, 3, 7],
          kind: "unreviewed",
          stepCount: 3,
        })}
      />,
    );

    expect(
      screen.getByRole("button", { name: sequence.redraft.all }),
    ).toBeVisible();
    fireEvent.change(
      screen.getByRole("textbox", { name: sequence.editor.subjectLabel }),
      { target: { value: "Unsaved subject" } },
    );
    expect(
      screen.queryByRole("button", { name: sequence.redraft.all }),
    ).not.toBeInTheDocument();
  });

  it("loads a newly current stored version after the route refreshes", () => {
    const initial = view({
      dayOffsets: [0, 3, 7],
      kind: "unreviewed",
      stepCount: 3,
    });
    const rendered = renderWithIntl(
      <SequenceCard preview={previewContext} view={initial} />,
    );

    rendered.rerender(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 4, 8], kind: "unreviewed", stepCount: 3 },
          {
            campaignLockVersion: "5",
            currentVersionId: "77777777-7777-4777-8777-777777777777",
            currentVersion: version({
              id: "77777777-7777-4777-8777-777777777777",
              steps: Object.freeze([
                step(1, 0, "restored subject"),
                step(2, 4, null),
                step(3, 8, null),
              ]),
              versionNumber: 5,
            }),
          },
        )}
      />,
    );

    expect(
      screen.getByRole("textbox", { name: sequence.editor.subjectLabel }),
    ).toHaveValue("restored subject");
  });
});

describe("a draft in flight", () => {
  const drafting = view(
    {
      companyBrainVersionNumber: 1,
      jobDescriptionVersionNumber: 3,
      kind: "drafting",
      roleBrainVersionNumber: 2,
    },
    {
      currentVersion: null,
      currentVersionId: null,
      draft: {
        createdAt: "2026-09-04T11:00:00.000Z",
        failure: null,
        id: "66666666-6666-4666-8666-666666666666",
        inFlight: true,
        scope: "sequence",
        stepPosition: null,
      },
    },
  );

  it("names the versions it is reading, and says the CPL may leave", () => {
    renderWithIntl(<SequenceCard preview={previewContext} view={drafting} />);

    expect(
      screen.getByText(
        "Drafting from Role Brain v2 · Company Brain v1 · JD v3",
      ),
    ).toBeVisible();
    expect(screen.getByText(sequence.statuses.working)).toBeVisible();
    const status = within(screen.getByRole("status"));
    expect(
      status.getByText(sequence.drafting.inFlightDescription),
    ).toBeVisible();
  });

  it("refreshes the route until the background draft reaches a terminal state", () => {
    vi.useFakeTimers();
    navigation.router.refresh.mockClear();
    const rendered = renderWithIntl(
      <SequenceCard preview={previewContext} view={drafting} />,
    );

    act(() => vi.advanceTimersByTime(6_000));
    expect(navigation.router.refresh).toHaveBeenCalledTimes(3);

    act(() =>
      rendered.rerender(
        <SequenceCard
          preview={previewContext}
          view={view({
            dayOffsets: [0, 3, 7],
            kind: "unreviewed",
            stepCount: 3,
          })}
        />,
      ),
    );
    act(() => vi.advanceTimersByTime(4_000));
    expect(navigation.router.refresh).toHaveBeenCalledTimes(3);

    rendered.unmount();
    vi.useRealTimers();
  });

  it("offers no editor while the agent is writing", () => {
    renderWithIntl(<SequenceCard preview={previewContext} view={drafting} />);

    expect(
      screen.queryByRole("form", { name: sequence.editor.formLabel }),
    ).not.toBeInTheDocument();
  });
});

describe("nothing written yet", () => {
  const empty = view(
    { kind: "not_written" },
    { currentVersion: null, currentVersionId: null },
  );

  it("offers two actions rather than an empty form", () => {
    renderWithIntl(<SequenceCard preview={previewContext} view={empty} />);

    expect(
      screen.getByRole("button", { name: sequence.drafting.start }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: sequence.drafting.writeItMyself }),
    ).toBeVisible();
    expect(
      screen.queryByRole("form", { name: sequence.editor.formLabel }),
    ).not.toBeInTheDocument();
  });

  it("reveals the editor once the CPL says they will write it", () => {
    renderWithIntl(<SequenceCard preview={previewContext} view={empty} />);

    fireEvent.click(
      screen.getByRole("button", { name: sequence.drafting.writeItMyself }),
    );

    expect(
      screen.getByRole("form", { name: sequence.editor.formLabel }),
    ).toBeVisible();
  });

  // PRD E5, CS7. The page is a snapshot: research that finished a moment ago
  // is not visible to it, and the command names its own refusal, so the wait is
  // explained and both actions stay.
  it("explains the wait without withdrawing either action", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { kind: "awaiting_company_brain" },
          {
            companyBrainPending: true,
            currentVersion: null,
            currentVersionId: null,
          },
        )}
      />,
    );

    expect(screen.getByText(sequence.awaitingCompanyBrain.title)).toBeVisible();
    expect(
      screen.getByText(sequence.awaitingCompanyBrain.description),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: sequence.drafting.start }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: sequence.drafting.writeItMyself }),
    ).toBeVisible();
  });
});
