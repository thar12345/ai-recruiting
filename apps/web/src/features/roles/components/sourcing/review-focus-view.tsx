"use client";

import { useEffect, useRef, useState } from "react";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  focusSelection,
  nextUndecidedResultId,
  sourcingCandidateHref,
  toSourcingResultsDecisionPresentation,
  type SourcingResultsDecisionView,
  type SourcingResultsPageQuery,
  type SourcingResultsReviewRunView,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import { ReviewCandidateDetail } from "./review-candidate-detail";
import { ReviewCandidateList } from "./review-candidate-list";
import { useCriterionCorrections } from "./use-criterion-corrections";

/** Tailwind's `lg`: where the list and the detail pane sit side by side. */
const sideBySideQuery = "(min-width: 64rem)";

type PendingFocus = "detail" | "panel" | "item";

/**
 * PRO-370. The Review step's Focus view: the page's candidates as a list and
 * the selected one beside it.
 *
 * The selection is `?candidate=`, read by the server for the first paint and
 * written with `history.replaceState`, which Next syncs into
 * `useSearchParams` without a request, so choosing a candidate never reads
 * the page again. Only a candidate the Member chose or a decision moved to
 * goes into the address; the default selection (the first undecided
 * candidate) is not written down.
 *
 * Where the list and the pane stack, on a phone, the list is the whole view
 * until a candidate is chosen, and Back returns to it. That is CSS on
 * `data-explicit`, so the server's markup is the phone's too.
 *
 * Approving or rejecting records the decision here and moves to the next
 * undecided candidate on the page. The refreshed page may not carry the
 * decision yet, so `decisions` holds the receipts. When nothing is left, the
 * pane says so and offers the next page and Outreach.
 *
 * A decision's action revalidates the Role's layout, and Next then fetches the
 * page for the address as it stands. Rewriting the address while that fetch is
 * in flight either drops its result, which leaves the run's counts stale until
 * a reload, or turns it into a full page load. So the advance after a decision
 * is shown at once but written to the address only when the refreshed page has
 * arrived, and a choice or Back made before then writes at once and asks for a
 * refresh of its own.
 *
 * The verdicts the Member disagrees with are held here, once for the page, so
 * a disagreement survives choosing another candidate and goes with the
 * decision when this one is approved or rejected.
 */
