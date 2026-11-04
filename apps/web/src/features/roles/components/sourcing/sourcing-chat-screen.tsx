import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import type {
  SourcingChatCardsData,
  SourcingReviewActor,
} from "@/features/roles/sourcing-chat-cards-data";

import { CalibrationLabelsProvider } from "./calibration-labels";
import { SourcingChat } from "./sourcing-chat";
import { SourcingChatDrawer } from "./sourcing-chat-drawer";
import { SourcingChatList } from "./sourcing-chat-list";
import { SourcingStatusPoller } from "./sourcing-status-poller";
import { SourcingThreadNotice } from "./sourcing-thread-notice";
import { SourcingUnavailableCard } from "./sourcing-unavailable-card";

/**
 * The Role Sourcing tab: one chat. A column of the Role's chats, closed by the
 * Role's Calibration row, sits beside the
 * chat of the one in view, and below the `lg` breakpoint the column becomes a
 * drawer opened from a strip above the chat. Everything the Member does here is
 * a message in that chat.
 *
 * One status poller wraps the list and the chat, so the tab polls once however
 * many of its regions show work in flight. This is server composition: the view
 * model is plain data, so only the interactive parts are Client Components.
 */
export function SourcingChatScreen({
  activeImport = null,
  actor,
  archived,
  asOfUtc,
  calibration = null,
  cards = {},
  data,
}: {
  /** The signed-in Member, whom a decision on a card is shown as made by. */
  actor?: SourcingReviewActor | undefined;
  /** PRO-462. The Role's LinkedIn import in flight, which keeps the poller
   * running until its URLs have settled. */
  activeImport?: Readonly<{ id: string; status: string }> | null;
  archived: boolean;
  /** PRO-489. Today's UTC day, which measures a stint that has no end. */
  asOfUtc?: string | undefined;
  /** PRO-491. The Calibration row that closes the chat list column in every
   * chat. The page hands it in already inside a Suspense boundary of its own,
   * so the samples never hold up the chat. */
  calibration?: ReactNode;
  /** PRO-489. The candidate cards the page read, by run id. */
  cards?: Readonly<Record<string, SourcingChatCardsData>>;
  data: SourcingWorkspaceData;
}) {
  const t = useTranslations("Product.Role.sourcing");

  if (data.status !== "ready") {
    return <SourcingUnavailableCard />;
  }

  const { view } = data;
  const footer = calibration;
  const activeTurn = view.activeTurn;
  const otherChatBusy = view.threads.some(
    (thread) =>
      thread.archivedAt === null &&
      thread.hasActiveTurn &&
      thread.id !== view.threadId,
  );

  return (
    <section
      aria-label={t("chat.title")}
      className="flex min-w-0 flex-col gap-4 lg:min-h-112 lg:flex-1"
      data-slot="sourcing-workspace"
    >
      <SourcingStatusPoller
        activeImport={activeImport}
        activeRun={
          view.activeRun === null
            ? null
            : { id: view.activeRun.runId, status: view.activeRun.status }
        }
        currentVersionId={view.currentVersionId}
        otherChatBusy={otherChatBusy}
        roleId={view.roleId}
        runActive={view.runActive}
        threadId={view.threadId}
        turn={
          activeTurn === null
            ? null
            : {
                id: activeTurn.id,
                progressDetail: activeTurn.progressDetail,
                progressLabel: activeTurn.progressLabel,
                status: activeTurn.status,
              }
        }
        viewedThreadRun={
          view.latestRun === null
            ? null
            : {
                cardCount: view.latestRun.cardCount,
                costCapMicroUsd: view.latestRun.costCapMicroUsd,
                costMicroUsd: view.latestRun.costMicroUsd,
                id: view.latestRun.id,
                source: view.latestRun.source,
                status: view.latestRun.status,
              }
        }
      >
        <CalibrationLabelsProvider>
          <div className="grid min-w-0 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[16rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
            {/* The inset keeps a focus ring inside the column's scroll clip. */}
            <div className="hidden min-w-0 flex-col lg:-my-1 lg:-ml-1 lg:flex lg:min-h-0 lg:overflow-y-auto lg:border-r lg:py-1 lg:pr-4 lg:pl-1">
              <SourcingChatList
                footer={footer}
                roleArchived={archived}
                view={view}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-3 lg:min-h-0">
              <div className="lg:hidden">
                <SourcingChatDrawer
                  footer={footer}
                  roleArchived={archived}
                  view={view}
                />
              </div>
              <SourcingThreadNotice
                notFound={view.threadNotFound}
                threadId={view.threadId}
              />
              {/* Keyed by chat so a draft message, a refusal or a scroll
                  position never carries from one chat to the next. */}
              <SourcingChat
                actor={actor}
                archived={archived}
                asOfUtc={asOfUtc}
                cards={cards}
                importInFlight={activeImport !== null}
                key={view.threadId ?? "no-thread"}
                view={view}
              />
            </div>
          </div>
        </CalibrationLabelsProvider>
      </SourcingStatusPoller>
    </section>
  );
}
