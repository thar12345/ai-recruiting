import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import type { SourcingActivationData } from "@/features/roles/sourcing-activation-data";
import { SourcingChat } from "@/features/roles/components/sourcing/sourcing-chat";
import { SourcingChecklist } from "@/features/roles/components/sourcing/sourcing-checklist";
import { SourcingControls } from "@/features/roles/components/sourcing/sourcing-controls";
import { SourcingThreads } from "@/features/roles/components/sourcing/sourcing-threads";
import { SourcingStrategy } from "@/features/roles/components/sourcing/sourcing-strategy";
import { SourcingUnavailableCard } from "@/features/roles/components/sourcing/sourcing-unavailable-card";
import { SourcingWorkspaceShell } from "@/features/roles/components/sourcing/sourcing-workspace-shell";
import type { SourcingStep } from "@/features/roles/sourcing-step-view-model";

/**
 * The Role Sourcing tab: the stored strategy in place of the fixture-backed
 * preview. Chat, approval and running a search are live (F3, F5, F6).
 * PRO-327: a strip of the Role's chats sits above everything else and scopes
 * the chat, the strategy card, Run and the results beneath it to one chat.
 * PRO-358: beneath the strip, a step switch shows either Set up (chat,
 * strategy or checklist, and Run) or Review (the unfinished reviews and the
 * results), so the results are not on screen while a search is being set up.
 *
 * This is server composition: the field catalog, the compiler and every
 * chip's data crossed the server/client boundary already in
 * `sourcing-view-model.ts`, so only the interactive cards need to be Client
 * Components at all. `resultsSection` is its own independently-loaded,
 * Suspense-wrapped server component rather than a prop this screen reads
 * itself, so a failed results page never blocks the strategy or Run cards
 * above it from rendering. It is null on the Set up step, which never reads
 * results. `calibrationSection` is the same, and renders under the results.
 */
export function SourcingScreen({
  activation,
  archived,
  calibrationSection,
  data,
  pinStep,
  reviewCount,
  reviewRuns,
  resultsSection,
  step,
}: {
  activation: SourcingActivationData;
  archived: boolean;
  /** PRO-351. The Calibration card, loaded and failing on its own. Null on
   * the Set up step, which never reads it. */
  calibrationSection: ReactNode;
  data: SourcingWorkspaceData;
  pinStep: boolean;
  reviewCount: number;
  reviewRuns: ReactNode;
  resultsSection: ReactNode;
  step: SourcingStep;
}) {
  const t = useTranslations("Product.Role.sourcing");

  if (data.status !== "ready") {
    return <SourcingUnavailableCard />;
  }

  // Keyed by chat so a draft message, an open editor or a feedback alert never
  // carries from one chat to the next.
  const setupPanel = (
    <div
      className="flex min-w-0 flex-col gap-4"
      key={data.view.threadId ?? "no-thread"}
    >
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <SourcingChat archived={archived} view={data.view} />
        {data.view.isChecklist ? (
          <SourcingChecklist view={data.view} archived={archived} />
        ) : (
          <SourcingStrategy view={data.view} archived={archived} />
        )}
      </div>

      <SourcingControls
        activation={activation}
        archived={archived}
        view={data.view}
      />
    </div>
  );

  return (
    <section
      aria-label={t("chat.title")}
      data-slot="sourcing-workspace"
      className="flex min-w-0 flex-col gap-4"
    >
      <SourcingThreads roleArchived={archived} view={data.view} />

      <SourcingWorkspaceShell
        pinStep={pinStep}
        reviewCount={reviewCount}
        roleId={data.view.roleId}
        runActive={data.view.runActive}
        step={step}
      >
        {step === "setup" ? (
          setupPanel
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            {reviewRuns}
            {resultsSection}
            {calibrationSection}
          </div>
        )}
      </SourcingWorkspaceShell>
    </section>
  );
}
