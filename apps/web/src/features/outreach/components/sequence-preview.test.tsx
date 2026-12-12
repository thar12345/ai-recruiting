import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { SequencePreview, type CampaignPreviewStep } from "./sequence-preview";
import {
  resolveCampaignBodyModel,
  toCampaignPreviewSenders,
  type CampaignPreviewContext,
} from "@/features/outreach/sequence-preview-model";
import type { OutreachInboxView } from "@/features/outreach/sending-view-model";
import {
  sendingCopyConformanceCases,
  sendingCopyConformanceContext,
  type CampaignBodyModel,
} from "@provena/domain";
import { resolveCampaignBodyModel as sharedResolveCampaignBodyModel } from "@provena/application";

/**
 * `screens.md` SC13-SC16 and requirements F1-F5.
 *
 * The assertion this file exists for is "switching sender leaves the body
 * alone": one body serves every mailbox, so the picker's whole value is
 * catching a sentence that is only true from one seat. It is asserted twice —
 * on the resolved model as data, and on the text a CPL actually reads — because
 * the second is the check a CPL would otherwise perform by hand.
 */

const sequence = englishMessages.Product.Outreach.sequence;
const preview = sequence.preview;

const priya = Object.freeze({
  email: "priya@warpcareers.example",
  firstName: "Priya",
  id: "55555555-5555-4555-8555-555555555551",
  lastName: "Nair",
  title: "Talent Partner",
});

const mike = Object.freeze({
  email: "mike@warpcareers.example",
  firstName: "Mike",
  id: "55555555-5555-4555-8555-555555555552",
  lastName: "Delgado",
  title: "Recruiting Lead",
});

function context(
  senders: CampaignPreviewContext["senders"] = [priya, mike],
): CampaignPreviewContext {
  return Object.freeze({
    companyName: "Warp",
    roleTitle: "Senior SDR",
    senders: Object.freeze(senders),
  });
}

function paragraph(...runs: readonly string[]): CampaignBodyModel {
  return Object.freeze(
    runs.map((text) =>
      Object.freeze({
        children: Object.freeze([
          Object.freeze({ kind: "text" as const, text }),
        ]),
        kind: "paragraph" as const,
      }),
    ),
  );
}

function step(
  overrides: Partial<CampaignPreviewStep> = {},
): CampaignPreviewStep {
  return Object.freeze({
    body: paragraph("Hi {first_name}, Warp is hiring one {role_title}."),
    dayOffset: 0,
    key: "step-1",
    position: 1,
    renderable: true,
    subject: "quick one, {first_name}",
    ...overrides,
  });
}

function previewRegion() {
  return screen.getByRole("region", { name: preview.title });
}

function email(position: number) {
  return within(previewRegion()).getByRole("article", {
    name: `Step ${String(position)} as it will arrive`,
  });
}

function bodyTextOf(position: number): string {
  // The words alone. The From line and the composed closing are outside this
  // region, which is what makes "the body did not change" a real assertion
  // rather than one the closing could have satisfied on its own.
  return (
    within(email(position)).getByRole("region", {
      name: `Step ${String(position)} message`,
    }).textContent ?? ""
  );
}

