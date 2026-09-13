"use client";

import { useActionState, useEffect, useRef } from "react";

import { AlertCircleIcon, ScanSearchIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { requestCandidateEnrichmentAction } from "@/features/roles/sourcing-results/sourcing-enrichment-actions";
import {
  idleSourcingEnrichmentActionState,
  type SourcingEnrichmentActionErrorCode,
  type SourcingSurfaceResultView,
} from "@/features/roles/sourcing-results/sourcing-results-state";

function errorKey(code: SourcingEnrichmentActionErrorCode) {
  const keys = {
    already_enriched: "alreadyEnriched",
    forbidden: "forbidden",
    in_progress: "inProgress",
    inactive: "inactive",
    invalid: "invalid",
    not_eligible: "notEligible",
    not_found: "notFound",
    not_latest: "notLatest",
    policy_unavailable: "policyUnavailable",
    price_changed: "priceChanged",
    replacement_exhausted: "replacementExhausted",
    run_active: "runActive",
    suppressed: "suppressed",
    unavailable: "unavailable",
  } as const;
  return keys[code];
}

/**
 * Confirm one server-priced Person Enrich for an exact result. The submitted
 * price is the server's quote; the database refuses it if it has changed.
 */
export function SourcingEnrichmentDialog({
  idempotencyKey,
  onCancel,
  onSuccess,
  result,
}: Readonly<{
  idempotencyKey: string;
  onCancel: () => void;
  onSuccess: () => void;
  result: SourcingSurfaceResultView;
}>) {
  const t = useTranslations("Product.Role.sourcing.surface.enrichment.dialog");
  const feedbackRef = useRef<HTMLDivElement>(null);
  const successHandledRef = useRef(false);
  const [state, action, pending] = useActionState(
    requestCandidateEnrichmentAction,
    idleSourcingEnrichmentActionState,
  );
  const request = result.enrichment?.request ?? null;

  // requestCandidateEnrichmentAction revalidates the Sourcing route, so its
  // response already commits the refreshed results. Refreshing again would
  // render the page twice and hold the Member's next mutation behind it.
  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
    if (state.status === "success" && !successHandledRef.current) {
      successHandledRef.current = true;
      onSuccess();
    }
  }, [onSuccess, state]);

  if (request === null) return null;

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
      open
    >
      <DialogContent
        closeDisabled={pending}
        closeLabel={t("close")}
        className="sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>{t("title", { name: result.displayName })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form action={action} className="flex flex-col gap-4">
          <input name="roleId" type="hidden" value={result.roleId} />
          <input name="runId" type="hidden" value={result.runId} />
          <input name="resultId" type="hidden" value={result.resultId} />
          <input
            name="expectedPriceMilliCredits"
            type="hidden"
            value={request.priceMilliCredits}
          />
          <input
            name="expectedScoringReservationMilliUsd"
            type="hidden"
            value={request.scoringReservationMilliUsd}
          />
          <input name="idempotencyKey" type="hidden" value={idempotencyKey} />

          {request.generation === 2 ? (
            <p className="text-sm">{t("replacementDescription")}</p>
          ) : null}

          <Alert role="note" variant="info">
            <ScanSearchIcon aria-hidden="true" />
            <AlertTitle>{t("priceTitle")}</AlertTitle>
            <AlertDescription className="flex flex-col gap-1">
              <span>
                {t("credits", { credits: request.priceMilliCredits / 1_000 })}
              </span>
              <span>
                {t("scoring", { milliUsd: request.scoringReservationMilliUsd })}
              </span>
              <span>{t("priceNote")}</span>
            </AlertDescription>
          </Alert>

          {state.status === "error" ? (
            <Alert
              aria-live="assertive"
              ref={feedbackRef}
              tabIndex={-1}
              variant="destructive"
            >
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>{t("failureTitle")}</AlertTitle>
              <AlertDescription className="flex flex-col gap-1">
                <span>{t(`errors.${errorKey(state.code)}`)}</span>
                <span className="font-mono type-caption break-all">
                  {t("correlation", { id: state.correlationId })}
                </span>
              </AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter>
            <DialogClose
              render={
                <Button disabled={pending} type="button" variant="outline" />
              }
            >
              {t("cancel")}
            </DialogClose>
            <Button disabled={pending} type="submit">
              <ScanSearchIcon aria-hidden="true" />
              {pending ? t("confirming") : t("confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
