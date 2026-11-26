"use client";

import {
  parseCampaignPublicationRequest,
  type CampaignPublicationRequest,
} from "@provena/domain";
import { useFormatter, useTranslations } from "next-intl";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";

import { CandidacyOriginBadge } from "@/components/product/candidacy-origin-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { MembersGate } from "../members-view-model";
import {
  parsePublishConfirmation,
  parsePublishReadyPool,
  publishSelectionLimit,
  type PublishCandidate,
  type PublishConfirmationResult,
  type PublishedSelection,
  type PublishReadyPool,
} from "../publish-selection-state";

export type PublishDialogProps = Readonly<{
  roleId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gate: MembersGate;
  archived: boolean;
  preLaunch: boolean;
  returnFocus: RefObject<HTMLElement | null>;
  loadPool: (input: Readonly<{ roleId: string }>) => Promise<unknown>;
  confirmSelection: (request: CampaignPublicationRequest) => Promise<unknown>;
  onPublished: (result: PublishedSelection) => void;
}>;

type State = Readonly<{
  wasOpen: boolean;
  pool: PublishReadyPool | null;
  selected: ReadonlySet<string>;
  request: CampaignPublicationRequest | null;
  result: PublishConfirmationResult | null;
  pending: boolean;
}>;
function initialState(open: boolean): State {
  return {
    wasOpen: open,
    pool: null,
    selected: new Set(),
    request: null,
    result: null,
    pending: false,
  };
}

/** Unmounted preparation seam. The future caller must keep this mounted while closed so unknown outcomes retain their exact replay request. */
export function PublishDialog(props: PublishDialogProps) {
  return <PublishDialogSession key={props.roleId} {...props} />;
}

