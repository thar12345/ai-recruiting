import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import type { SourcingActivationData } from "@/features/roles/sourcing-activation-data";
import { SourcingActionFooter } from "@/features/roles/components/sourcing/sourcing-action-footer";
import { SourcingChat } from "@/features/roles/components/sourcing/sourcing-chat";
import { SourcingChatSelector } from "@/features/roles/components/sourcing/sourcing-chat-selector";
import { SourcingChecklist } from "@/features/roles/components/sourcing/sourcing-checklist";
import { SourcingStatusPoller } from "@/features/roles/components/sourcing/sourcing-status-poller";
import { SourcingStrategy } from "@/features/roles/components/sourcing/sourcing-strategy";
import { SourcingUnavailableCard } from "@/features/roles/components/sourcing/sourcing-unavailable-card";
import { SourcingWorkspaceShell } from "@/features/roles/components/sourcing/sourcing-workspace-shell";
import type { SourcingStep } from "@/features/roles/sourcing-step-view-model";

/**
 * The Role Sourcing tab: the stored strategy in place of the fixture-backed
 * preview. Chat, approval and running a search are live (F3, F5, F6).
 * PRO-327: a chat selector sits above everything else and scopes the chat, the
 * checklist or strategy with its footer, and the results beneath it to one
 * chat.
 * PRO-358: beneath the selector, a step switch shows either Set up (chat, and
 * the strategy or checklist with its pinned action footer) or Review (the
 * results, headed by the run picker), so the results are not on screen while a
 * search is being set up.
 *
 * One status poller wraps the selector and the step switch, so a Sourcing tab
 * polls once however many of its regions show work in flight.
 *
 * This is server composition: the field catalog, the compiler and every
 * chip's data crossed the server/client boundary already in
 * `sourcing-view-model.ts`, so only the interactive cards need to be Client
 * Components at all. `resultsSection` is its own independently-loaded,
 * Suspense-wrapped server component rather than a prop this screen reads
 * itself, so a failed results page never blocks the chat selector and step
 * switch from rendering. It is null on the Set up step, which never reads
 * results. `calibrationSection` is the same, and renders under the results.
 */
export function SourcingScreen({
  activation,
  activeImport = null,
  archived,
  calibrationSection,
  data,
  importsSection = null,
  pinStep,
  reviewCount,
  resultsSection,
  roleTitle,
  step,
}: {
  activation: SourcingActivationData;
  /** PRO-462. The Role's LinkedIn import in flight, which keeps the poller
   * running until its URLs have settled. */
  activeImport?: Readonly<{ id: string; status: string }> | null;
  archived: boolean;
  /** PRO-351. The Calibration card, loaded and failing on its own. Null on
   * the Set up step, which never reads it. */
  calibrationSection: ReactNode;
  data: SourcingWorkspaceData;
  /** PRO-462. The Imports card, loaded and failing on its own. Null on the Set
   * up step, which never reads it. */
  importsSection?: ReactNode;
  pinStep: boolean;
  reviewCount: number;
  resultsSection: ReactNode;
  /** The Role's title, named in the analysis dialog's subtitle. */
  roleTitle: string;
  step: SourcingStep;
}) {
  const t = useTranslations("Product.Role.sourcing");

  if (data.status !== "ready") {
    return <SourcingUnavailableCard />;
  }

  const footer = (
    <SourcingActionFooter
      activation={activation}
      archived={archived}
      reviewCount={reviewCount}
      roleTitle={roleTitle}
      view={data.view}
    />
  );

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
          <SourcingChecklist
            view={data.view}
            archived={archived}
            footer={footer}
          />
        ) : (
          <SourcingStrategy
            view={data.view}
            archived={archived}
            footer={footer}
          />
        )}
      </div>
    </div>
  );

  const activeTurn = data.view.turns.find((turn) => turn.isActive);
  const otherChatBusy = data.view.threads.some(
    (thread) =>
      thread.archivedAt === null &&
      thread.hasActiveTurn &&
      thread.id !== data.view.threadId,
  );

  return (
    <section
      aria-label={t("chat.title")}
      data-slot="sourcing-workspace"
      className="flex min-w-0 flex-col gap-4"
    >
      <SourcingStatusPoller
        activeImport={activeImport}
        activeRun={
          data.view.activeRun === null
            ? null
            : {
                id: data.view.activeRun.runId,
                status: data.view.activeRun.status,
              }
        }
        currentVersionId={data.view.currentVersionId}
        otherChatBusy={otherChatBusy}
        roleId={data.view.roleId}
        runActive={data.view.runActive}
        threadId={data.view.threadId}
        turn={
          activeTurn === undefined
            ? null
            : {
                id: activeTurn.id,
                progressDetail: activeTurn.progressDetail,
                progressLabel: activeTurn.progressLabel,
                status: activeTurn.status,
              }
        }
      >
        <SourcingChatSelector roleArchived={archived} view={data.view} />

        <SourcingWorkspaceShell
          pinStep={pinStep}
          reviewCount={reviewCount}
          roleId={data.view.roleId}
          step={step}
        >
          {step === "setup" ? (
            setupPanel
          ) : (
            <div className="flex min-w-0 flex-col gap-4">
              {resultsSection}
              {importsSection}
              {calibrationSection}
            </div>
          )}
        </SourcingWorkspaceShell>
      </SourcingStatusPoller>
    </section>
  );
}
