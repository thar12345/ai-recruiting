import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { loadCompanyBrainPanelData } from "@/features/company-brain/company-brain-data";
import {
  RoleOverviewScreen,
  type RoleOverviewModel,
} from "@/features/roles/components/role-overview-screen";
import { loadRoleBrainWorkspaceData } from "@/features/roles/role-brain/load-role-brain-workspace";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleOverviewPage(
  props: PageProps<"/roles/[roleId]">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadRoleWorkspaceData(roleId);
  const roleBrainState = await loadRoleBrainWorkspaceData(roleId);

  if (state.status === "not_found" || roleBrainState.status === "not_found") {
    notFound();
  }
  if (state.status === "unavailable") {
    throw new Error("Role overview data is unavailable.");
  }
  if (roleBrainState.status === "unavailable") {
    throw new Error("Role Brain data is unavailable.");
  }

  const companyBrainState = await loadCompanyBrainPanelData(
    state.view.companyId,
  );

  const model = Object.freeze({
    lifecycleStatus: state.view.status,
    setup: Object.freeze({
      brainStatus:
        roleBrainState.workspace.currentVersion === null
          ? "empty"
          : roleBrainState.workspace.latestApprovedVersionId ===
              roleBrainState.workspace.currentVersion.id
            ? "approved"
            : "draft",
      publishStatus: "blocked",
      transcriptStatus: "missing",
    }),
  }) satisfies RoleOverviewModel;

  return (
    <RoleOverviewScreen
      companyName={state.view.companyName}
      companySlug={state.view.companySlug}
      companyBrainAvailability={
        companyBrainState.status === "ready" &&
        companyBrainState.view.content.state !== "absent"
          ? "available"
          : "unavailable"
      }
      detailsAvailability="unavailable"
      model={model}
      readiness={state.view.readiness}
      setup={state.view.setup}
      roleId={state.view.roleId}
      roleBrainGenerationIdempotencyKey={randomUUID()}
      roleBrainDiffIdempotencyKey={randomUUID()}
      roleBrainReviewIdempotencyKey={randomUUID()}
      roleBrain={Object.freeze({
        currentVersion:
          roleBrainState.workspace.currentVersion === null
            ? null
            : Object.freeze({
                ...roleBrainState.workspace.currentVersion,
                createdAt:
                  roleBrainState.workspace.currentVersion.createdAt.toISOString(),
              }),
        generation:
          roleBrainState.workspace.generation === null
            ? null
            : Object.freeze({
                ...roleBrainState.workspace.generation,
                createdAt:
                  roleBrainState.workspace.generation.createdAt.toISOString(),
              }),
        latestApprovedVersionId:
          roleBrainState.workspace.latestApprovedVersionId,
        lockVersion: roleBrainState.workspace.lockVersion,
        seniorityBand: roleBrainState.seniorityBand,
        diff: Object.freeze({
          ...roleBrainState.diffWorkspace,
          latestChangeSet:
            roleBrainState.diffWorkspace.latestChangeSet === null
              ? null
              : Object.freeze({
                  ...roleBrainState.diffWorkspace.latestChangeSet,
                  createdAt:
                    roleBrainState.diffWorkspace.latestChangeSet.createdAt.toISOString(),
                }),
        }),
      })}
      transcriptPasteIdempotencyKey={randomUUID()}
      transcriptUploadIdempotencyKey={randomUUID()}
      transcripts={roleBrainState.workspace.transcripts.map((transcript) =>
        Object.freeze({
          capturedAt: transcript.capturedAt.toISOString(),
          kind: transcript.versionNumber === 1 ? "intake" : "weekly_sync",
          lineCount: transcript.lineCount,
          lines: transcript.lines,
          mediaType: transcript.mediaType,
          sourceKind: transcript.sourceKind,
          transcriptId: transcript.transcriptId,
          versionNumber: transcript.versionNumber,
        }),
      )}
    />
  );
}
