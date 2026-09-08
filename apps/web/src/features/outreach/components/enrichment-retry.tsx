"use client";

import { useActionState, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  idleEnrichmentRetryActionState,
  type EnrichmentRetryActionState,
} from "../enrichment-action-state";
import { retryEnrichmentBatchAction } from "../enrichment-actions";
import type { EnrichmentRetryBlockReason } from "../enrichment-facet";
import type { MembersBatchView } from "../members-view-model";
import { failureKeys } from "./members-status";

const blockedKeys = {
  retry_budget: "retry.blocked.retryBudget",
  recovering: "retry.blocked.recovering",
  batch_in_progress: "retry.blocked.batchInProgress",
  nothing_to_retry: "retry.blocked.nothingToRetry",
  not_found: "retry.blocked.notFound",
  invalid_request: "retry.blocked.invalidRequest",
} as const satisfies Record<EnrichmentRetryBlockReason, string>;
const errorKeys = {
  invalid_request: "retry.error.invalidRequest",
  actor_forbidden: "retry.error.actorForbidden",
  not_found: "retry.error.notFound",
  stale_generation: "retry.error.staleGeneration",
  nothing_to_retry: "retry.error.nothingToRetry",
  idempotency_conflict: "retry.error.idempotencyConflict",
} as const;
function RetryOutcome({ state }: { state: EnrichmentRetryActionState }) {
  const t = useTranslations("Product.Outreach.enrichment");
  const format = useFormatter();
  if (state.status === "idle") return null;
  if (state.status === "success") {
    const successKey = state.replayed ? "retry.replayed" : "retry.success";
    return <p>{t(successKey, { count: state.retriedCount })}</p>;
  }
  if (state.status === "unconfirmed") return <p>{t("retry.unconfirmed")}</p>;
  // Only a database-supplied boundary carries a time; the other two waits state
  // what is happening and name none.
  if (state.status === "waiting") {
    if (state.code === "retry_after")
      return (
        <p>
          {state.nextEligibleAt === null
            ? t("retry.blocked.retryBudget")
            : t("retry.waiting.retryAfter", {
                date: format.dateTime(new Date(state.nextEligibleAt), {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "UTC",
                }),
              })}
        </p>
      );
    return (
      <p>
        {state.code === "recovering"
          ? t("retry.waiting.recovering")
          : t("retry.waiting.batchInProgress")}
      </p>
    );
  }
  return <p className="text-destructive">{t(errorKeys[state.code])}</p>;
}

/**
 * The batch's Retry control. Eligibility, the expected generation and any
 * boundary time come from the current protected facet; this component invents
 * none of them and shows no button when the facet does not allow one.
 */
export function EnrichmentRetry({
  batch,
  roleId,
  enrichmentAvailable,
}: {
  batch: MembersBatchView;
  roleId: string;
  enrichmentAvailable: boolean;
}) {
  const t = useTranslations("Product.Outreach.enrichment");
  const format = useFormatter();
  // One caller-created identity per intent. An unknown outcome keeps the exact
  // submitted key so a repeat is a replay; only a confirmed retry starts a new
  // one, and it is minted on that transition rather than in an effect watching
  // the whole state — the key is what makes a repeat a replay, so it must not
  // turn over on a dependency this component does not fully control.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [state, action, pending] = useActionState(
    async (previous: EnrichmentRetryActionState, formData: FormData) => {
      const result = await retryEnrichmentBatchAction(previous, formData);
      if (result.status === "success") setIdempotencyKey(crypto.randomUUID());
      return result;
    },
    idleEnrichmentRetryActionState,
  );

  const facet = batch.enrichment;
  if (!enrichmentAvailable) return null;
  const confirmed = format.dateTime(new Date(batch.confirmedAt), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  if (facet === null)
    return (
      <p className="type-caption text-muted-foreground">{t("unavailable")}</p>
    );
  const retry = facet.retry;
  return (
    <div className="min-w-0 space-y-2">
      {facet.halt !== null ? (
        <p className="type-caption text-muted-foreground">
          {t("halted", {
            date: format.dateTime(new Date(facet.halt.haltedAt), {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: "UTC",
            }),
            reason: t(failureKeys[facet.halt.reason], { count: 0 }),
          })}
        </p>
      ) : null}
      {retry.kind === "allowed" ? (
        <form
          action={action}
          className="space-y-2"
          data-members-mutation
          aria-busy={pending}
        >
          <input type="hidden" name="roleId" value={roleId} />
          <input type="hidden" name="batchId" value={batch.id} />
          <input
            type="hidden"
            name="expectedGeneration"
            value={String(retry.expectedGeneration)}
          />
          <input
            type="hidden"
            name="idempotencyKey"
            value={
              state.status === "unconfirmed"
                ? state.request.idempotencyKey
                : idempotencyKey
            }
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            className="h-auto min-h-7 max-w-full min-w-0 py-1 whitespace-normal"
            disabled={pending}
            aria-label={t("retry.accessibleLabel", { date: confirmed })}
          >
            <span className="min-w-0 break-words">
              {pending ? t("retry.pending") : t("retry.button")}
            </span>
          </Button>
        </form>
      ) : (
        <p className="type-caption text-muted-foreground">
          {retry.kind === "after" && retry.retryAfter !== null
            ? t("retry.after", {
                date: format.dateTime(new Date(retry.retryAfter), {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "UTC",
                }),
              })
            : retry.reason !== null
              ? t(blockedKeys[retry.reason])
              : t("unavailable")}
        </p>
      )}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-label={t("retry.status")}
        className="type-caption text-muted-foreground empty:hidden"
      >
        <RetryOutcome state={state} />
      </div>
    </div>
  );
}
