import { Suspense } from "react";
import { notFound } from "next/navigation";

import { readCurrentMemberChatPilot } from "@/features/chat/chat-pilot.server";
import {
  SourcingChatLanding,
  SourcingChatLandingSkeleton,
} from "@/features/roles/components/sourcing-chat-landing";
import { SourcingUnavailableCard } from "@/features/roles/components/sourcing/sourcing-unavailable-card";
import { loadRoleChatConversation } from "@/features/roles/role-chat-conversation-data";
import { toSourcingChatLandingView } from "@/features/roles/sourcing-chat-landing-view-model";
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
import { CalibrationSlot } from "@/features/roles/components/calibration/calibration-slot";
import { CalibrationRowSkeleton } from "@/features/roles/components/sourcing/sourcing-skeleton";
import {
  loadSourcingCalibrationData,
  type SourcingCalibrationData,
} from "@/features/roles/sourcing-calibration-data";
import {
  loadSourcingWorkspaceData,
  unknownThreadId,
  type SourcingWorkspaceData,
} from "@/features/roles/sourcing-data";
import {
  withSourcingActivation,
  withSourcingImports,
  type SourcingActivationView,
} from "@/features/roles/sourcing-view-model";
import {
  loadLinkedInImportsData,
  loadLinkedInImportStatusData,
  type LinkedInImportsData,
  type LinkedInImportStatusData,
} from "@/features/roles/linkedin-import-data";
import { toLinkedInImportDisplays } from "@/features/roles/linkedin-import-view-model";
import { parseScopedId } from "@/features/roles/scoped-id";
import { loadSourcingReviewActor } from "@/features/roles/sourcing-cards-data";
import { loadSourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";
import { requireMember } from "@/lib/auth/require-member";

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
  calibration: calibrationRead,
  importStatus: importStatusRead,
  imports: importsRead,
  roleId,
  sourcing: sourcingRead,
  workspace: workspaceRead,
}: {
  activation: Promise<SourcingActivationData>;
  calibration: Promise<SourcingCalibrationData>;
  importStatus: Promise<LinkedInImportStatusData>;
  imports: Promise<LinkedInImportsData | null>;
  roleId: string;
  sourcing: Promise<SourcingWorkspaceData>;
  workspace: Promise<RoleWorkspaceDataState>;
}) {
  const [workspace, loadedSourcing, importStatus, activation, imports] =
    await Promise.all([
      workspaceRead,
      sourcingRead,
      importStatusRead,
      activationRead,
      importsRead,
    ]);
  const importDisplays =
    imports?.status === "ready"
      ? toLinkedInImportDisplays(imports.imports)
      : [];
  const sourcing: SourcingWorkspaceData =
    loadedSourcing.status === "ready"
      ? Object.freeze({
          status: "ready",
          view: withSourcingImports(
            withSourcingActivation(
              loadedSourcing.view,
              toActivationView(activation),
            ),
            importDisplays,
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

  // The candidate cards of the chat's newest finished run and of its imports,
  // which depend on the workspace read above. An import is banded (it always
  // runs a checklist) and names no version of its own here: its labels are
  // read from the version its rows were evaluated against. Earlier searches
  // with candidates to decide load when the Member opens them. Nothing is read
  // when the chat has no cards.
  const view = sourcing.status === "ready" ? sourcing.view : null;
  const cardsRun = view?.cardsRun ?? null;
  // Only the newest import's cards are read here; an older import's are read
  // when the Member opens its group, as an earlier search's are, so a long
  // chat of imports does not cost a read of each on every refresh.
  const newestImportWithCards = (view?.imports ?? []).findLast(
    (entry) => entry.showsCards,
  );
  const importCardRuns =
    newestImportWithCards === undefined
      ? []
      : [
          {
            banded: true,
            runId: newestImportWithCards.runId,
            strategyVersionId: null,
          },
        ];
  const hasCards =
    view !== null &&
    (cardsRun !== null ||
      view.earlierCards.length > 0 ||
      importCardRuns.length > 0);
  const cardRuns = [
    ...(view === null || cardsRun === null
      ? []
      : [
          {
            banded: cardsRun.banded,
            runId: cardsRun.runId,
            strategyVersionId: cardsRun.strategyVersionId,
          },
        ]),
    ...importCardRuns,
  ];
  const [cards, actor] =
    view === null || !hasCards
      ? [{}, undefined]
      : await Promise.all([
          cardRuns.length === 0
            ? Promise.resolve({})
            : loadSourcingChatCardsData(roleId, view.threadId, cardRuns),
          loadSourcingReviewActor(),
        ]);

  return (
    <SourcingChatScreen
      actor={actor}
      asOfUtc={new Date().toISOString().slice(0, 10)}
      calibration={
        <Suspense fallback={<CalibrationRowSkeleton />}>
          <CalibrationSlot read={calibrationRead} roleId={roleId} />
        </Suspense>
      }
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
 * The Sourcing tab for a Member who gets the chat: where their chat about the
 * Role is, or a link that starts one, and Calibration. It starts none of the
 * old tab's reads.
 */
async function SourcingLandingSection({
  calibration,
  roleId,
}: {
  calibration: Promise<SourcingCalibrationData>;
  roleId: string;
}) {
  const [workspace, conversation] = await Promise.all([
    loadRoleWorkspaceData(roleId),
    loadRoleChatConversation(roleId),
  ]);
  if (workspace.status === "not_found" || conversation.status === "not_found") {
    notFound();
  }
  if (workspace.status === "unavailable") {
    throw new Error("Role workspace data is unavailable.");
  }

  return (
    <SourcingChatLanding
      calibration={
        <Suspense fallback={<CalibrationRowSkeleton />}>
          <CalibrationSlot read={calibration} roleId={roleId} />
        </Suspense>
      }
      view={toSourcingChatLandingView({
        archived: workspace.view.status === "archived",
        conversation,
        locked: workspace.view.readiness.tabGate.state === "locked",
        roleId,
      })}
    />
  );
}

const pageClassName =
  "flex min-w-0 flex-col gap-4 p-4 md:px-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto";

/**
 * The Role Sourcing tab. A Member who gets the chat sees the landing, a Member
 * who does not sees the old chat, and a pilot read that failed sees the
 * unavailable card, never the old composer.
 *
 * The old tab is one chat. `?thread=` names the chat to show (the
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
  const pilot = await readCurrentMemberChatPilot();
  if (pilot === "unavailable") {
    return (
      <div className={pageClassName} data-slot="role-sourcing-page">
        <SourcingUnavailableCard />
      </div>
    );
  }
  if (pilot === "enrolled") {
    return (
      <div className={pageClassName} data-slot="role-sourcing-page">
        <Suspense fallback={<SourcingChatLandingSkeleton />}>
          <SourcingLandingSection
            // Role-wide: the same samples whichever chat the Member has.
            calibration={started(loadSourcingCalibrationData(roleId, null))}
            roleId={roleId}
          />
        </Suspense>
      </div>
    );
  }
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
  // The chat's imports are read for the chat the workspace resolved, which the
  // URL may not name, so this starts as soon as that read answers and overlaps
  // the other reads. An unreadable list is read as none: the chat's own
  // transcript does not depend on it, and the next poll or reload corrects the
  // page.
  const imports = started(
    sourcing.then((read) =>
      read.status === "ready"
        ? loadLinkedInImportsData(roleId, read.view.threadId)
        : null,
    ),
  );
  // Role-wide: the same samples whichever chat is in view. Its own Suspense
  // boundary below keeps it from holding up the transcript.
  const calibration = started(loadSourcingCalibrationData(roleId, null));

  return (
    <div className={pageClassName} data-slot="role-sourcing-page">
      <Suspense fallback={<SourcingSkeleton />}>
        <SourcingSection
          activation={activation}
          calibration={calibration}
          importStatus={importStatus}
          imports={imports}
          roleId={roleId}
          sourcing={sourcing}
          workspace={workspace}
        />
      </Suspense>
    </div>
  );
}
