import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { cardView } from "../autonomous-sourcing-review-test-fixtures";
import { AutonomousSourcingReviewEvidence } from "./autonomous-sourcing-review-evidence";

const copy = englishMessages.Product.AutonomousSourcing.role.review;

describe("AutonomousSourcingReviewEvidence", () => {
  it("says the verdict in words, with the judge's reason", () => {
    renderWithIntl(<AutonomousSourcingReviewEvidence card={cardView()} />);

    const section = screen
      .getByRole("heading", { name: copy.judgeVerdict })
      .closest("section")!;
    expect(within(section).getByText(copy.verdict.strong)).toBeInTheDocument();
    expect(
      within(section).getByText(
        "Meets the first must-have and the second is not stated.",
      ),
    ).toBeInTheDocument();
  });

  it.each([
    ["strong", copy.verdict.strong],
    ["maybe", copy.verdict.maybe],
    ["no", copy.verdict.no],
  ] as const)("labels a %s verdict", (verdict, label) => {
    renderWithIntl(
      <AutonomousSourcingReviewEvidence card={cardView({ verdict })} />,
    );

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("labels a drawn judge rejection in words, with the reason it is shown", () => {
    renderWithIntl(
      <AutonomousSourcingReviewEvidence
        card={cardView({ rejectSample: true, verdict: "no" })}
      />,
    );

    const section = screen
      .getByRole("heading", { name: copy.judgeVerdict })
      .closest("section")!;
    expect(
      within(section).getByText(copy.aiRejected, { exact: true }),
    ).toBeVisible();
    expect(
      within(section).getByText(copy.aiRejectedHint, { exact: true }),
    ).toBeVisible();
    expect(within(section).getByText(copy.verdict.no)).toBeInTheDocument();
  });

  it("does not label a person the judge queued as AI rejected", () => {
    renderWithIntl(<AutonomousSourcingReviewEvidence card={cardView()} />);

    expect(screen.queryByText(copy.aiRejected)).not.toBeInTheDocument();
    expect(screen.queryByText(copy.aiRejectedHint)).not.toBeInTheDocument();
  });

  it("reads every must-have with its reading and its quoted evidence", () => {
    renderWithIntl(<AutonomousSourcingReviewEvidence card={cardView()} />);

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(
      within(items[0]!).getByText("Five years running payment systems"),
    ).toBeInTheDocument();
    expect(within(items[0]!).getByText(copy.reading.met)).toBeInTheDocument();
    expect(
      within(items[0]!).getByText("Evidence: “Led card payment systems.”"),
    ).toBeInTheDocument();
    expect(
      within(items[1]!).getByText(copy.reading.cant_tell),
    ).toBeInTheDocument();
    expect(within(items[1]!).getByText(copy.noEvidence)).toBeInTheDocument();
  });

  it("labels a must-have that is not met as such", () => {
    renderWithIntl(
      <AutonomousSourcingReviewEvidence
        card={cardView({
          mustHaves: [
            {
              evidence: "Only two years in payments.",
              reading: "not_met",
              stableKey: "must_have:1",
              text: "Five years running payment systems",
            },
          ],
        })}
      />,
    );

    expect(screen.getByText(copy.reading.not_met)).toBeInTheDocument();
  });

  it("says when the Role Brain has no must-haves", () => {
    renderWithIntl(
      <AutonomousSourcingReviewEvidence card={cardView({ mustHaves: [] })} />,
    );

    expect(screen.getByText(copy.noMustHaves)).toBeInTheDocument();
  });

  it("lists the warning signs the judge found and leaves the section out otherwise", () => {
    const { rerender } = renderWithIntl(
      <AutonomousSourcingReviewEvidence card={cardView()} />,
    );
    expect(
      screen.queryByRole("heading", { name: copy.antiPatternsTitle }),
    ).not.toBeInTheDocument();

    rerender(
      <AutonomousSourcingReviewEvidence
        card={cardView({
          antiPatterns: [
            {
              evidence: "Changed employer every year.",
              stableKey: "anti_pattern:1",
              text: "Hops jobs every year",
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByRole("heading", { name: copy.antiPatternsTitle }),
    ).toBeInTheDocument();
    expect(screen.getByText("Hops jobs every year")).toBeInTheDocument();
    expect(
      screen.getByText("Evidence: “Changed employer every year.”"),
    ).toBeInTheDocument();
  });

  it.each([
    ["mentioned", "named in the Role Brain"],
    ["recommended", "recommended for this Role"],
    ["market", "from the market"],
  ] as const)(
    "says which company's search found the person, as %s",
    (group, words) => {
      renderWithIntl(
        <AutonomousSourcingReviewEvidence
          card={cardView({
            foundBy: {
              companyName: "Aurora Pay",
              group,
              targetCompanyId: "00000000-0000-4000-8000-000000000501",
            },
          })}
        />,
      );

      expect(
        screen.getByText(`Found by searching Aurora Pay (${words}).`),
      ).toBeInTheDocument();
    },
  );
});

describe("the market signals of the company that found the person", () => {
  const news = {
    kind: "layoffs",
    occurredOn: "2026-11-13",
    signalId: "00000000-0000-4000-8000-000000000101",
    source: {
      publisher: "news.example.test",
      type: "news",
      url: "https://news.example.test/story-1",
    },
    strength: "high",
  } as const;
  const matched = {
    dormant: false,
    marketCompanyId: "00000000-0000-4000-8000-000000000901",
    status: "matched",
    summary: {
      liveSignalCount: 1,
      score: 30,
      scoreState: "current",
      scoredOn: "2026-11-23",
      signals: [news],
      signalsTruncated: false,
    },
  } as const;

  it("shows the score beside the signals that make it up, under a heading that names the company", () => {
    renderWithIntl(
      <AutonomousSourcingReviewEvidence card={cardView({ market: matched })} />,
    );

    const section = screen
      .getByRole("heading", { name: "Market signals for Aurora Pay" })
      .closest("section")!;
    expect(within(section).getByText("Openness score 30")).toBeVisible();
    const list = within(section).getByRole("list", { name: "Live signals" });
    expect(within(list).getByText("Layoffs")).toBeVisible();
    expect(within(list).getByText("High strength")).toBeVisible();
    const link = within(list).getByRole("link", {
      name: "Read on news.example.test (opens in a new tab)",
    });
    expect(link).toHaveAttribute("href", "https://news.example.test/story-1");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
  });

  it("says a company no market company matches is not tracked", () => {
    renderWithIntl(
      <AutonomousSourcingReviewEvidence
        card={cardView({ market: { status: "untracked" } })}
      />,
    );

    expect(screen.getByText("Not tracked in market signals")).toBeVisible();
    expect(screen.queryByText(/Openness score/u)).toBeNull();
  });

  it("says the signals could not be loaded, draws no score and keeps the rest of the card", () => {
    renderWithIntl(
      <AutonomousSourcingReviewEvidence
        card={cardView({ market: { status: "unavailable" } })}
      />,
    );

    expect(
      screen.getByText("Market signals couldn't be loaded."),
    ).toBeVisible();
    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(
      screen.getByText(
        "Found by searching Aurora Pay (named in the Role Brain).",
      ),
    ).toBeInTheDocument();
  });

  it("hides the score of a stale company and shows its last known signals", () => {
    renderWithIntl(
      <AutonomousSourcingReviewEvidence
        card={cardView({
          market: {
            ...matched,
            summary: {
              ...matched.summary,
              score: null,
              scoreState: "stale",
              scoredOn: "2026-11-20",
            },
          },
        })}
      />,
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(
      screen.getByRole("list", { name: "Last known signals, Nov 20, 2026" }),
    ).toBeVisible();
  });
});
