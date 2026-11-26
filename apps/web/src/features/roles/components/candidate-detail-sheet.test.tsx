import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import type { SourcingReviewFacetsProfile } from "@provena/application";

import type { CandidateDetailResponse } from "@/features/roles/candidate-detail-contract";

/** What the route sends, before the browser parses it. */
type DetailBody = Omit<CandidateDetailResponse, "profile"> &
  Readonly<{ profile: SourcingReviewFacetsProfile | null }>;
import type { CandidateRowView } from "@/features/roles/role-candidates-view-model";
import { CandidateDetailSheet } from "./candidate-detail-sheet";
import { riverProfile } from "@/features/roles/components/candidate-review/results-test-fixtures";

const copy = englishMessages.Product.Role.candidates;
const detailCopy = copy.detail;
const roleId = "11111111-1111-4111-8111-111111111111";
const candidacyId = "00000000-0000-4000-8000-000000000001";
const threadId = "22222222-2222-4222-8222-222222222222";

const row: CandidateRowView = {
  candidacyId,
  currentCompanyName: "Northwind",
  currentTitle: "Staff Engineer",
  foundBy: { kind: "chat", threadId, title: "SDRs from competitors" },
  fullName: "Ada Pipeline",
  linkedinOnly: false,
  score: 87.5,
  state: "cpl_approved",
  tier: 1,
};

type Event = CandidateDetailResponse["history"][number];
const event = (overrides: Partial<Event>): Event => ({
  actorDisplayName: null,
  actorKind: "system",
  fromState: null,
  occurredAt: "2026-09-01T10:00:00.000Z",
  sequenceNumber: 1,
  toState: "surfaced",
  ...overrides,
});

const body = (overrides: Partial<DetailBody> = {}): DetailBody => ({
  candidacyId,
  currentCompanyName: "Northwind",
  currentState: "cpl_approved",
  currentTitle: "Staff Engineer",
  foundBy: {
    source: "crust_search",
    threadId,
    threadNumber: 2,
    title: "SDRs from competitors",
  },
  fullName: "Ada Pipeline",
  headline: "Builds distributed systems",
  history: [
    event({}),
    event({
      actorDisplayName: "Detail Member",
      actorKind: "member",
      fromState: "surfaced",
      occurredAt: "2026-09-01T11:00:00.000Z",
      sequenceNumber: 2,
      toState: "cpl_approved",
    }),
  ],
  linkedinOnly: false,
  origin: "sourcing",
  profile: { profile: riverProfile, schemaVersion: 4, status: "loaded" },
  score: "87.5000",
  stateSince: "2026-09-01T11:00:00.000Z",
  tier: 1,
  ...overrides,
});

const fetchMock = vi.fn();

function respondWith(answer: DetailBody | number) {
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      typeof answer === "number"
        ? new Response(null, { status: answer })
        : Response.json(answer),
    ),
  );
}

async function renderSheet(
  overrides: Partial<Parameters<typeof CandidateDetailSheet>[0]> = {},
) {
  const onOpenChange = vi.fn();
  renderWithIntl(
    <CandidateDetailSheet
      candidacyId={candidacyId}
      onOpenChange={onOpenChange}
      open
      roleId={roleId}
      row={row}
      {...overrides}
    />,
  );
  const dialog = await screen.findByRole("dialog");
  await act(async () => undefined);
  return { dialog, onOpenChange };
}