function PublishDialogSession({
  roleId,
  open: requestedOpen,
  onOpenChange,
  gate,
  archived,
  preLaunch,
  returnFocus,
  loadPool,
  confirmSelection,
  onPublished,
}: PublishDialogProps) {
  const t = useTranslations("Product.Outreach.members.publish");
  const members = useTranslations("Product.Outreach.members");
  const [state, setState] = useState<State>(() => initialState(false));
  const titleRef = useRef<HTMLHeadingElement>(null);
  const firstRef = useRef<HTMLElement>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const identity = useId();
  const limitId = `${identity}-limit`;
  const unknown = state.result?.outcome === "outcome_unknown";
  const open =
    requestedOpen &&
    (state.wasOpen ||
      state.pending ||
      unknown ||
      (!archived && gate === "open"));
  // A fresh opening re-reads the pool, except an unresolved command can only replay its pinned request.
  if (state.wasOpen !== open) {
    setState(
      state.pending || unknown
        ? { ...state, wasOpen: open }
        : initialState(open),
    );
  }
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!open || state.pool !== null || state.pending || unknown) return;
    let current = true;
    void Promise.resolve()
      .then(() => loadPool({ roleId }))
      .then(
        (input) => {
          if (current)
            setState((previous) => ({
              ...previous,
              pool: parsePublishReadyPool(input),
            }));
        },
        () => {
          if (current)
            setState((previous) => ({
              ...previous,
              pool: { outcome: "unavailable" },
            }));
        },
      );
    return () => {
      current = false;
    };
  }, [open, roleId, loadPool, state.pool, state.pending, unknown]);
  useEffect(() => {
    if (
      open &&
      state.pool?.outcome === "loaded" &&
      document.activeElement === titleRef.current
    )
      firstRef.current?.focus();
  }, [open, state.pool]);

  const rows = state.pool?.outcome === "loaded" ? state.pool.rows : [];
  const enabled = rows.filter(
    (row) => row.suppression === null && row.scoringComplete,
  );
  const selectedCount = state.selected.size;
  const atLimit = selectedCount >= publishSelectionLimit;
  const tooMany = enabled.length > publishSelectionLimit;
  const newIntentAllowed = !archived && gate === "open";
  const selectionLocked =
    state.pending ||
    unknown ||
    state.result?.outcome === "idempotency_conflict" ||
    !newIntentAllowed;
  const toggleCandidate = useCallback(
    (row: PublishCandidate, checked: boolean) => {
      if (
        selectionLocked ||
        busyRef.current ||
        row.suppression !== null ||
        !row.scoringComplete
      )
        return;
      setState((previous) => {
        const next = new Set(previous.selected);
        if (checked) next.add(row.candidacyId);
        else next.delete(row.candidacyId);
        return next.size > publishSelectionLimit
          ? previous
          : { ...previous, selected: next, request: null, result: null };
      });
    },
    [selectionLocked],
  );
  const canConfirm =
    !state.pending &&
    selectedCount > 0 &&
    state.pool?.outcome === "loaded" &&
    state.result?.outcome !== "idempotency_conflict" &&
    (unknown || newIntentAllowed);
  const firstEnabledId = enabled[0]?.candidacyId;
  const gateMessage = archived
    ? t("refusals.campaign_archived")
    : gate === "brain_locked"
      ? t("refusals.role_brain_not_approved")
      : gate === "no_sequence"
        ? t("refusals.campaign_not_found")
        : gate === "review_needed"
          ? t("refusals.client_review_required")
          : gate === "unavailable"
            ? t("gateUnavailable")
            : null;

  function select(next: ReadonlySet<string>) {
    if (selectionLocked || busyRef.current || next.size > publishSelectionLimit)
      return;
    setState((previous) => ({
      ...previous,
      selected: next,
      request: null,
      result: null,
    }));
  }
  async function confirm() {
    if (!canConfirm || busyRef.current) return;
    const request =
      state.request ??
      parseCampaignPublicationRequest({
        roleId,
        candidacyIds: [...state.selected],
        idempotencyKey: crypto.randomUUID(),
      });
    if (request === null) {
      setState((previous) => ({
        ...previous,
        result: { outcome: "invalid_request" },
      }));
      return;
    }
    busyRef.current = true;
    setState((previous) => ({ ...previous, pending: true, request }));
    let result: PublishConfirmationResult;
    try {
      result = parsePublishConfirmation(
        await confirmSelection(request),
        request,
      );
    } catch {
      result = { outcome: "outcome_unknown" };
    }
    // These checks can fail before M2 reads the original replay record. A failed
    // check attempt cannot establish that an earlier, unanswered call did not commit.
    if (
      unknown &&
      (result.outcome === "precommit_unavailable" ||
        result.outcome === "actor_forbidden" ||
        result.outcome === "invalid_request")
    )
      result = { outcome: "outcome_unknown" };
    busyRef.current = false;
    if (!mountedRef.current) return;
    setState((previous) => ({ ...previous, pending: false, result }));
    if (result.outcome === "published" || result.outcome === "replayed") {
      onPublished(result);
      onOpenChange(false);
    }
  }
  const exclusions =
    state.result?.outcome === "nothing_published"
      ? state.result.exclusions.excluded
      : [];
  const resultMessage =
    state.result === null ||
    state.result.outcome === "published" ||
    state.result.outcome === "replayed"
      ? null
      : t(`refusals.${state.result.outcome}`);

  return (
    <Dialog
      open={open}
      onOpenChange={(next, event) => {
        if (busyRef.current) event.cancel();
        else onOpenChange(next);
      }}
      disablePointerDismissal={state.pending}
    >
      <DialogContent
        className="min-h-0 min-w-0 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] overflow-hidden pt-10 sm:max-w-2xl"
        closeLabel={t("close")}
        closeDisabled={state.pending}
        initialFocus={() => firstRef.current ?? titleRef.current ?? false}
        finalFocus={returnFocus}
        aria-busy={state.pending}
      >
        <div className="grid min-h-0 min-w-0 auto-rows-max grid-cols-1 gap-4 overflow-y-auto overscroll-contain">
          <DialogHeader className="min-w-0 pr-8">
            <DialogTitle ref={titleRef} tabIndex={-1}>
              {t("title")}
            </DialogTitle>
            <DialogDescription className="break-words">
              {t("description")}
            </DialogDescription>
          </DialogHeader>
          {state.pool === null ? (
            <>
              <label className="flex items-center gap-2">
                <Checkbox disabled checked={false} />
                <span>{t("selectAll")}</span>
              </label>
              <div
                aria-label={t("loading")}
                role="status"
                className="grid min-w-0 gap-3"
              >
                {[0, 1, 2, 3, 4].map((row) => (
                  <Skeleton
                    key={row}
                    className="h-12 w-full motion-reduce:animate-none"
                  />
                ))}
              </div>
            </>
          ) : state.pool.outcome === "unavailable" ? (
            <Alert>
              <AlertDescription>{t("poolUnavailable")}</AlertDescription>
            </Alert>
          ) : (
            <>
              {!newIntentAllowed && !unknown && gateMessage !== null ? (
                <Alert>
                  <AlertDescription>{gateMessage}</AlertDescription>
                </Alert>
              ) : null}
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                <label
                  className="flex min-w-0 items-center gap-2"
                  htmlFor={`${identity}-all`}
                >
                  <Checkbox
                    id={`${identity}-all`}
                    checked={
                      enabled.length > 0 && selectedCount === enabled.length
                    }
                    indeterminate={
                      selectedCount > 0 && selectedCount < enabled.length
                    }
                    disabled={
                      selectionLocked || tooMany || enabled.length === 0
                    }
                    aria-describedby={tooMany ? limitId : undefined}
                    onCheckedChange={(checked) =>
                      select(
                        new Set(
                          checked ? enabled.map((row) => row.candidacyId) : [],
                        ),
                      )
                    }
                  />
                  <span>{t("selectAll")}</span>
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={selectionLocked || selectedCount === 0}
                  onClick={() => select(new Set())}
                >
                  {t("clear")}
                </Button>
                <span
                  className="type-caption text-muted-foreground"
                  role="status"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  {t("selected", { count: selectedCount })}
                </span>
              </div>
              {tooMany || atLimit ? (
                <p
                  id={`${identity}-limit`}
                  className="type-caption text-muted-foreground"
                >
                  {t("limit")}
                </p>
              ) : null}
              <ul
                aria-label={t("candidates")}
                className="grid max-h-96 min-h-0 min-w-0 grid-cols-1 gap-3 overflow-y-auto overscroll-contain pr-2"
              >
                {rows.map((row) => (
                  <CandidateRow
                    key={row.candidacyId}
                    row={row}
                    id={`${identity}-${row.candidacyId}`}
                    checkboxRef={
                      row.candidacyId === firstEnabledId ? firstRef : undefined
                    }
                    checked={state.selected.has(row.candidacyId)}
                    locked={selectionLocked}
                    atLimit={atLimit}
                    onChange={toggleCandidate}
                  />
                ))}
              </ul>
              {rows.length === 0 ? (
                <p className="text-muted-foreground">{t("empty")}</p>
              ) : null}
              <p className="type-caption text-muted-foreground">
                {preLaunch
                  ? t("beforeLaunch", { count: selectedCount })
                  : t("afterLaunch", { count: selectedCount })}
              </p>
              {resultMessage !== null ? (
                <Alert>
                  <AlertDescription>
                    <p>{resultMessage}</p>
                    {exclusions.length > 0 ? (
                      <ul className="mt-2 grid gap-1">
                        {exclusions.map((exclusion) => (
                          <li
                            key={exclusion.candidacyId}
                            className="break-words"
                          >
                            {t("exclusion", {
                              name:
                                rows.find(
                                  (row) =>
                                    row.candidacyId === exclusion.candidacyId,
                                )?.fullName ?? members("candidateUnavailable"),
                              reason:
                                exclusion.reason === "suppressed"
                                  ? members("exclusions.suppressed")
                                  : exclusion.reason === "already_published"
                                    ? members("exclusions.alreadyPublished")
                                    : exclusion.reason === "scoring_incomplete"
                                      ? members("exclusions.scoringIncomplete")
                                      : members("exclusions.notReady"),
                            })}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ) : null}
            </>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            className="h-auto min-h-8 max-w-full min-w-0 py-2 whitespace-normal"
            disabled={state.pending}
            onClick={() => onOpenChange(false)}
          >
            {t("close")}
          </Button>
          {state.pool?.outcome !== "unavailable" ? (
            <Button
              className="h-auto min-h-8 max-w-full min-w-0 py-2 whitespace-normal"
              disabled={!canConfirm}
              onClick={() => {
                void confirm();
              }}
            >
              <span className="min-w-0 break-words">
                {state.pending
                  ? t("publishing")
                  : unknown
                    ? t("retryCheck")
                    : t("confirm", { count: selectedCount })}
              </span>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const CandidateRow = memo(function CandidateRow({
  row,
  id,
  checkboxRef,
  checked,
  locked,
  atLimit,
  onChange,
}: Readonly<{
  row: PublishCandidate;
  id: string;
  checkboxRef: RefObject<HTMLElement | null> | undefined;
  checked: boolean;
  locked: boolean;
  atLimit: boolean;
  onChange: (row: PublishCandidate, checked: boolean) => void;
}>) {
  const t = useTranslations("Product.Outreach.members.publish");
  const suppression = useTranslations("Product.Company.suppression");
  const format = useFormatter();
  const limited =
    atLimit && !checked && row.suppression === null && row.scoringComplete;
  return (
    <li className="flex min-w-0 items-start gap-3 rounded-lg border p-3">
      <Checkbox
        id={id}
        ref={checkboxRef}
        checked={checked}
        disabled={
          locked || row.suppression !== null || !row.scoringComplete || limited
        }
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-details`}
        onCheckedChange={(checked) => onChange(row, checked)}
        className="mt-1 motion-reduce:transition-none"
      />
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-1">
        <label
          id={`${id}-name`}
          htmlFor={id}
          className="font-medium break-words"
        >
          {row.fullName}
        </label>
        <div id={`${id}-details`} className="grid min-w-0 grid-cols-1 gap-1">
          {row.title !== null || row.company !== null ? (
            <p className="break-words text-muted-foreground">
              {row.title !== null && row.company !== null
                ? t("candidateMeta", { title: row.title, company: row.company })
                : (row.title ?? row.company)}
            </p>
          ) : null}
          <CandidacyOriginBadge origin={row.origin} />
          {row.tier !== null ? (
            <Badge
              variant="secondary"
              className="h-auto max-w-full break-words whitespace-normal"
            >
              <span className="min-w-0 break-words">
                {t("tier", { tier: row.tier })}
              </span>
            </Badge>
          ) : null}
          {row.tier === null && row.scoringComplete ? (
            <p className="type-caption text-muted-foreground">
              {t("notRanked")}
            </p>
          ) : null}
          {row.rankingReason !== null ? (
            <p
              className="truncate text-muted-foreground"
              title={row.rankingReason}
            >
              {row.rankingReason}
            </p>
          ) : null}
          {row.otherRoleTitle !== null ? (
            <p className="break-words text-muted-foreground">
              {t("otherRole", { role: row.otherRoleTitle })}
            </p>
          ) : null}
          {row.suppression !== null ? (
            <div className="grid min-w-0 grid-cols-1 gap-1 type-caption text-muted-foreground">
              <p className="break-words">{t("suppressed")}</p>
              <p className="break-words">
                {t("suppressedBy", {
                  name: row.suppression.addedByName ?? t("memberUnavailable"),
                  date: format.dateTime(
                    new Date(row.suppression.addedAt),
                    "shortDate",
                  ),
                  reason:
                    row.suppression.reason === "unavailable"
                      ? t("reasonUnavailable")
                      : suppression(`reasons.${row.suppression.reason}`),
                })}
              </p>
            </div>
          ) : null}
          {!row.scoringComplete ? (
            <p className="type-caption text-muted-foreground">
              {t("scoringIncomplete")}
            </p>
          ) : null}
          {limited ? (
            <p className="type-caption text-muted-foreground">{t("limit")}</p>
          ) : null}
        </div>
      </div>
    </li>
  );
});