describe("SequencePreview", () => {
  it("SC13: renders the From line, the subject and the resolved body", () => {
    renderWithIntl(
      <SequencePreview context={context()} steps={[step()]} unsaved={false} />,
    );

    const first = email(1);
    expect(
      within(first).getByText("Priya Nair · priya@warpcareers.example"),
    ).toBeVisible();
    expect(within(first).getByText("quick one, Sample")).toBeVisible();
    expect(
      within(first).getByText("Hi Sample, Warp is hiring one Senior SDR."),
    ).toBeVisible();
  });

  it("preserves paragraph boundaries and explicit blank lines in the resolved preview", () => {
    const body: CampaignBodyModel = [
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Hi {first_name}," },
          { kind: "break" },
          { kind: "break" },
          { kind: "text", text: "One role to discuss." },
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Thanks" },
          { kind: "break" },
          { kind: "text", text: "{sender_first_name}" },
        ],
      },
    ];
    renderWithIntl(
      <SequencePreview
        context={context()}
        steps={[step({ body })]}
        unsaved={false}
      />,
    );
    const region = within(email(1)).getByRole("region", {
      name: "Step 1 message",
    });
    const paragraphs = region.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toHaveTextContent("Hi Sample,One role to discuss.");
    expect(paragraphs[0]?.querySelectorAll("br")).toHaveLength(2);
    expect(paragraphs[1]).toHaveTextContent("ThanksPriya");
    expect(paragraphs[1]?.querySelectorAll("br")).toHaveLength(1);
  });

  it("F4: composes the closing as two greyed lines under a Provena label", () => {
    renderWithIntl(
      <SequencePreview context={context()} steps={[step()]} unsaved={false} />,
    );

    const first = email(1);
    expect(within(first).getByText(preview.closingLabel)).toBeVisible();
    // `composeSenderClosing` returns "Priya Nair\nTalent Partner @ Warp".
    expect(within(first).getByText("Priya Nair")).toBeVisible();
    expect(within(first).getByText("Talent Partner @ Warp")).toBeVisible();
  });

  it("F5/V1-OUT-37: switching sender changes the From line and the closing and leaves the body identical", () => {
    renderWithIntl(
      <SequencePreview
        context={context()}
        steps={[step({ body: paragraph("Hi {first_name}, one senior seat.") })]}
        unsaved={false}
      />,
    );

    const before = bodyTextOf(1);
    expect(
      within(email(1)).getByText("Priya Nair · priya@warpcareers.example"),
    ).toBeVisible();
    expect(within(email(1)).getByText("Talent Partner @ Warp")).toBeVisible();

    fireEvent.click(
      within(previewRegion()).getByRole("button", {
        name: "Mike Delgado · Recruiting Lead",
      }),
    );

    expect(
      within(email(1)).getByText("Mike Delgado · mike@warpcareers.example"),
    ).toBeVisible();
    expect(within(email(1)).getByText("Mike Delgado")).toBeVisible();
    expect(within(email(1)).getByText("Recruiting Lead @ Warp")).toBeVisible();
    expect(bodyTextOf(1)).toBe(before);
  });

  it("resolves {sender_first_name} to the chosen sender, which is the one thing in the body that may move", () => {
    const body = paragraph("Hi {first_name}, {sender_first_name} here.");
    const values = (firstName: string, title: string) =>
      Object.freeze({
        "{company_name}": "Warp",
        "{first_name}": preview.sampleFirstName,
        "{role_title}": "Senior SDR",
        "{sender_first_name}": firstName,
        "{sender_title}": title,
      });

    expect(
      resolveCampaignBodyModel(body, values("Priya", "Talent Partner")),
    ).not.toEqual(
      resolveCampaignBodyModel(body, values("Mike", "Recruiting Lead")),
    );
    // And a body without the sender variable is byte-identical either way.
    const shared = paragraph("Hi {first_name}, one senior seat.");
    expect(
      resolveCampaignBodyModel(shared, values("Priya", "Talent Partner")),
    ).toEqual(
      resolveCampaignBodyModel(shared, values("Mike", "Recruiting Lead")),
    );
  });

  it("F4: previews the follow-ups as replies carrying the first email's subject", () => {
    renderWithIntl(
      <SequencePreview
        context={context()}
        steps={[step(), step({ dayOffset: 3, key: "step-2", position: 2 })]}
        unsaved={false}
      />,
    );

    expect(within(email(2)).getByText("Re: quick one, Sample")).toBeVisible();
    expect(within(previewRegion()).getByText(preview.replyNote)).toBeVisible();
  });

  it("labels a subjectless first email and its follow-up without inventing a subject", () => {
    renderWithIntl(
      <SequencePreview
        context={context()}
        steps={[
          step({ subject: "" }),
          step({ subject: "", dayOffset: 3, key: "step-2", position: 2 }),
        ]}
        unsaved={false}
      />,
    );
    expect(within(email(1)).getByText(preview.noSubject)).toBeVisible();
    expect(within(email(2)).getByText(preview.replyNoSubject)).toBeVisible();
    expect(within(previewRegion()).getByText(preview.replyNote)).toBeVisible();
  });

  it("SC15/F2: stands a labelled placeholder sender in when the Role has no mailbox", () => {
    renderWithIntl(
      <SequencePreview
        context={context([])}
        steps={[step()]}
        unsaved={false}
      />,
    );

    expect(
      within(previewRegion()).getByText(preview.placeholderBadge),
    ).toBeVisible();
    expect(
      within(previewRegion()).getByText(preview.placeholderNote),
    ).toBeVisible();
    expect(
      within(previewRegion()).queryByRole("button", {
        name: "Priya Nair · Talent Partner",
      }),
    ).toBeNull();
    expect(within(email(1)).getByText("Placeholder Sender")).toBeVisible();
    expect(
      within(email(1)).getByText("Title not set yet @ Warp"),
    ).toBeVisible();
  });

  it("SC16: marks the copy as unsaved while the editor is dirty, and not otherwise", () => {
    const { rerender } = renderWithIntl(
      <SequencePreview context={context()} steps={[step()]} unsaved />,
    );
    expect(
      within(previewRegion()).getByText(preview.unsavedMarker),
    ).toBeVisible();

    rerender(
      <SequencePreview context={context()} steps={[step()]} unsaved={false} />,
    );
    expect(
      within(previewRegion()).queryByText(preview.unsavedMarker),
    ).toBeNull();
  });

  it("says so rather than showing nothing when the current copy cannot be rendered", () => {
    renderWithIntl(
      <SequencePreview
        context={context()}
        steps={[step({ renderable: false })]}
        unsaved
      />,
    );

    expect(within(email(1)).getByText(preview.unrenderable)).toBeVisible();
  });

  it("renders an empty body as a note rather than a blank email", () => {
    renderWithIntl(
      <SequencePreview
        context={context()}
        steps={[step({ body: Object.freeze([]), subject: "" })]}
        unsaved={false}
      />,
    );

    expect(within(email(1)).getByText(preview.emptyBody)).toBeVisible();
    expect(within(email(1)).getByText(preview.noSubject)).toBeVisible();
  });

  it("renders links as elements, never as injected markup", () => {
    const body: CampaignBodyModel = Object.freeze([
      Object.freeze({
        children: Object.freeze([
          Object.freeze({
            children: Object.freeze([
              Object.freeze({
                kind: "text" as const,
                text: "the {role_title}",
              }),
            ]),
            href: "https://warp.example/jobs",
            kind: "link" as const,
          }),
        ]),
        kind: "paragraph" as const,
      }),
    ]);

    renderWithIntl(
      <SequencePreview
        context={context()}
        steps={[step({ body })]}
        unsaved={false}
      />,
    );

    // The variable inside the link's words resolves; the address cannot carry
    // one, so there is nothing there to substitute.
    const link = within(email(1)).getByRole("link", {
      name: "the Senior SDR",
    });
    expect(link).toHaveAttribute("href", "https://warp.example/jobs");
  });
});