describe("CandidateDetailSheet", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    respondWith(body());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is a right-hand sheet that fills a phone, stops at 576px and does not slide for reduced motion", async () => {
    const { dialog } = await renderSheet();

    expect(dialog).toHaveAttribute("data-side", "right");
    expect(dialog.className).toContain("data-[side=right]:w-full");
    expect(dialog.className).toContain("data-[side=right]:sm:max-w-xl");
    expect(dialog.className).not.toContain("data-[side=right]:w-3/4");
    expect(dialog.className).not.toContain("data-[side=right]:sm:max-w-sm");
    expect(dialog.className).toContain("motion-reduce:transition-none");
  });

  it("is named for the candidate and described by the headline", async () => {
    const { dialog } = await renderSheet();

    expect(dialog).toHaveAccessibleName("Ada Pipeline");
    expect(dialog).toHaveAccessibleDescription("Builds distributed systems");
  });

  it("describes the candidate by company and title when no headline is saved", async () => {
    respondWith(body({ headline: null }));
    const { dialog } = await renderSheet();

    expect(dialog).toHaveAccessibleDescription("Northwind · Staff Engineer");
  });

  it("draws the header from the row while the detail loads", async () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    const { dialog } = await renderSheet({
      row: { ...row, linkedinOnly: true },
    });

    expect(dialog).toHaveAccessibleName("Ada Pipeline");
    expect(
      within(dialog).getByText("Northwind · Staff Engineer"),
    ).toBeVisible();
    expect(within(dialog).getByText(copy.states.cplApproved)).toBeVisible();
    expect(within(dialog).getByText("87.5 · Tier 1")).toBeVisible();
    expect(within(dialog).getByText(copy.delivery.linkedinOnly)).toBeVisible();
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      detailCopy.loading,
    );
    expect(
      within(dialog).queryByRole("heading", {
        name: detailCopy.pipeline.title,
      }),
    ).toBeNull();
  });

  it("names the chat that found the candidate, as text, before the detail loads", async () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    const { dialog } = await renderSheet();

    expect(within(dialog).getByText("SDRs from competitors")).toBeVisible();
    expect(within(dialog).getByText(copy.foundBy.column)).toBeVisible();
    expect(
      within(dialog)
        .queryAllByRole("link")
        .filter((link) => link.getAttribute("href")?.includes("/sourcing")),
    ).toHaveLength(0);
  });

  it("keeps the found-by line once the detail has loaded", async () => {
    const { dialog } = await renderSheet();

    expect(within(dialog).getByText("SDRs from competitors")).toBeVisible();
  });

  it.each([
    ["no search found it", null, copy.foundBy.none],
    [
      "an import with no chat title found it",
      {
        source: "linkedin_url_import" as const,
        threadId,
        threadNumber: 4,
        title: null,
      },
      copy.foundBy.import,
    ],
  ])(
    "says so in words, with no link, when %s",
    async (_name, foundBy, words) => {
      respondWith(body({ foundBy }));
      const { dialog } = await renderSheet({
        row: {
          ...row,
          foundBy: foundBy === null ? { kind: "none" } : { kind: "import" },
        },
      });

      expect(within(dialog).getByText(words)).toBeVisible();
      expect(
        within(dialog)
          .queryAllByRole("link")
          .filter((link) => link.getAttribute("href")?.includes("/sourcing")),
      ).toHaveLength(0);
    },
  );

  it("tags an autonomously sourced candidate in words before the detail loads", async () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    const { dialog } = await renderSheet({
      row: { ...row, foundBy: { kind: "autonomous" } },
    });

    expect(
      within(dialog).getByText(copy.origin.autonomousSourcing),
    ).toBeVisible();
    expect(within(dialog).queryByText(copy.foundBy.none)).toBeNull();
  });

  it("tags an autonomously sourced candidate once the detail loads, whatever chat the row named", async () => {
    respondWith(body({ foundBy: null, origin: "autonomous_sourcing" }));
    const { dialog } = await renderSheet();

    expect(
      await within(dialog).findByText(copy.origin.autonomousSourcing),
    ).toBeVisible();
    expect(within(dialog).queryByText("SDRs from competitors")).toBeNull();
    expect(within(dialog).queryByText(copy.foundBy.none)).toBeNull();
  });

  it("shows no tag for a candidate of the default origin", async () => {
    const { dialog } = await renderSheet();

    expect(
      within(dialog).queryByText(copy.origin.autonomousSourcing),
    ).toBeNull();
  });

  it("has only a generic title while a candidate that is not on the page loads", async () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    const { dialog } = await renderSheet({ row: null });

    expect(dialog).toHaveAccessibleName(detailCopy.title);
    expect(within(dialog).queryByText(copy.states.cplApproved)).toBeNull();
    expect(within(dialog).queryByText("Not scored")).toBeNull();
  });

  it("names the close button for what it closes", async () => {
    const { dialog } = await renderSheet();

    expect(
      within(dialog).getByRole("button", { name: detailCopy.close }),
    ).toBeVisible();
  });

  it("shows the location and links to LinkedIn from the profile", async () => {
    const { dialog } = await renderSheet();

    expect(
      await within(dialog).findByText("New York, New York, United States"),
    ).toBeVisible();
    const link = within(dialog).getByRole("link", {
      name: "LinkedIn profile for Ada Pipeline",
    });
    expect(link).toHaveAttribute("href", riverProfile.linkedinUrl);
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("nests every section of the sheet at one heading level", async () => {
    const { dialog } = await renderSheet();

    await within(dialog).findByRole("heading", {
      level: 3,
      name: detailCopy.pipeline.title,
    });
    for (const name of [
      detailCopy.history.title,
      "Recent experience",
      "Education",
    ]) {
      expect(
        within(dialog).getByRole("heading", { level: 3, name }),
      ).toBeVisible();
    }
    expect(within(dialog).queryAllByRole("heading", { level: 4 })).toHaveLength(
      0,
    );
  });

  it("keeps the profile-unavailable heading at the same level", async () => {
    respondWith(body({ profile: null }));
    const { dialog } = await renderSheet();

    expect(
      await within(dialog).findByRole("heading", {
        level: 3,
        name: "Recent experience",
      }),
    ).toBeVisible();
  });

  it("marks every step in words: done, current and not yet", async () => {
    const { dialog } = await renderSheet();

    const steps = await within(dialog).findByRole("list", {
      name: detailCopy.pipeline.stagesLabel,
    });
    const items = within(steps).getAllByRole("listitem");
    expect(items).toHaveLength(12);
    const marker = detailCopy.pipeline.marker;
    expect(items[0]).toHaveTextContent(`${marker.done}${copy.states.surfaced}`);
    expect(items[1]).toHaveTextContent(
      `${marker.current}${copy.states.cplApproved}${detailCopy.pipeline.currentBadge}`,
    );
    expect(items[2]).toHaveTextContent(
      `${marker.upcoming}${copy.states.published}`,
    );
    expect(items[11]).toHaveTextContent(
      `${marker.upcoming}${copy.states.hired}`,
    );
  });

  it("marks the in-sequence step skipped, in words, for a candidate published straight to replied", async () => {
    respondWith(
      body({
        currentState: "replied",
        history: [
          event({}),
          event({
            fromState: "surfaced",
            sequenceNumber: 2,
            toState: "cpl_approved",
          }),
          event({
            fromState: "cpl_approved",
            sequenceNumber: 3,
            toState: "published",
          }),
          event({
            actorKind: "person",
            fromState: "published",
            occurredAt: "2026-09-02T10:00:00.000Z",
            sequenceNumber: 4,
            toState: "replied",
          }),
        ],
        linkedinOnly: true,
        stateSince: "2026-09-02T10:00:00.000Z",
      }),
    );
    const { dialog } = await renderSheet();

    const steps = await within(dialog).findByRole("list", {
      name: detailCopy.pipeline.stagesLabel,
    });
    const items = within(steps).getAllByRole("listitem");
    const marker = detailCopy.pipeline.marker;
    expect(items[2]).toHaveTextContent(
      `${marker.done}${copy.states.published}`,
    );
    expect(items[3]).toHaveTextContent(
      `${marker.skipped}${copy.states.inSequence}`,
    );
    expect(items[3]).not.toHaveTextContent(detailCopy.pipeline.currentBadge);
    expect(items[3]?.querySelector("svg")).toBeNull();
    expect(items[4]).toHaveTextContent(
      `${marker.current}${copy.states.replied}${detailCopy.pipeline.currentBadge}`,
    );
  });

  it("marks the client approval skipped for a submission that went straight to the introduction", async () => {
    const path = [
      "surfaced",
      "cpl_approved",
      "published",
      "in_sequence",
      "replied",
      "submitted",
      "introduced",
    ] as const;
    respondWith(
      body({
        currentState: "introduced",
        history: path.map((toState, index) =>
          event({
            fromState: index === 0 ? null : (path[index - 1] ?? null),
            sequenceNumber: index + 1,
            toState,
          }),
        ),
      }),
    );
    const { dialog } = await renderSheet();

    const steps = await within(dialog).findByRole("list", {
      name: detailCopy.pipeline.stagesLabel,
    });
    const items = within(steps).getAllByRole("listitem");
    expect(items[6]).toHaveTextContent(
      `${detailCopy.pipeline.marker.skipped}${copy.states.clientApproved}`,
    );
    expect(items[7]).toHaveTextContent(
      `${detailCopy.pipeline.marker.current}${copy.states.introduced}`,
    );
  });

  it("replaces the rest of the path with the ending a client rejection reached", async () => {
    respondWith(
      body({
        currentState: "rejected_by_client",
        history: [
          event({}),
          event({
            fromState: "surfaced",
            sequenceNumber: 2,
            toState: "cpl_approved",
          }),
          event({
            fromState: "submitted",
            sequenceNumber: 3,
            toState: "introduced",
          }),
          event({
            actorKind: "external_user",
            fromState: "introduced",
            occurredAt: "2026-09-03T10:00:00.000Z",
            sequenceNumber: 4,
            toState: "rejected_by_client",
          }),
        ],
        stateSince: "2026-09-03T10:00:00.000Z",
      }),
    );
    const { dialog } = await renderSheet();

    const steps = await within(dialog).findByRole("list", {
      name: detailCopy.pipeline.stagesLabel,
    });
    const items = within(steps).getAllByRole("listitem");
    const marker = detailCopy.pipeline.marker;
    expect(items.at(-1)).toHaveTextContent(
      `${marker.ended}${copy.states.rejectedByClient}${detailCopy.pipeline.endedBadge}`,
    );
    expect(items.at(-2)).toHaveTextContent(
      `${marker.done}${copy.states.introduced}`,
    );
    expect(within(steps).queryByText(copy.states.hired)).toBeNull();
    expect(within(steps).queryByText(marker.upcoming)).toBeNull();
  });

  it("lists the history newest first, with each kind of actor", async () => {
    respondWith(
      body({
        currentState: "in_sequence",
        history: [
          event({}),
          event({
            actorDisplayName: "Detail Member",
            actorKind: "member",
            fromState: "surfaced",
            occurredAt: "2026-09-01T11:00:00.000Z",
            sequenceNumber: 2,
            toState: "cpl_approved",
          }),
          event({
            actorKind: "provider",
            fromState: "cpl_approved",
            occurredAt: "2026-09-01T12:00:00.000Z",
            sequenceNumber: 3,
            toState: "published",
          }),
          event({
            actorKind: "person",
            fromState: "published",
            occurredAt: "2026-09-01T13:00:00.000Z",
            sequenceNumber: 4,
            toState: "in_sequence",
          }),
        ],
        stateSince: "2026-09-01T13:00:00.000Z",
      }),
    );
    const { dialog } = await renderSheet();

    await within(dialog).findByRole("heading", {
      name: detailCopy.history.title,
    });
    const lines = within(dialog)
      .getAllByRole("list")
      .find((list) => list.textContent?.includes("Detail Member"));
    const text = within(lines as HTMLElement)
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(text).toEqual([
      "In sequence · Sep 1, 2026, 01:00 PM · Candidate",
      "Published · Sep 1, 2026, 12:00 PM · Provider",
      "CPL-approved · Sep 1, 2026, 11:00 AM · Detail Member",
      "Surfaced · Sep 1, 2026, 10:00 AM · System",
    ]);
  });

  it("names a Client's event and a Member whose name is missing", async () => {
    respondWith(
      body({
        currentState: "submitted",
        history: [
          event({}),
          event({
            actorKind: "member",
            fromState: "surfaced",
            occurredAt: "2026-09-01T11:00:00.000Z",
            sequenceNumber: 2,
            toState: "cpl_approved",
          }),
          event({
            actorKind: "external_user",
            fromState: "cpl_approved",
            occurredAt: "2026-09-01T12:00:00.000Z",
            sequenceNumber: 3,
            toState: "submitted",
          }),
        ],
        stateSince: "2026-09-01T12:00:00.000Z",
      }),
    );
    const { dialog } = await renderSheet();

    await within(dialog).findByRole("heading", {
      name: detailCopy.history.title,
    });
    const lines = within(dialog)
      .getAllByRole("list")
      .find((list) => list.textContent?.includes("A team member"));
    expect(
      within(lines as HTMLElement)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Submitted · Sep 1, 2026, 12:00 PM · Client",
      "CPL-approved · Sep 1, 2026, 11:00 AM · A team member",
      "Surfaced · Sep 1, 2026, 10:00 AM · System",
    ]);
  });

  it("says how long the candidate has been in the state", async () => {
    const { dialog } = await renderSheet();

    expect(
      await within(dialog).findByText(
        "CPL-approved since Sep 1, 2026, 11:00 AM",
      ),
    ).toBeVisible();
  });

  it("keeps the pipeline and says the profile is unavailable when this build cannot read it", async () => {
    respondWith(body({ profile: { status: "unsupported_profile" } }));
    const { dialog } = await renderSheet();

    expect(
      await within(dialog).findByRole("heading", {
        name: detailCopy.pipeline.title,
      }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("heading", { name: "Recent experience" }),
    ).toBeVisible();
    expect(
      within(dialog).getByText("Profile details aren't available right now"),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole("heading", { name: "Education" }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole("link", { name: /LinkedIn/u }),
    ).toBeNull();
  });

  it("draws a destructive alert with Retry when the read fails", async () => {
    respondWith(503);
    const { dialog } = await renderSheet();

    const alert = await within(dialog).findByRole("alert");
    expect(within(alert).getByText(detailCopy.unavailable.title)).toBeVisible();
    expect(
      within(alert).getByText(detailCopy.unavailable.description),
    ).toBeVisible();
    expect(
      within(alert).getByRole("button", { name: detailCopy.unavailable.retry }),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole("heading", {
        name: detailCopy.pipeline.title,
      }),
    ).toBeNull();
  });

  it.each([400, 403, 404])(
    "draws a status notice with no Retry for a %s",
    async (status) => {
      respondWith(status);
      const { dialog } = await renderSheet();

      const notice = await within(dialog).findByRole("status");
      expect(notice).toHaveTextContent(detailCopy.notFound);
      expect(
        within(dialog).queryByRole("button", {
          name: detailCopy.unavailable.retry,
        }),
      ).toBeNull();
    },
  );

  it("reads nothing while closed", async () => {
    renderWithIntl(
      <CandidateDetailSheet
        candidacyId={candidacyId}
        onOpenChange={vi.fn()}
        open={false}
        roleId={roleId}
        row={row}
      />,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