export function ReviewFocusView({
  asOfUtc,
  candidateId,
  currentSearch,
  nextPageHref,
  outreachReadyCount,
  query,
  requirementLabels,
  review,
  roleId,
  threadId,
  view,
}: Readonly<{
  asOfUtc: string;
  candidateId: string | null;
  currentSearch: string;
  /** The next page of the same results, null on the last one. */
  nextPageHref: string | null;
  /** Candidates ready for Outreach, null when none or not known. */
  outreachReadyCount: number | null;
  /** The effective query of the page on screen, `page` included. */
  query: SourcingResultsPageQuery;
  requirementLabels: Readonly<Record<string, string>>;
  review: SourcingResultsReviewRunView | null;
  roleId: string;
  threadId: string | null;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const router = useRouter();
  const { pagination, rows, run } = view;
  const { draftsOf, forRow, markDecided } = useCriterionCorrections();
  const initial = focusSelection(rows, candidateId);
  const [selectedId, setSelectedId] = useState(initial.selectedId);
  const [explicit, setExplicit] = useState(initial.explicit);
  const [notOnPage, setNotOnPage] = useState(initial.notOnPage);
  const [decisions, setDecisions] = useState<
    ReadonlyMap<string, SourcingResultsDecisionView>
  >(() => new Map());
  const [allDecided, setAllDecided] = useState(false);
  const refreshOwed = useRef(false);
  const deferredAdvance = useRef<string | null>(null);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const adoptedFallbackFor = useRef<string | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const listRegion = useRef<HTMLDivElement>(null);

  // A selection that left the page (a Decision filter dropped the row just
  // decided) falls back to the page's default, the first undecided candidate.
  const vanished =
    selectedId !== null && !rows.some((row) => row.resultId === selectedId);
  const effectiveId = vanished
    ? focusSelection(rows, null).selectedId
    : selectedId;
  const selected = rows.find((row) => row.resultId === effectiveId) ?? null;

  const writeCandidate = (resultId: string | null) => {
    history.replaceState(
      null,
      "",
      sourcingCandidateHref(roleId, currentSearch, query, resultId),
    );
  };

  const writeChosenCandidate = (resultId: string | null) => {
    deferredAdvance.current = null;
    writeCandidate(resultId);
    if (refreshOwed.current) router.refresh();
  };

  const choose = (resultId: string) => {
    // Only a phone hides the list when a candidate is chosen, so only there
    // does focus have to move; on a desktop it stays on the row.
    if (
      typeof matchMedia === "function" &&
      !matchMedia(sideBySideQuery).matches
    ) {
      pendingFocus.current = "detail";
    }
    setSelectedId(resultId);
    setExplicit(true);
    setNotOnPage(false);
    setAllDecided(false);
    writeChosenCandidate(resultId);
  };

  const back = () => {
    pendingFocus.current = "item";
    setExplicit(false);
    setNotOnPage(false);
    setAllDecided(false);
    writeChosenCandidate(null);
  };

  const decided = (resultId: string, decision: SourcingResultsDecisionView) => {
    markDecided(resultId);
    refreshOwed.current = true;
    const receipts = new Map(decisions).set(resultId, decision);
    setDecisions(receipts);
    const next = nextUndecidedResultId(
      rows,
      resultId,
      new Set(receipts.keys()),
    );
    if (next === null) {
      pendingFocus.current = "panel";
      setAllDecided(true);
      return;
    }
    pendingFocus.current = "detail";
    setSelectedId(next);
    setExplicit(true);
    setNotOnPage(false);
    deferredAdvance.current = next;
  };

  // The page the decision asked for has arrived.
  useEffect(() => {
    refreshOwed.current = false;
    const advance = deferredAdvance.current;
    deferredAdvance.current = null;
    if (advance !== null) writeCandidate(advance);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- writeCandidate only reads the address inputs, and the write belongs to the arrival of the page, not to a change of those.
  }, [review, view]);

  useEffect(() => {
    if (vanished && adoptedFallbackFor.current !== selectedId) {
      adoptedFallbackFor.current = selectedId;
      if (explicit && effectiveId !== null) writeCandidate(effectiveId);
      detailHeading.current?.focus();
    }
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    if (target === "item") {
      listRegion.current
        ?.querySelector<HTMLElement>('[aria-current="true"]')
        ?.focus();
      return;
    }
    const heading = target === "panel" ? panelHeading : detailHeading;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "start" });
    listRegion.current
      ?.querySelector<HTMLElement>('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  });

  const backButton = (
    <Button
      className="self-start lg:hidden"
      onClick={back}
      size="sm"
      type="button"
      variant="ghost"
    >
      <ArrowLeftIcon aria-hidden="true" data-icon="inline-start" />
      {t("review.back")}
    </Button>
  );

  return (
    <div
      className="group/focus grid gap-4 lg:grid-cols-[minmax(16rem,2fr)_minmax(0,3fr)]"
      data-explicit={explicit}
    >
      <div
        className="min-w-0 group-data-[explicit=true]/focus:max-lg:hidden lg:max-h-[70vh] lg:overflow-y-auto"
        ref={listRegion}
      >
        <p className="mb-2 type-caption text-muted-foreground lg:hidden">
          {t("review.selectPrompt")}
        </p>
        <ReviewCandidateList
          decisions={decisions}
          onSelect={choose}
          roleId={roleId}
          rows={rows}
          run={run}
          selectedId={effectiveId}
          threadId={threadId}
        />
      </div>
      <div className="min-w-0 group-data-[explicit=false]/focus:max-lg:hidden">
        {allDecided ? (
          <section
            aria-label={t("review.detailLabel")}
            className="flex min-w-0 flex-col gap-4"
          >
            {backButton}
            <div className="space-y-3" role="status">
              <h3
                className="type-card-title outline-none"
                ref={panelHeading}
                tabIndex={-1}
              >
                {t("review.allDecided")}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {nextPageHref === null ? null : (
                  <Link
                    className={buttonVariants({ size: "sm" })}
                    href={nextPageHref as Route}
                    prefetch={false}
                    scroll={false}
                  >
                    {t("review.nextPage")}
                  </Link>
                )}
                {outreachReadyCount === null ? null : (
                  <Link
                    className={buttonVariants({
                      size: "sm",
                      variant: "outline",
                    })}
                    href={`/roles/${roleId}/outreach` as Route}
                  >
                    {t("reviewRuns.sendToOutreach", {
                      count: outreachReadyCount,
                    })}
                  </Link>
                )}
              </div>
            </div>
          </section>
        ) : selected === null ? null : (
          <ReviewCandidateDetail
            asOfUtc={asOfUtc}
            correctionDrafts={draftsOf(selected)}
            corrections={forRow(selected)}
            decision={decisions.get(selected.resultId) ?? null}
            headingRef={detailHeading}
            notOnPage={notOnPage}
            onBack={back}
            onDecided={(decision) => decided(selected.resultId, decision)}
            presentation={toSourcingResultsDecisionPresentation(
              { ...query, view: "focus" },
              pagination,
              rows.indexOf(selected) + 1,
            )}
            requirementLabels={requirementLabels}
            review={review}
            roleId={roleId}
            row={selected}
            run={run}
            threadId={threadId}
          />
        )}
      </div>
    </div>
  );
}
