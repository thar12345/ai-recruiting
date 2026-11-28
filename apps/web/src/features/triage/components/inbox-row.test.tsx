import englishMessages from "../../../../messages/en.json";
import type { TriageInboxRow, TriageEmailInboxRow } from "@provena/application";
import type { TriageThreadFacts } from "@provena/domain";
import { screen } from "@testing-library/react";
import type { Route } from "next";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { toTriageInboxRowView } from "../view-model";
import { isTriageNameFragment } from "../view-model";
import { InboxRow } from "./inbox-row";

const generatedAt = "2026-09-16T10:00:00.000000+00:00";

function facts(overrides: Partial<TriageThreadFacts> = {}): TriageThreadFacts {
  return {
    classificationJobLive: false,
    classificationState: "labelled",
    closeOutcome: null,
    currentLabel: "interested",
    currentLabelSource: "ai",
    edgeTag: null,
    handledAt: null,
    latestInboundContentAvailable: true,
    latestReplyFromDifferentAddress: false,
    providerStopPending: false,
    reopenedAt: null,
    status: "open",
    triageState: "unread",
    ...overrides,
  };
}

function row(
  overrides: Partial<TriageEmailInboxRow> = {},
  factOverrides: Partial<TriageThreadFacts> = {},
): TriageEmailInboxRow {
  return {
    candidateName: "Dana Fox",
    companyId: "c0000000-0000-4000-8000-000000000002",
    companyName: "Warp",
    conversationId: "c0000000-0000-4000-8000-000000000003",
    facts: facts(factOverrides),
    lastActivityAt: "2026-09-16T08:00:00.000Z",
    latestMessageDirection: "inbound",
    channel: "email",
    receivingMailboxAddress: "sarah@warpcareers.example",
    roleId: "c0000000-0000-4000-8000-000000000006",
    roleTitle: "Sr SDR",
    senderAddress: "dana@example.test",
    snippet: "Thanks Sarah, this sounds interesting",
    subject: "Re: Founding sales at Warp",
    unread: true,
    ...overrides,
  };
}

function renderRow(
  source: TriageInboxRow,
  options: Readonly<{ selected?: boolean; showClosed?: boolean }> = {},
) {
  return renderWithIntl(
    <InboxRow
      generatedAt={generatedAt}
      href={"/triage?thread=synthetic" as Route}
      row={toTriageInboxRowView(source, {
        showClosed: options.showClosed ?? false,
      })}
      selected={options.selected ?? false}
    />,
  );
}

