"use client";

import type { ReactNode } from "react";

import { CircleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type {
  CandidateDecisionRefusal,
  CandidateDecisionSaveKind,
  CandidateDecisionVariant,
} from "./candidate-decision-saves";

/**
 * The words for a decision the server did not record. Approve and Reject have
 * their own refusal copy; `supersededLink` is the one link the approval's
 * refusal offers. A switch (PRO-527) has a third set, because what failed is a
 * change to a decision that is still stored.
 */
export function useCandidateDecisionRefusalCopy(
  variant: CandidateDecisionVariant,
  kind: CandidateDecisionSaveKind = "decide",
) {
  const tReject = useTranslations("Product.rejection");
  const tDecision = useTranslations("Product.Role.sourcing.results.decision");
  const approving = variant === "approve";
  if (kind === "switch")
    return {
      describe: (
        refusal: Pick<CandidateDecisionRefusal, "code" | "existingDecision">,
      ): string => {
        // A switched candidate always has a decision, so only a decision that
        // already matches the requested one explains the refusal; anything
        // else means someone changed the candidate since the panel loaded.
        if (refusal.existingDecision?.action === variant)
          return variant === "approve"
            ? tDecision("errors.existingApproved")
            : tDecision("errors.existingRejected", {
                reason:
                  refusal.existingDecision.reason ??
                  tReject("savedReasonUnavailable"),
              });
        return tDecision(`switch.errors.${refusal.code}`);
      },
      retry: tDecision("retry"),
      supersededLink: tDecision("errors.supersededLink"),
      title: tDecision("switch.errors.title"),
    };
  return {
    describe: (
      refusal: Pick<CandidateDecisionRefusal, "code" | "existingDecision">,
    ): string => {
      if (refusal.existingDecision)
        return refusal.existingDecision.action === "approve"
          ? tDecision("errors.existingApproved")
          : tDecision("errors.existingRejected", {
              reason:
                refusal.existingDecision.reason ??
                tReject("savedReasonUnavailable"),
            });
      if (approving) {
        switch (refusal.code) {
          case "reason":
            return tDecision("approveDialog.errors.reason");
          case "forbidden":
            return tDecision("errors.forbidden");
          case "conflict":
            return tDecision("errors.conflict");
          case "superseded":
            return tDecision("errors.superseded");
          case "suppressed":
            return tDecision("errors.suppressed");
          case "unavailable":
            return tDecision("errors.unavailable");
          default:
            return tDecision("errors.invalid");
        }
      }
      return tReject(`errors.${refusal.code}`);
    },
    retry: approving ? tDecision("retry") : tReject("retry"),
    supersededLink: tDecision("errors.supersededLink"),
    title: approving ? tDecision("errors.title") : tReject("errors.title"),
  };
}

/** One line under a candidate in the list: a refused decision is never drawn
 * as a decision, so the row says it was not recorded. */
export function CandidateDecisionRefusalCaption({
  refusal,
}: Readonly<{ refusal: CandidateDecisionRefusal }>): ReactNode {
  const copy = useCandidateDecisionRefusalCopy(refusal.variant, refusal.kind);
  return (
    <span className="flex items-start gap-1.5 type-caption text-destructive">
      <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 break-words">{copy.title}</span>
    </span>
  );
}
