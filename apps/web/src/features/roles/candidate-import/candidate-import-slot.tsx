import { randomUUID } from "node:crypto";
import { getTranslations } from "next-intl/server";

import { CandidateImportPanel } from "./candidate-import-panel";
import { loadCandidateImportPanelData } from "./candidate-import-data";

export async function CandidateImportSlot({
  roleId,
}: Readonly<{ roleId: string }>) {
  const result = await loadCandidateImportPanelData(roleId);
  if (result.outcome !== "ready") {
    const t = await getTranslations("Product.Role.sourcing.importsLive");
    return (
      <p className="rounded-md border p-4 text-sm text-muted-foreground">
        {t("unavailable")}
      </p>
    );
  }
  return (
    <CandidateImportPanel
      commitIdempotencyKey={randomUUID()}
      repairIdempotencyKeys={result.repairIdempotencyKeys}
      roleId={roleId}
      workspace={result.workspace}
    />
  );
}
