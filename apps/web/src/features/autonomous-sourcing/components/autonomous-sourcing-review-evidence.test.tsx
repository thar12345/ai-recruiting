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
    functionKey: null,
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
  describe("seniority", () => {
    const seniority = copy.seniority;
    const view = (
      overrides: Partial<
        NonNullable<ReturnType<typeof cardView>["seniority"]>
      > = {},
    ) => ({
      bandLevelMax: "senior" as const,
      bandLevelMin: "mid" as const,
      fit: "within" as const,
      level: "senior" as const,
      ...overrides,
    });
    const section = () =>
      screen
        .getByRole("heading", { name: seniority.title })
        .closest("section")!;

    it("says nothing of level for a judgement that recorded none", () => {
      renderWithIntl(<AutonomousSourcingReviewEvidence card={cardView()} />);

      expect(
        screen.queryByRole("heading", { name: seniority.title }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(seniority.fit.within)).not.toBeInTheDocument();
    });

    it("names the level the title states and says it is within the band", () => {
      renderWithIntl(
        <AutonomousSourcingReviewEvidence
          card={cardView({ seniority: view() })}
        />,
      );

      expect(
        within(section()).getByText(seniority.fit.within),
      ).toBeInTheDocument();
      expect(
        within(section()).getByText("Current title reads as Senior."),
      ).toBeInTheDocument();
      expect(
        within(section()).getByText("The Role aims at Mid-level to Senior."),
      ).toBeInTheDocument();
      expect(
        within(section()).queryByText(seniority.aboveHint),
      ).not.toBeInTheDocument();
    });

    it("reads a spanning title at the band's own level, so the card does not contradict itself", () => {
      renderWithIntl(
        <AutonomousSourcingReviewEvidence
          card={cardView({
            seniority: view({
              bandLevelMax: "executive",
              bandLevelMin: "director",
              fit: "within",
              level: "director",
            }),
          })}
        />,
      );

      expect(
        within(section()).getByText(seniority.fit.within),
      ).toBeInTheDocument();
      expect(
        within(section()).getByText("Current title reads as Director."),
      ).toBeInTheDocument();
      expect(
        within(section()).getByText("The Role aims at Director to Executive."),
      ).toBeInTheDocument();
      expect(
        within(section()).queryByText(/reads as Manager/u),
      ).not.toBeInTheDocument();
    });

    it.each([
      ["above", "lead", "Current title reads as Lead or staff."],
      ["below", "junior", "Current title reads as Junior."],
    ] as const)(
      "says a person %s the band in words and why the verdict is no",
      (fit, level, titleLine) => {
        renderWithIntl(
          <AutonomousSourcingReviewEvidence
            card={cardView({
              rejectSample: true,
              seniority: view({ fit, level }),
              verdict: "no",
            })}
          />,
        );

        expect(within(section()).getByText(seniority.fit[fit])).toBeVisible();
        expect(within(section()).getByText(titleLine)).toBeVisible();
        expect(
          within(section()).getByText(seniority[`${fit}Hint`]),
        ).toBeVisible();
      },
    );

    it("says the work history decided when the title states no level", () => {
      renderWithIntl(
        <AutonomousSourcingReviewEvidence
          card={cardView({
            seniority: view({ fit: "above", level: null }),
            verdict: "no",
          })}
        />,
      );

      expect(
        within(section()).getByText(seniority.fromWorkHistory),
      ).toBeInTheDocument();
      expect(
        within(section()).queryByText(/Current title reads as/u),
      ).not.toBeInTheDocument();
    });

    it("says the level is unknown when neither the title nor the work history places the person", () => {
      renderWithIntl(
        <AutonomousSourcingReviewEvidence
          card={cardView({ seniority: view({ fit: "unknown", level: null }) })}
        />,
      );

      expect(
        within(section()).getByText(seniority.fit.unknown),
      ).toBeInTheDocument();
      expect(
        within(section()).getByText(seniority.noLevel),
      ).toBeInTheDocument();
    });

    it("names one level when the band is one", () => {
      renderWithIntl(
        <AutonomousSourcingReviewEvidence
          card={cardView({
            seniority: view({ bandLevelMax: "lead", bandLevelMin: "lead" }),
          })}
        />,
      );

      expect(
        within(section()).getByText("The Role aims at Lead or staff."),
      ).toBeInTheDocument();
    });

    it("never shows a number of years or an age", () => {
      renderWithIntl(
        <AutonomousSourcingReviewEvidence
          card={cardView({ seniority: view({ fit: "below", level: null }) })}
        />,
      );

      expect(section().textContent).not.toMatch(/\d|years?|age/iu);
    });

    it("gives the fit an icon the screen reader skips, so the word carries the meaning", () => {
      renderWithIntl(
        <AutonomousSourcingReviewEvidence
          card={cardView({ seniority: view({ fit: "above", level: "lead" }) })}
        />,
      );

      const badge = within(section()).getByText(seniority.fit.above);
      expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    });
  });
});
