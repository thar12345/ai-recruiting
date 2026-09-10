import { getTranslations } from "next-intl/server";

import { StrategyExpansionPanel } from "./strategy-expansion-panel";
import { loadStrategyExpansionPanelData } from "./strategy-expansion-data";

export async function StrategyExpansionSlot({
  roleId,
}: Readonly<{ roleId: string }>) {
  const result = await loadStrategyExpansionPanelData(roleId);
  if (result.outcome !== "ready") {
    const t = await getTranslations("Product.Role.sourcing.expansion");
    return (
      <p className="rounded-md border p-4 text-sm text-muted-foreground">
        {t("unavailable")}
      </p>
    );
  }
  return (
    <StrategyExpansionPanel
      actionIdempotencyKeys={result.actionIdempotencyKeys}
      requestIdempotencyKey={result.requestIdempotencyKey}
      roleId={roleId}
      workspace={result.workspace}
    />
  );
}