describe("InboxRow", () => {
  it("draws a LinkedIn badge on a LinkedIn row and nothing extra on an email row", () => {
    const { unmount } = renderRow({
      ...row(),
      channel: "linkedin",
      receivingMailboxAddress: null,
      senderAddress: null,
      subject: null,
    });
    expect(screen.getByRole("link")).toHaveAccessibleName(
      "Unread Dana Fox 2h, Sep 16, 08:00 LinkedIn Thanks Sarah, this sounds interesting",
    );
    unmount();
    renderRow(row());
    expect(screen.queryByText("LinkedIn")).toBeNull();
  });

  it("TS5: an unread row names itself unread, with the snippet and no pill", () => {
    renderRow(row());
    const link = screen.getByRole("link");
    expect(link).toHaveAccessibleName(
      "Unread Dana Fox 2h, Sep 16, 08:00 Thanks Sarah, this sounds interesting",
    );
    expect(link).toHaveAttribute("href", "/triage?thread=synthetic");
    expect(link).not.toHaveAttribute("aria-current");
    expect(screen.getByText("Dana Fox")).toHaveClass("font-semibold");
    expect(document.querySelector('[data-slot="badge"]')).toBeNull();
  });

  it("marks the open thread's row as current", () => {
    renderRow(row({ unread: false }), { selected: true });
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("aria-current", "true");
    expect(link).toHaveClass("bg-secondary");
    expect(screen.queryByText("Unread")).toBeNull();
    expect(screen.getByText("Dana Fox")).not.toHaveClass("font-semibold");
  });

  it("prefixes an outbound snippet with You:", () => {
    renderRow(
      row({ latestMessageDirection: "outbound", snippet: "Following up" }),
    );
    expect(screen.getByText("You: Following up")).toBeVisible();
  });

  it("TS6: a reopened row is unread with the Reopened pill", () => {
    renderRow(row({}, { closeOutcome: "declined", triageState: "unread" }));
    expect(screen.getByText("Reopened")).toBeVisible();
    expect(screen.getByText("Unread")).toBeInTheDocument();
  });

  it("TS7: awaiting content shows its pill and the muted placeholder", () => {
    renderRow(
      row(
        { snippet: null },
        {
          classificationState: "awaiting_content",
          currentLabel: null,
          currentLabelSource: null,
          latestInboundContentAvailable: false,
        },
      ),
    );
    expect(screen.getByText("Content not yet available")).toBeVisible();
    expect(screen.getByText("Message content not yet available")).toHaveClass(
      "text-muted-foreground",
    );
  });

  it("TS8: needs a label keeps the real snippet", () => {
    renderRow(
      row(
        {},
        {
          classificationState: "failed",
          currentLabel: null,
          currentLabelSource: null,
        },
      ),
    );
    expect(screen.getByText("Needs a label")).toBeVisible();
    expect(
      screen.getByText("Thanks Sarah, this sounds interesting"),
    ).toBeVisible();
  });

  it("TS9: an unmatched row quotes a fragment name and names the mailbox", () => {
    renderRow(
      row(
        {
          candidateName: "Patel.",
          senderAddress: "jpatel.personal@example.test",
        },
        {
          classificationState: "not_requested",
          currentLabel: null,
          currentLabelSource: null,
          status: "unmatched",
        },
      ),
    );
    expect(screen.getByText("“Patel.”")).toBeVisible();
    expect(screen.getByText("Unmatched")).toBeVisible();
    expect(screen.getByText("Re: Founding sales at Warp")).toBeVisible();
    expect(screen.getByText("to sarah@")).toBeVisible();
  });

  it("TS9: an unmatched row with no display name reads the address, and no subject", () => {
    renderRow(
      row(
        {
          candidateName: null,
          senderAddress: "jpatel.personal@example.test",
          subject: null,
        },
        {
          classificationState: "not_requested",
          currentLabel: null,
          currentLabelSource: null,
          status: "unmatched",
        },
      ),
    );
    expect(screen.getByText("jpatel.personal@example.test")).toBeVisible();
    expect(screen.getByText("No subject")).toBeVisible();
  });

  it.each([
    ["submitted", false, "Submitted"],
    ["declined", false, "Declined"],
    ["not_interested", true, "Stopping at Instantly…"],
  ] as const)(
    "TS10: a closed %s row shows its pill with Show closed on",
    (closeOutcome, providerStopPending, text) => {
      renderRow(
        row(
          { unread: false },
          {
            closeOutcome,
            handledAt: generatedAt,
            providerStopPending,
            triageState: "handled",
          },
        ),
        { showClosed: true },
      );
      expect(screen.getByText(text)).toBeVisible();
    },
  );

  it.each([
    ["alternate_email", "Tagged: alternate address"],
    // Every inline tag name reads as a noun phrase after "Tagged:".
    ["third_party", "Tagged: third-party reply"],
  ] as const)(
    "names the %s tag in the lowest-priority pill",
    (edgeTag, text) => {
      renderRow(row({ unread: false }, { edgeTag }));
      expect(screen.getByText(text)).toBeVisible();
    },
  );

  it.each([
    ["2026-09-16T09:59:40.000Z", "Now"],
    ["2026-09-16T09:15:00.000Z", "45m"],
    ["2026-09-15T12:00:00.000Z", "Yesterday"],
    ["2026-09-04T11:02:00.000Z", "Sep 4"],
  ])("reads %s as %s against generatedAt", (lastActivityAt, text) => {
    renderRow(row({ lastActivityAt }));
    expect(screen.getByText(text)).toHaveAttribute("aria-hidden", "true");
    expect(document.querySelector("time")?.getAttribute("dateTime")).toBe(
      new Date(lastActivityAt).toISOString(),
    );
  });

  it("falls back to the address, then Unknown sender, for a nameless row", () => {
    const view = renderRow(row({ candidateName: null }));
    expect(screen.getByText("dana@example.test")).toBeVisible();
    view.unmount();
    renderRow(row({ candidateName: "  ", senderAddress: null }));
    expect(screen.getByText("Unknown sender")).toBeVisible();
  });
});

describe("isTriageNameFragment (decision 7)", () => {
  it.each([
    ["J. Patel", false],
    ["J.", true],
    ["Patel.", true],
    ["JP", true],
    ["Jo", true],
    ["Dana", false],
    ["Dana Fox.", false],
    // Code points, not UTF-16 units: one emoji is one character.
    ["😀", true],
    ["😀😀😀", false],
  ])("%s → %s", (name, expected) => {
    expect(isTriageNameFragment(name)).toBe(expected);
  });
});

it("names pending historical review without reopening a handled row", () => {
  const source = row(
    { pendingHistoricalReplyReview: true, unread: false },
    {
      status: "unmatched",
      triageState: "handled",
      handledAt: generatedAt,
      closeOutcome: "dismissed",
    },
  );
  renderRow(source, { showClosed: true });
  expect(screen.getByRole("link")).toHaveAccessibleName(
    expect.stringContaining(
      englishMessages.Product.Triage.list.row.pendingHistoricalReview,
    ),
  );
  expect(
    screen.getByText(
      englishMessages.Product.Triage.list.row.pendingHistoricalReview,
    ),
  ).toBeVisible();
  expect(source.facts.triageState).toBe("handled");
  expect(source.facts.closeOutcome).toBe("dismissed");
  expect(
    screen.queryByText(englishMessages.Product.Triage.list.row.unread),
  ).not.toBeInTheDocument();
});
