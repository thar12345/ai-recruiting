import { getTranslations } from "next-intl/server";

import { loadStrategyFeedbackReviewPanelData } from "./strategy-feedback-review-data";
import { StrategyFeedbackReviewPanel } from "./strategy-feedback-review-panel";

export async function StrategyFeedbackReviewSlot({
  roleId,
}: Readonly<{ roleId: string }>) {
  const result = await loadStrategyFeedbackReviewPanelData(roleId);
  if (result.outcome !== "ready") {
    const t = await getTranslations("Product.Role.sourcing.feedbackReview");
    return (
      <p className="rounded-md border p-4 text-sm text-muted-foreground">
        {t("unavailable")}
      </p>
    );
  }
  return (
    <StrategyFeedbackReviewPanel
      actionIdempotencyKeys={result.actionIdempotencyKeys}
      requestIdempotencyKey={result.requestIdempotencyKey}
      roleId={roleId}
      workspace={result.workspace}
    />
  );
}
