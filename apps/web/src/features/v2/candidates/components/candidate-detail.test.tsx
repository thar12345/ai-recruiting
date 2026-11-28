import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  sampleCandidates,
  type SampleCandidate,
} from "../../sample-data/candidates";
import { withCompany, type EnrichState } from "../lib/candidates-view";
import { CandidateDetail } from "./candidate-detail";

const copy = englishMessages.V2.Candidates.detail;

function find(id: string): SampleCandidate {
  const found = sampleCandidates.find((c) => c.id === id);
  if (found === undefined) throw new Error(`No sample candidate ${id}`);
  return found;
}

function renderDetail(
  candidate: SampleCandidate,
  enrichState?: EnrichState,
  handlers: { onClose?: () => void; onEnrich?: () => void } = {},
) {
  return renderWithIntl(
    <CandidateDetail
      candidate={withCompany(candidate)}
      enrichState={enrichState}
      onClose={handlers.onClose ?? vi.fn()}
      onEnrich={handlers.onEnrich ?? vi.fn()}
    />,
  );
}

describe("CandidateDetail", () => {
  it("moves focus to the heading when it opens", () => {
    renderDetail(find("c1"));

    expect(screen.getByRole("heading", { level: 2 })).toHaveFocus();
  });

  it("opens LinkedIn and X links in a new tab without the opener", () => {
    renderDetail(find("c1"));
    const links = screen.getAllByRole("link");

    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link.getAttribute("href")).toMatch(/^https:\/\//u);
      expect(link.getAttribute("aria-label")).toMatch(
        /\(opens in a new tab\)$/u,
      );
    }
  });

  it("never links an email or a phone number to a mail or call app", () => {
    const { container } = renderDetail(find("c1"));
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) =>
      a.getAttribute("href"),
    );

    expect(hrefs.some((href) => /^(?:mailto|tel):/iu.test(href ?? ""))).toBe(
      false,
    );
    expect(screen.getByText("priya.raman@example.com")).toBeVisible();
    expect(screen.getByText("+44 7700 900123")).toBeVisible();
  });

  it("offers no enrichment to an opted-out candidate", () => {
    renderDetail(find("c8"));

    expect(screen.queryByRole("button", { name: copy.enrichNow })).toBeNull();
    expect(screen.queryByRole("button", { name: copy.rerun })).toBeNull();
    expect(
      screen.getByText("On the do-not-contact list since Nov 24"),
    ).toBeVisible();
    expect(screen.getByText(copy.blocked)).toBeVisible();
  });

  it("offers no enrichment to a suppressed candidate", () => {
    renderDetail({ ...find("c1"), suppressedOn: "2026-11-01" });

    expect(screen.queryByRole("button", { name: copy.rerun })).toBeNull();
    expect(screen.getByText(copy.blocked)).toBeVisible();
  });

  it("reads Clear for a candidate who has not opted out", () => {
    renderDetail(find("c1"));

    expect(screen.getByText(copy.dncClear)).toBeVisible();
    expect(screen.queryByText(copy.blocked)).toBeNull();
  });

  it("explains a detail that has not been looked up", () => {
    renderDetail(find("c4"));

    expect(screen.getAllByText(copy.notLookedUp)).toHaveLength(3);
    expect(screen.getAllByText(copy.noSource)).toHaveLength(3);
    expect(
      screen.getAllByText(englishMessages.V2.Candidates.checked.notYet),
    ).toHaveLength(3);
    expect(
      screen.getByText("Approved by Your Name today", { exact: false }),
    ).toBeVisible();
  });

  it("calls onEnrich and onClose", () => {
    const onEnrich = vi.fn();
    const onClose = vi.fn();
    renderDetail(find("c4"), undefined, { onEnrich, onClose });

    fireEvent.click(screen.getByRole("button", { name: copy.enrichNow }));
    fireEvent.click(screen.getByRole("button", { name: copy.close }));

    expect(onEnrich).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
