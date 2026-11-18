"use client";

import {
  createContext,
  useContext,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import { unstable_rethrow } from "next/navigation";
import { useTranslations } from "next-intl";

import {
  idleCandidateDecisionActionState,
  type CandidateDecisionActionErrorCode,
  type CandidateDecisionActionState,
} from "@/features/roles/candidate-decision-action-state";
import {
  isUndecidedReviewable,
  type SourcingResultsDecisionView,
  type SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";

export type CandidateDecisionVariant = "approve" | "reject";

type CandidateDecisionAction = (
  state: CandidateDecisionActionState,
  formData: FormData,
) => Promise<CandidateDecisionActionState>;

/** The two Server Actions a surface decides through. The chat's pack panel
 * passes its own, which post a version 5 context and refresh no page. A
 * surface that can change a decision (PRO-527) adds the two switch actions;
 * without them it offers no switch. */
export type CandidateDecisionActions = Readonly<{
  approve: CandidateDecisionAction;
  reject: CandidateDecisionAction;
  switchToApproved?: CandidateDecisionAction;
  switchToRejected?: CandidateDecisionAction;
}>;

/** The signed-in Member, who an optimistic decision is shown as made by. */
export type CandidateDecisionActor = Readonly<{
  displayName: string | null;
  memberId: string;
}>;

type SaveRow = Pick<SourcingResultsRowView, "fullName" | "resultId" | "review">;

/** What a save does: record a first decision, or (PRO-527) change a stored one
 * to the other. For a switch, `variant` is the decision it changes to. */
export type CandidateDecisionSaveKind = "decide" | "switch";

/** A save the Member confirmed. `request` is exactly what the action receives,
 * idempotency key included, so a retry of an uncertain save repeats it. */
export type CandidateDecisionSave = Readonly<{
  kind: CandidateDecisionSaveKind;
  optimistic: SourcingResultsDecisionView;
  request: FormData;
  resultId: string;
  variant: CandidateDecisionVariant;
}>;

/** Why the server did not record a confirmed decision. */
export type CandidateDecisionRefusal = Readonly<{
  code: CandidateDecisionActionErrorCode;
  existingDecision?:
    | Readonly<{ action: "approve" | "reject"; reason: string | null }>
    | undefined;
  kind: CandidateDecisionSaveKind;
  /** The request that was refused, so a dialog can offer its words again. */
  request: FormData;
  variant: CandidateDecisionVariant;
}>;

type SaveEntry = Readonly<
  CandidateDecisionSave & { name: string } & (
      | { status: "queued" | "saving" }
      | { status: "saved"; decision: SourcingResultsDecisionView }
      | ({ status: "refused" } & Omit<CandidateDecisionRefusal, "variant">)
    )
>;

type Announcement = Readonly<{
  kind: "saving" | "saved" | "failed" | "unconfirmed";
  name: string;
  saveKind: CandidateDecisionSaveKind;
  variant: CandidateDecisionVariant;
}>;

export type CandidateDecisionSaves = Readonly<{
  actor: CandidateDecisionActor;
  /** Whether any confirmed decision has not been answered yet. */
  anyPending: boolean;
  /** How many rows the page still stores as undecided that the Member has
   * decided and shows as decided. */
  decidedDelta: number;
  /** The candidates the Member has decided here and not been refused. */
  decidedIds: ReadonlySet<string>;
  /** What to show as the candidate's decision: the stored one, the one just
   * confirmed or the one just saved. A refused decision is never shown. */
  decisionFor: (resultId: string) => SourcingResultsDecisionView | null;
  refusalFor: (resultId: string) => CandidateDecisionRefusal | null;
  /** PRO-527. Whether the page's stored decision for the candidate cannot be
   * switched yet: a save for it is still running, or it has answered and the
   * page has not reloaded the decision it made, so the fence it would send is
   * the superseded one. */
  switchBlocked: (resultId: string) => boolean;
  /** Repeats a save whose outcome is unknown, under the same key. */
  retry: (resultId: string) => void;
  submit: (save: CandidateDecisionSave) => void;
}>;

const CandidateDecisionSavesContext =
  createContext<CandidateDecisionSaves | null>(null);

/** A switch the surface gave no action for answers as an uncertain save would
 * not: nothing was stored, and retrying cannot help. The controls never offer
 * one without its action, so this is a guard, not a path. */
const unavailableAction: CandidateDecisionAction = async () => ({
  status: "error",
  code: "refused",
});

async function safelyDecide(
  decide: CandidateDecisionAction,
  state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  try {
    return await decide(state, formData);
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", code: "unavailable" };
  }
}

function applyOptimistic(
  current: ReadonlyMap<string, SourcingResultsDecisionView>,
  change: Readonly<{ decision: SourcingResultsDecisionView; resultId: string }>,
): ReadonlyMap<string, SourcingResultsDecisionView> {
  return new Map(current).set(change.resultId, change.decision);
}

/**
 * PRO-430. The Review step's decisions, shown the moment a Member confirms
 * them and saved one at a time in the order they were confirmed.
 *
 * `useOptimistic` carries the confirmed decision over the stored ones for as
 * long as the saves run, but React settles concurrent actions together, so the
 * overlay alone cannot tell one refused candidate from another still saving.
 * Each candidate's own outcome is therefore kept in `entries`, which decides
 * what is shown: a refused decision is replaced by the stored one (none, or
 * another Member's), a saved one by its receipt, and anything else by the
 * overlay.
 *
 * One promise chain holds the saves in order, so the server never sees two at
 * once.
 */
export function CandidateDecisionSavesProvider({
  actions,
  actor,
  children,
  rows,
}: Readonly<{
  /** Where decisions are sent. */
  actions: CandidateDecisionActions;
  actor: CandidateDecisionActor;
  children: ReactNode;
  rows: readonly SaveRow[];
}>) {
  const tAnnounce = useTranslations("Product.Role.sourcing.review.announce");
  const tDecision = useTranslations("Product.Role.sourcing.results.decision");
  const tReject = useTranslations("Product.rejection");
  const [entries, setEntries] = useState<ReadonlyMap<string, SaveEntry>>(
    () => new Map(),
  );
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [transitionPending, startTransition] = useTransition();
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const stored = useMemo(() => {
    const decisions = new Map<string, SourcingResultsDecisionView>();
    for (const row of rows) {
      if (row.review?.decision != null)
        decisions.set(row.resultId, row.review.decision);
    }
    return decisions;
  }, [rows]);
  const [overlay, addOptimistic] = useOptimistic(stored, applyOptimistic);

  const anyPending =
    transitionPending ||
    [...entries.values()].some(
      (entry) => entry.status === "queued" || entry.status === "saving",
    );

  const decisionFor = (resultId: string) => {
    const entry = entries.get(resultId);
    if (entry?.status === "refused") return stored.get(resultId) ?? null;
    if (entry?.status === "saved") return entry.decision;
    return overlay.get(resultId) ?? null;
  };

  const actionFor = (
    item: Pick<CandidateDecisionSave, "kind" | "variant">,
  ): CandidateDecisionAction =>
    item.kind === "switch"
      ? ((item.variant === "approve"
          ? actions.switchToApproved
          : actions.switchToRejected) ?? unavailableAction)
      : item.variant === "approve"
        ? actions.approve
        : actions.reject;

  const save = async (
    item: CandidateDecisionSave & { name: string },
  ): Promise<CandidateDecisionActionState> => {
    setEntries((previous) =>
      new Map(previous).set(item.resultId, { ...item, status: "saving" }),
    );
    const result = await safelyDecide(
      actionFor(item),
      idleCandidateDecisionActionState,
      item.request,
    );
    const { kind, name, optimistic, request, resultId, variant } = item;
    if (result.status === "success") {
      setEntries((previous) =>
        new Map(previous).set(resultId, {
          decision: {
            ...result.decision,
            reasonText: result.decision.reasonText ?? optimistic.reasonText,
          },
          kind,
          name,
          optimistic,
          request,
          resultId,
          status: "saved",
          variant,
        }),
      );
      setAnnouncement({ kind: "saved", name, saveKind: kind, variant });
    } else {
      setEntries((previous) =>
        new Map(previous).set(resultId, {
          code: result.status === "error" ? result.code : "unavailable",
          existingDecision:
            result.status === "error" ? result.existingDecision : undefined,
          kind,
          name,
          optimistic,
          request,
          resultId,
          status: "refused",
          variant,
        }),
      );
      setAnnouncement({
        kind:
          result.status === "error" && result.code !== "unavailable"
            ? "failed"
            : "unconfirmed",
        name,
        saveKind: kind,
        variant,
      });
    }
    return result;
  };

  const enqueue = (item: CandidateDecisionSave & { name: string }) => {
    setEntries((previous) =>
      new Map(previous).set(item.resultId, { ...item, status: "queued" }),
    );
    setAnnouncement({
      kind: "saving",
      name: item.name,
      saveKind: item.kind,
      variant: item.variant,
    });
    startTransition(async () => {
      // The overlay must be set before the first await.
      addOptimistic({ decision: item.optimistic, resultId: item.resultId });
      const chained = queue.current.then(
        () => save(item),
        () => save(item),
      );
      queue.current = chained;
      await chained;
    });
  };

  const nameOf = (resultId: string) =>
    rows.find((row) => row.resultId === resultId)?.fullName ?? "";

  const value: CandidateDecisionSaves = {
    actor,
    anyPending,
    decidedDelta: rows.filter(
      (row) => isUndecidedReviewable(row) && decisionFor(row.resultId) !== null,
    ).length,
    decidedIds: new Set(
      [...entries.values()]
        .filter((entry) => entry.status !== "refused")
        .map((entry) => entry.resultId),
    ),
    decisionFor,
    refusalFor: (resultId) => {
      const entry = entries.get(resultId);
      if (entry?.status !== "refused") return null;
      // An uncertain save whose decision the page now stores was recorded after
      // all (the response was lost, not the write), so there is nothing to say.
      // A switch is recorded once the page stores the decision it changed to:
      // the one it replaced was stored all along.
      if (entry.code === "unavailable") {
        const storedDecision = stored.get(resultId);
        if (
          entry.kind === "switch"
            ? storedDecision?.action === entry.variant
            : storedDecision !== undefined
        )
          return null;
      }
      // The entry itself, so the same refusal is the same object from one
      // render to the next and a list row can tell nothing has changed.
      return entry;
    },
    switchBlocked: (resultId) => {
      const entry = entries.get(resultId);
      if (entry === undefined || entry.kind !== "switch") return false;
      if (entry.status === "queued" || entry.status === "saving") return true;
      if (entry.status !== "saved") return false;
      // The page still stores the decision the switch replaced until it
      // reloads, and the fence it carries is that decision's.
      const storedAt = stored.get(resultId)?.occurredAt;
      return (
        storedAt === undefined ||
        Date.parse(storedAt) < Date.parse(entry.decision.occurredAt)
      );
    },
    retry: (resultId) => {
      const entry = entries.get(resultId);
      if (entry?.status !== "refused" || entry.code !== "unavailable") return;
      enqueue({
        kind: entry.kind,
        name: entry.name,
        optimistic: entry.optimistic,
        request: entry.request,
        resultId: entry.resultId,
        variant: entry.variant,
      });
    },
    submit: (input) => enqueue({ ...input, name: nameOf(input.resultId) }),
  };

  const message =
    announcement === null
      ? ""
      : announcement.kind === "saving"
        ? announcement.saveKind === "switch"
          ? tDecision("switch.saving")
          : announcement.variant === "approve"
            ? tDecision("approveDialog.saving")
            : tReject("saving")
        : tAnnounce(announcement.kind, { name: announcement.name });

  return (
    <CandidateDecisionSavesContext value={value}>
      {children}
      <p className="sr-only" role="status">
        {message}
      </p>
    </CandidateDecisionSavesContext>
  );
}

/** The Review step's decisions. Only the results screen provides them. */
export function useCandidateDecisionSaves(): CandidateDecisionSaves {
  const context = useContext(CandidateDecisionSavesContext);
  if (context === null) {
    throw new Error(
      "useCandidateDecisionSaves needs a CandidateDecisionSavesProvider.",
    );
  }
  return context;
}
