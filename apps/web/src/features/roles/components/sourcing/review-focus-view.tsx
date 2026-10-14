"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import Link from "next/link";
import type { Route } from "next";
import { ArrowLeftIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button, buttonVariants } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  adjacentResultId,
  focusSelection,
  nextUndecidedResultId,
  sourcingCandidateHref,
  toSourcingResultsDecisionPresentation,
  type SourcingResultsDecisionView,
  type SourcingResultsPageQuery,
  type SourcingResultsReviewRunView,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import {
  ReviewCandidateDetail,
  type ReviewDetailStepper,
} from "./review-candidate-detail";
import { ReviewCandidateList } from "./review-candidate-list";
import { reviewShortcut } from "./review-shortcuts";
import { useCriterionCorrections } from "./use-criterion-corrections";
import {
  useSourcingAddressWriter,
  useSourcingPollHold,
} from "./sourcing-status-poller";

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
 * a reload, or turns it into a full page load. So until the page carries every
 * decision made here, the advance, a choice and Back are shown at once and the
 * address is written once, with the latest of them, when that page arrives.
 *
 * The verdicts the Member disagrees with are held here, once for the page, so
 * a disagreement survives choosing another candidate and goes with the
 * decision when this one is approved or rejected.
 *
 * PRO-371. One key handler on this section carries the keyboard shortcuts, so
 * they work only while focus is inside the view and nothing listens on the
 * page. J and K move the selection; A and R press the Approve and Reject
 * buttons through refs into the decision controls, which open their reason
 * dialogs. The Cards view mounts none of this. `reviewShortcut` decides which
 * keys count, and no key counts while a decision is being saved.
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
  // The address to write once the page carries the decisions made here: a
  // candidate, null for none, undefined when nothing waits.
  const waitingAddress = useRef<string | null | undefined>(undefined);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const adoptedFallbackFor = useRef<string | null>(null);
  const [decisionPending, setDecisionPending] = useState(false);
  useSourcingPollHold(decisionPending);
  const writeAddressWhenIdle = useSourcingAddressWriter();
  const approveTriggerRef = useRef<HTMLButtonElement>(null);
  const rejectTriggerRef = useRef<HTMLButtonElement>(null);
  const descriptionId = useId();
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
    writeAddressWhenIdle(
      sourcingCandidateHref(roleId, currentSearch, query, resultId),
    );
  };

  // A decision is on the page once its row carries it, or the row left the
  // page because of a Decision filter.
  const pageCarriesDecisions = [...decisions.keys()].every((resultId) => {
    const decidedRow = rows.find((row) => row.resultId === resultId);
    return decidedRow === undefined || decidedRow.review?.decision != null;
  });

  const writeAddress = (resultId: string | null) => {
    if (pageCarriesDecisions) writeCandidate(resultId);
    else waitingAddress.current = resultId;
  };

  const stacked = () =>
    typeof matchMedia === "function" && !matchMedia(sideBySideQuery).matches;

  const select = (resultId: string, focus: PendingFocus | null) => {
    pendingFocus.current = focus;
    setSelectedId(resultId);
    setExplicit(true);
    setNotOnPage(false);
    setAllDecided(false);
    writeAddress(resultId);
  };

  // Only a phone hides the list when a candidate is chosen, so only there
  // does focus have to move; on a desktop it stays on the row.
  const choose = (resultId: string) =>
    select(resultId, stacked() ? "detail" : null);

  // Stepping unmounts the previous candidate's controls, so focus must move
  // or it would fall to the page. It follows the Member's place: the new row
  // when they were in the list, the heading of the pane otherwise.
  const step = (delta: 1 | -1, fromList: boolean) => {
    const next = adjacentResultId(rows, effectiveId, delta);
    if (next === null) return;
    select(next, fromList && !stacked() ? "item" : "detail");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const shortcut = reviewShortcut(event.nativeEvent, event.currentTarget);
    if (shortcut === null) return;
    event.preventDefault();
    if (decisionPending) return;
    switch (shortcut) {
      case "approve":
        approveTriggerRef.current?.click();
        return;
      case "reject":
        rejectTriggerRef.current?.click();
        return;
      case "next":
      case "previous":
        step(
          shortcut === "next" ? 1 : -1,
          event.target instanceof Node &&
            listRegion.current?.contains(event.target) === true,
        );
        return;
    }
  };

  const back = () => {
    pendingFocus.current = "item";
    setExplicit(false);
    setNotOnPage(false);
    setAllDecided(false);
    writeAddress(null);
  };

  const decided = (resultId: string, decision: SourcingResultsDecisionView) => {
    markDecided(resultId);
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
    waitingAddress.current = next;
  };

  useEffect(() => {
    if (!pageCarriesDecisions || waitingAddress.current === undefined) return;
    const address = waitingAddress.current;
    waitingAddress.current = undefined;
    writeCandidate(address);
  });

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

  const hint = (letter: string) => (
    <Kbd aria-hidden="true" className="max-lg:hidden">
      {letter}
    </Kbd>
  );
  const stepper: ReviewDetailStepper = {
    disabled: decisionPending,
    hasNext: adjacentResultId(rows, effectiveId, 1) !== null,
    hasPrevious: adjacentResultId(rows, effectiveId, -1) !== null,
    nextHint: hint(t("review.shortcuts.next")),
    onStep: (delta) => step(delta, false),
    previousHint: hint(t("review.shortcuts.previous")),
  };

  return (
    <section className="flex flex-col gap-3" onKeyDown={onKeyDown}>
      <p
        className="type-caption text-muted-foreground max-lg:sr-only"
        id={descriptionId}
      >
        {t("review.shortcuts.description")}
      </p>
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
            describedBy={descriptionId}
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
              approveHint={hint(t("review.shortcuts.approve"))}
              approveTriggerRef={approveTriggerRef}
              asOfUtc={asOfUtc}
              correctionDrafts={draftsOf(selected)}
              corrections={forRow(selected)}
              decision={decisions.get(selected.resultId) ?? null}
              headingRef={detailHeading}
              notOnPage={notOnPage}
              onBack={back}
              onDecided={(decision) => decided(selected.resultId, decision)}
              onPendingChange={setDecisionPending}
              presentation={toSourcingResultsDecisionPresentation(
                { ...query, view: "focus" },
                pagination,
                rows.indexOf(selected) + 1,
              )}
              rejectHint={hint(t("review.shortcuts.reject"))}
              rejectTriggerRef={rejectTriggerRef}
              requirementLabels={requirementLabels}
              review={review}
              roleId={roleId}
              row={selected}
              run={run}
              stepper={stepper}
              threadId={threadId}
            />
          )}
        </div>
      </div>
    </section>
  );
}
