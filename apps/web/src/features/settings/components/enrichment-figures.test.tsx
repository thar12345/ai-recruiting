import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  parseEnrichmentConnectionSummary,
  type EnrichmentVendorFigureOperands,
} from "@provena/application";
import { renderWithIntl } from "@/test/render-with-intl";
import { EnrichmentFigures } from "./enrichment-figures";
import { SettingsScreen } from "./settings-screen";

vi.mock("@/features/settings/member-actions", () => ({
  addMemberAction: vi.fn(),
  revokeMemberAction: vi.fn(),
}));

function operands(qualifying: number): EnrichmentVendorFigureOperands {
  return {
    schemaVersion: 1,
    counts: {
      attemptCount: qualifying,
      qualifyingAttemptCount: qualifying,
      verifiedPersonalAttemptCount: Math.min(qualifying, 70),
      errorCount: 0,
      ambiguousCount: 0,
      uncertainCount: 0,
      inProgressCount: 0,
      reuseCount: 2,
      noCallFailureCount: 1,
    },
    first100: {
      verifiedCount: Math.min(qualifying, 60),
      lockedAt: qualifying < 100 ? null : "2026-09-07T12:00:00.000Z",
    },
    latest100: {
      verifiedCount: qualifying > 100 ? 59 : Math.min(qualifying, 60),
    },
    credits: {
      knownCredits: qualifying === 0 ? 0 : 140,
      missingCreditCount: 0,
    },
  };
}

function renderFigures(value: EnrichmentVendorFigureOperands) {
  return renderWithIntl(
    <EnrichmentFigures figures={{ outcome: "available", operands: value }} />,
  );
}
function rowFor(term: string) {
  const row = screen.getByText(term, { selector: "dt" }).parentElement;
  if (row === null) throw new Error("Missing definition row.");
  return within(row);
}

describe("enrichment figure display", () => {
  it("keeps zero attempts empty while retaining non-call work facts", () => {
    renderFigures(operands(0));
    expect(screen.getByText("No enrichment attempts yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Reused 2 · failed before lookup 1"),
    ).toBeInTheDocument();
    expect(screen.queryByText("First 100")).not.toBeInTheDocument();
    expect(screen.queryByText(/%/u)).not.toBeInTheDocument();
  });
  it("shows progress and no percentage before the hundredth qualifying attempt", () => {
    renderFigures(operands(99));
    expect(
      rowFor("First 100").getByText("Not yet · 99 of 100"),
    ).toBeInTheDocument();
    expect(
      rowFor("Last 100").getByText("Not yet · 99 of 100"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/%/u)).not.toBeInTheDocument();
    expect(
      rowFor("Credits per verified email").getByText(
        "140 credits over 70 verified",
      ),
    ).toBeInTheDocument();
  });
  it.each([100, 101])(
    "uses semantic term/description fractions and fixed first-cohort date at%s",
    (count) => {
      const { container } = renderFigures(operands(count));
      expect(container.querySelector("dl")).not.toBeNull();
      expect(
        rowFor("First 100").getByText(/60% · 60 of 100/u),
      ).toBeInTheDocument();
      expect(rowFor("First 100").getByText(/^Locked /u)).toBeInTheDocument();
      expect(
        rowFor("Last 100").getByText(
          count === 100 ? "60% · 60 of 100" : "59% · 59 of 100",
        ),
      ).toBeInTheDocument();
      expect(
        rowFor("Last 100").queryByText(/^Locked /u),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    },
  );
  it("labels incomplete cost as a known portion and keeps the immutable denominator after bounce", () => {
    const raw = operands(100);
    renderFigures({
      ...raw,
      first100: { verifiedCount: 20, lockedAt: raw.first100.lockedAt },
      latest100: { verifiedCount: 20 },
      credits: { knownCredits: 14, missingCreditCount: 7 },
    });
    expect(
      rowFor("First 100").getByText(/20% · 20 of 100/u),
    ).toBeInTheDocument();
    const cost = rowFor("Credits per verified email");
    expect(cost.getByText("Known portion 0.2")).toBeInTheDocument();
    expect(
      cost.getByText("14 known credits over 70 verified"),
    ).toBeInTheDocument();
    expect(
      cost.getByText("7 attempts with credits not reported"),
    ).toBeInTheDocument();
  });
  it("does not present all missing costs as a complete zero charge", () => {
    const raw = operands(100);
    renderFigures({
      ...raw,
      credits: { knownCredits: 0, missingCreditCount: 100 },
    });
    const cost = rowFor("Credits per verified email");
    expect(cost.getByText("Known portion 0")).toBeInTheDocument();
    expect(
      cost.getByText("100 attempts with credits not reported"),
    ).toBeInTheDocument();
    expect(
      cost.queryByText("0 credits over 70 verified"),
    ).not.toBeInTheDocument();
  });
  it("keeps the zero-verified cost ratio unavailable while showing recorded spend", () => {
    const raw = operands(100);
    renderFigures({
      ...raw,
      counts: { ...raw.counts, verifiedPersonalAttemptCount: 0 },
      first100: { verifiedCount: 0, lockedAt: raw.first100.lockedAt },
      latest100: { verifiedCount: 0 },
    });
    expect(
      rowFor("Credits per verified email").getByText("Not yet"),
    ).toBeInTheDocument();
    expect(
      rowFor("Credits per verified email").getByText(
        "140 credits over 0 verified",
      ),
    ).toBeInTheDocument();
  });
  it("keeps stored figures visible when health cannot be read", () => {
    const enrichment = parseEnrichmentConnectionSummary({
      health: null,
      credits: { outcome: "available", remaining: 0.25 },
      figures: { outcome: "available", operands: operands(100) },
    });
    renderWithIntl(
      <SettingsScreen
        connection={null}
        enrichment={enrichment}
        currentMemberId="00000000-0000-4000-8000-000000000001"
        members={[]}
      />,
    );
    const card = screen
      .getByText("Crust Data")
      .closest<HTMLElement>("[data-slot='card']");
    if (card === null) throw new Error("Missing Crust card.");
    expect(within(card).getByRole("alert")).toBeInTheDocument();
    expect(
      within(card).getByText("First 100", { selector: "dt" }),
    ).toBeInTheDocument();
    expect(
      within(card).getByText("0.25 credits remaining."),
    ).toBeInTheDocument();
    expect(card.querySelector('[aria-live="polite"]')).not.toBeNull();
  });
});
