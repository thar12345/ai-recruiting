import { Suspense } from "react";
import { notFound } from "next/navigation";

import { SourcingChatScreen } from "@/features/roles/components/sourcing/sourcing-chat-screen";
import { SourcingSkeleton } from "@/features/roles/components/sourcing/sourcing-skeleton";
import {
  loadRoleWorkspaceData,
  type RoleWorkspaceDataState,
} from "@/features/roles/role-workspace-data";
import {
  loadSourcingActivationData,
  type SourcingActivationData,
} from "@/features/roles/sourcing-activation-data";
import {
  loadSourcingWorkspaceData,
  type SourcingWorkspaceData,
} from "@/features/roles/sourcing-data";
import {
  withSourcingActivation,
  type SourcingActivationView,
} from "@/features/roles/sourcing-view-model";
import {
  loadLinkedInImportStatusData,
  type LinkedInImportStatusData,
} from "@/features/roles/linkedin-import-data";
import { parseScopedId } from "@/features/roles/scoped-id";
import {
  loadSourcingChatCardsData,
  loadSourcingReviewActor,
} from "@/features/roles/sourcing-chat-cards-data";
import { requireMember } from "@/lib/auth/require-member";

/**
 * The id no chat has. A `?thread=` that is not even a UUID is read as a chat
 * that does not exist, so it shows the same "not found" notice on the default
 * chat that an unknown UUID does, rather than silently ignoring the parameter.
 */
const unknownThreadId = "00000000-0000-0000-0000-000000000000";

/**
 * Keeps a read that starts before anything awaits it from becoming an
 * unhandled rejection when the section that would await it is never rendered
 * (a 404). The rejection still reaches whoever awaits the returned promise.
 */
function started<Value>(read: Promise<Value>): Promise<Value> {
  read.catch(() => undefined);
  return read;
}

/**
 * The activation facts the proposal card approves a draft Role with. A read
 * that did not answer is `unavailable`, which the card shows as such and does
 * not approve on, never as an active Role.
 */
function toActivationView(
  data: SourcingActivationData,
): SourcingActivationView {
  if (data.status !== "ready") return Object.freeze({ status: "unavailable" });
  return Object.freeze({
    roleLockVersion: data.view.roleLockVersion,
    roleStatus: data.view.roleStatus,
    status: "ready",
    timeZone: data.view.timeZone,
  });
}

async function SourcingSection({
  activation: activationRead,
  importStatus: importStatusRead,
  roleId,
  sourcing: sourcingRead,
  workspace: workspaceRead,
}: {
  activation: Promise<SourcingActivationData>;
  importStatus: Promise<LinkedInImportStatusData>;
  roleId: string;
  sourcing: Promise<SourcingWorkspaceData>;
  workspace: Promise<RoleWorkspaceDataState>;
}) {
  const [workspace, loadedSourcing, importStatus, activation] =
    await Promise.all([
      workspaceRead,
      sourcingRead,
      importStatusRead,
      activationRead,
    ]);
  const sourcing: SourcingWorkspaceData =
    loadedSourcing.status === "ready"
      ? Object.freeze({
          status: "ready",
          view: withSourcingActivation(
            loadedSourcing.view,
            toActivationView(activation),
          ),
        })
      : loadedSourcing;

  if (workspace.status === "not_found" || sourcing.status === "not_found") {
    notFound();
  }
  if (workspace.status === "unavailable") {
    throw new Error("Role workspace data is unavailable.");
  }

  // An unreadable status is read as no import in flight: the next poll
  // corrects the page.
  const activeImport =
    importStatus.status === "ready" ? importStatus.active : null;

  // The candidate cards of the chat's newest finished run, which depend on the
  // workspace read above. Earlier searches with candidates to decide load when
  // the Member opens them. Nothing is read when the chat has no cards.
  const view = sourcing.status === "ready" ? sourcing.view : null;
  const cardsRun = view?.cardsRun ?? null;
  const hasCards =
    view !== null && (cardsRun !== null || view.earlierCards.length > 0);
  const [cards, actor] =
    view === null || !hasCards
      ? [{}, undefined]
      : await Promise.all([
          cardsRun === null
            ? Promise.resolve({})
            : loadSourcingChatCardsData(
                roleId,
                view.threadId,
                [
                  {
                    banded: cardsRun.banded,
                    runId: cardsRun.runId,
                    strategyVersionId: cardsRun.strategyVersionId,
                  },
                ],
                {
                  currentVersionId: view.currentVersionId,
                  labels: view.currentRequirementLabels,
                },
              ),
          loadSourcingReviewActor(),
        ]);

  return (
    <SourcingChatScreen
      actor={actor}
      asOfUtc={new Date().toISOString().slice(0, 10)}
      cards={cards}
      activeImport={
        activeImport === null
          ? null
          : { id: activeImport.importId, status: activeImport.runStatus }
      }
      archived={workspace.view.status === "archived"}
      data={sourcing}
    />
  );
}

/**
 * The Role Sourcing tab is one chat. `?thread=` names the chat to show (the
 * open chat with the most recent activity when it names none) and is the only
 * URL state: every other parameter, including the ones the two-step layout
 * used, is ignored. The tab is wrapped in its own Suspense boundary so it shows
 * a skeleton while its read is in flight rather than blocking the route.
 *
 * Every read starts here, once, before the section awaits any of them.
 */
export default async function RoleSourcingPage(
  props: PageProps<"/roles/[roleId]/sourcing">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const parsedThread = parseScopedId(searchParams.thread);
  const threadId =
    parsedThread.kind === "valid"
      ? parsedThread.value
      : parsedThread.kind === "invalid"
        ? unknownThreadId
        : null;

  const workspace = started(loadRoleWorkspaceData(roleId));
  const sourcing = started(loadSourcingWorkspaceData(roleId, threadId));
  const activation = started(loadSourcingActivationData(roleId, threadId));
  const importStatus = started(loadLinkedInImportStatusData(roleId));

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Suspense fallback={<SourcingSkeleton />}>
        <SourcingSection
          activation={activation}
          importStatus={importStatus}
          roleId={roleId}
          sourcing={sourcing}
          workspace={workspace}
        />
      </Suspense>
    </div>
  );
}
