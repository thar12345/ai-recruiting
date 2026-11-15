import { Suspense } from "react";
import { notFound } from "next/navigation";

import { readCurrentMemberChatPilot } from "@/features/chat/chat-pilot.server";
import { CalibrationRowSkeleton } from "@/features/roles/components/calibration/calibration-row-skeleton";
import { CalibrationSlot } from "@/features/roles/components/calibration/calibration-slot";
import {
  SourcingChatLanding,
  SourcingChatLandingSkeleton,
} from "@/features/roles/components/sourcing-chat-landing";
import { SourcingUnavailableCard } from "@/features/roles/components/sourcing-unavailable-card";
import { loadRoleChatConversation } from "@/features/roles/role-chat-conversation-data";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { loadSourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";
import { toSourcingChatLandingView } from "@/features/roles/sourcing-chat-landing-view-model";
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

async function SourcingLandingSection({
  calibration,
  roleId,
}: {
  calibration: Promise<Awaited<ReturnType<typeof loadSourcingCalibrationData>>>;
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
        roleId,
      })}
    />
  );
}

const pageClassName =
  "flex min-w-0 flex-col gap-4 p-4 md:px-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto";

/**
 * The Role Sourcing tab. A Member who gets the chat sees where their chat about
 * the Role is, or a link that starts one, and Calibration. Any other Member, and
 * a chat state that cannot be read, sees the unavailable card: sourcing happens
 * in the chat, and the tab holds no composer of its own.
 */
export default async function RoleSourcingPage(
  props: PageProps<"/roles/[roleId]/sourcing">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const pilot = await readCurrentMemberChatPilot();
  if (pilot !== "enrolled") {
    return (
      <div className={pageClassName} data-slot="role-sourcing-page">
        <SourcingUnavailableCard />
      </div>
    );
  }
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