describe("toCampaignPreviewSenders", () => {
  it("offers every mailbox on the Role, warming ones included", () => {
    const inbox = (
      id: string,
      firstName: string,
      warmupStatus: OutreachInboxView["warmupStatus"],
    ): OutreachInboxView =>
      Object.freeze({
        origin: "provisioned",
        effectiveDailyCap: 15,
        elapsedHours: null,
        email: `${firstName.toLowerCase()}@warpcareers.example`,
        firstName,
        hasSent: false,
        identityStatus: "verified",
        healthScore: null,
        healthSyncStale: false,
        id,
        isCampaignInbox: false,
        lastHealthSyncAt: null,
        lastName: "Nair",
        localPart: firstName.toLowerCase(),
        providerReportedDailyCap: null,
        safeToSendAt: null,
        sendable: warmupStatus === "ready",
        sendsAs: `${firstName} Nair`,
        slowRampEnabled: true,
        timeProgress: null,
        title: "Talent Partner",
        unmet: Object.freeze([]),
        unusableReason: null,
        warmupStatus,
      });

    expect(
      toCampaignPreviewSenders([
        inbox(priya.id, "Priya", "ready"),
        inbox(mike.id, "Mike", "warming"),
      ]).map((sender) => sender.id),
    ).toEqual([priya.id, mike.id]);
  });
});

describe("Sending shared copy conformance in the actual preview", () => {
  it("uses the application's one resolver through the compatible web export", () => {
    expect(resolveCampaignBodyModel).toBe(sharedResolveCampaignBodyModel);
  });
  it.each(sendingCopyConformanceCases)(
    "renders the serializer fixture: $name",
    (fixture) => {
      renderWithIntl(
        <SequencePreview
          context={{
            companyName: sendingCopyConformanceContext.companyName,
            roleTitle: sendingCopyConformanceContext.roleTitle,
            senders: [priya],
          }}
          steps={[step({ body: fixture.model })]}
          unsaved
        />,
      );
      expect(bodyTextOf(1)).toBe(fixture.previewText);
      expect(within(email(1)).getByText("Priya Nair")).toBeVisible();
      expect(
        within(email(1)).getByText("Talent Partner @ Warp & Co"),
      ).toBeVisible();
      expect(
        within(previewRegion()).getByText(preview.unsavedMarker),
      ).toBeVisible();
      expect(within(email(1)).queryByText(/\{\{firstName\}\}/u)).toBeNull();
    },
  );
});
