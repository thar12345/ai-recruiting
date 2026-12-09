"use client";

import { useEffect, useRef } from "react";

import { autonomousSourcingReviewDwellMaxMs } from "@provena/domain";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { autonomousSourcingReviewFormFields as fields } from "@/features/autonomous-sourcing/autonomous-sourcing-review-contract";
import { recordAutonomousSourcingResultShownAction } from "@/features/autonomous-sourcing/autonomous-sourcing-review-actions";
import type { AutonomousSourcingReviewCardView } from "@/features/autonomous-sourcing/autonomous-sourcing-review-state";
import { CandidateProfileCard } from "@/features/roles/components/candidate-review/candidate-profile-card";
import { RefreshableCandidateCompensation } from "@/features/roles/components/candidate-review/refreshable-candidate-compensation";

import { AutonomousSourcingReviewDecision } from "./autonomous-sourcing-review-decision";
import type { AutonomousSourcingReviewSubmission } from "./autonomous-sourcing-review-decision";
import { AutonomousSourcingReviewEvidence } from "./autonomous-sourcing-review-evidence";
import { useAutonomousSourcingResultProfile } from "./use-autonomous-sourcing-result-profile";

/**
 * The person at the front of the queue: their saved profile, what the judge said
 * about them, and the decision. The profile is read when the card appears. The
 * first sight of the card is recorded once, and the time it stays in front of the
 * Member is measured here and sent with the decision, clamped to the bound the
 * database holds. Render this with a key of the result id, so a new card starts
 * its own clock and its own profile read.
 */
export function AutonomousSourcingReviewCard({
  asOfUtc,
  card,
  onSubmit,
  pending,
  roleId,
}: Readonly<{
  asOfUtc: string;
  card: AutonomousSourcingReviewCardView;
  onSubmit: (submission: AutonomousSourcingReviewSubmission) => void;
  pending: boolean;
  roleId: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.review");
  const profile = useAutonomousSourcingResultProfile({
    resultId: card.resultId,
    roleId,
  });
  const shownAt = useRef<number | null>(null);

  useEffect(() => {
    shownAt.current = performance.now();
    const formData = new FormData();
    formData.set(fields.roleId, roleId);
    formData.set(fields.resultId, card.resultId);
    void recordAutonomousSourcingResultShownAction(formData);
  }, [card.resultId, roleId]);

  function getDwellMs(): number | null {
    return shownAt.current === null
      ? null
      : Math.min(
          Math.max(Math.round(performance.now() - shownAt.current), 0),
          autonomousSourcingReviewDwellMaxMs,
        );
  }

  const state = profile.state;
  const fallback =
    state.status === "loaded" ? undefined : (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-muted-foreground">
          {state.status === "loading"
            ? t("profile.loading")
            : state.status === "unavailable"
              ? t("profile.unavailable")
              : state.status === "not_found"
                ? t("profile.notFound")
                : t("profile.unsupported")}
        </p>
        {state.status === "unavailable" ? (
          <Button
            onClick={profile.retry}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("profile.retry")}
          </Button>
        ) : null}
      </div>
    );

  return (
    <CandidateProfileCard
      asOfUtc={asOfUtc}
      evidence={<AutonomousSourcingReviewEvidence card={card} />}
      footer={
        <div className="flex flex-col gap-4">
          <RefreshableCandidateCompensation
            disabled={pending}
            resultId={card.resultId}
            roleId={roleId}
            source="autonomous"
            value={card.compensation}
            budget={card.compensationBudget ?? null}
          />
          <AutonomousSourcingReviewDecision
            fullName={card.fullName}
            getDwellMs={getDwellMs}
            onSubmit={onSubmit}
            pending={pending}
            resultId={card.resultId}
            roleId={roleId}
          />
        </div>
      }
      fullName={card.fullName}
      headline={card.headline}
      linkedinLabel={t("linkedin", { name: card.fullName })}
      linkedinUrl={card.linkedinUrl}
      profile={state.status === "loaded" ? state.profile : null}
      profileFallback={fallback}
    />
  );
}
