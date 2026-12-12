import {
  loadClientLinkedInSetupData,
  clientLinkedInConnectionAvailable,
} from "@/features/outreach/client-linkedin-data";
import { ClientLinkedInSetupCard } from "@/features/outreach/components/client-linkedin-setup-card";
import {
  LinkedInEnrollmentControlStates,
  LinkedInRoleControls,
} from "@/features/outreach/components/linkedin-controls";
import { loadLinkedInControlData } from "@/features/outreach/linkedin-control-data";
import {
  linkedInActivationContext,
  linkedInEnrollmentControlItems,
  type LinkedInControlExecutionItem,
} from "@/features/outreach/linkedin-control-view";
import { loadLinkedInSequenceData } from "@/features/outreach/linkedin-sequence-data";
import { loadClientMailboxesData } from "@/features/outreach/client-mailbox-data";
import { loadCampaignSequenceData } from "@/features/outreach/sequence-data";
import { loadCampaignSendingStateData } from "@/features/outreach/campaign-sending-state-data";
import { statusReadbackLapseMilliseconds } from "@/features/outreach/campaign-sending-state-view-model";
import { loadRoleMailboxHealthData } from "@/features/outreach/mailbox-health-data";
import { loadOutreachSendingData } from "@/features/outreach/sending-setup-data";
import { campaignReleaseRuntimeAvailable } from "@/features/outreach/campaign-runtime-availability.server";
import { OutreachScreen } from "@/features/roles/components/outreach-screen";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { triageHref } from "@/features/triage/triage-search-params";
import { requireMember } from "@/lib/auth/require-member";
import { notFound } from "next/navigation";
import { z } from "zod";
import { loadRoleLinkedInIncidentData } from "@/features/companies/company-linkedin-incident-data";
import {
  LinkedInSenderIncidentProvider,
  type LinkedInSenderIncidentLink,
} from "@/features/outreach/components/linkedin-members-summary";

async function MembersSection({
  roleId,
  page,
  gate,
  refreshSending,
  sendingLapseMilliseconds,
  triageUnmatchedHref,
  linkedinControlItems,
  senderIncident,
}: {
  roleId: string;
  page: number;
  gate: MembersGate;
  refreshSending: boolean;
  sendingLapseMilliseconds: number | null;
  triageUnmatchedHref: Route | null;
  linkedinControlItems: readonly LinkedInControlExecutionItem[];
  senderIncident: LinkedInSenderIncidentLink | null;
}) {
  return (
    <LinkedInSenderIncidentProvider incident={senderIncident}>
      <LinkedInEnrollmentControlStates items={linkedinControlItems}>
        <MembersCard
          data={await loadMembersData(roleId, page)}
          gate={gate}
          refreshSending={refreshSending}
          sendingLapseMilliseconds={sendingLapseMilliseconds}
          triageUnmatchedHref={triageUnmatchedHref}
        />
      </LinkedInEnrollmentControlStates>
    </LinkedInSenderIncidentProvider>
  );
}

/**
 * PRD V1-SCR-10. One route renders all five Outreach states; which one appears
 * is decided by the data this page loads, never by a different page.
 *
 * The sending half and the sequence half are two loaders and two unions, so a
 * read that fails takes down one card rather than the tab.
 *
 * The Role's own identity is a third read rather than a third union: the
 * preview resolves `{role_title}` and `{company_name}` against it, and this
 * route's layout already refuses to render without it, so failing the same way
 * here adds no state a CPL can reach.
 */
export default async function RoleOutreachPage(
  props: PageProps<"/roles/[roleId]/outreach">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const [sending, sequence, workspace, campaignSending, mailboxHealth] =
    await Promise.all([
      loadOutreachSendingData(roleId),
      loadCampaignSequenceData(roleId),
      loadRoleWorkspaceData(roleId),
      loadCampaignSendingStateData(roleId),
      loadRoleMailboxHealthData(roleId),
    ]);

  if (workspace.status === "not_found") notFound();
  if (workspace.status === "unavailable") {
    throw new Error("Role workspace data is unavailable.");
  }

  const archivedProviderState =
    workspace.view.status === "archived" &&
    campaignSending.status === "ready" &&
    campaignSending.view.providerCampaigns.length > 0
      ? campaignSending.view.aggregateState
      : null;
  // A confirmed archived stop lapses once its oldest Instantly read is an hour
  // old, so the open page re-checks it then, and at recovery's cadence.
  const sendingLapseMilliseconds =
    archivedProviderState === "stopped" && campaignSending.status === "ready"
      ? statusReadbackLapseMilliseconds(campaignSending.view)
      : null;
  const refreshSending =
    workspace.view.status === "archived"
      ? archivedProviderState !== null && archivedProviderState !== "stopped"
      : sending.status !== "ready" &&
        ((campaignSending.status === "ready" &&
          campaignSending.view.campaignStatus?.kind === "known" &&
          ["launched", "paused"].includes(
            campaignSending.view.campaignStatus.value,
          )) ||
          (sequence.status === "ready" &&
            ["live", "paused_for_editing"].includes(
              sequence.view.summaryLine.kind,
            )));

  const [
    linkedin,
    linkedinControls,
    linkedinSetup,
    clientMailboxes,
    linkedinIncident,
  ] = await Promise.all([
    loadLinkedInSequenceData(roleId),
    loadLinkedInControlData(roleId),
    loadClientLinkedInSetupData(workspace.view.companyId, roleId),
    loadClientMailboxesData({ companyId: workspace.view.companyId, roleId }),
    loadRoleLinkedInIncidentData(roleId),
  ]);
  // A Task or incident link names the sender to reconnect; anything that is
  // not a single UUID is ignored rather than trusted.
  const reconnect = z.uuid().safeParse(searchParams.linkedinReconnect);

  return (
    <OutreachScreen
      campaignControlsRuntimeAvailable={campaignReleaseRuntimeAvailable()}
      roleId={roleId}
      linkedin={linkedin}
      initialChannel={reconnect.success ? "linkedin" : "email"}
      linkedinControls={
        <LinkedInRoleControls
          roleId={roleId}
          data={linkedinControls}
          activation={linkedInActivationContext(linkedin)}
        />
      }
      linkedinSetup={
        <ClientLinkedInSetupCard
          companyId={workspace.view.companyId}
          roleId={roleId}
          data={linkedinSetup}
          available={clientLinkedInConnectionAvailable()}
          reconnectSenderAccountId={reconnect.success ? reconnect.data : null}
          incidentSenderAccountId={
            linkedinIncident.status === "ready"
              ? (linkedinIncident.incident?.senderAccountId ?? null)
              : null
          }
        />
      }
      companyName={workspace.view.companyName}
      companySlug={workspace.view.companySlug}
      roleStatus={workspace.view.status}
      roleTitle={workspace.view.title}
      sequence={sequence}
      sending={sending}
      campaignSending={campaignSending}
      mailboxHealth={mailboxHealth}
      clientMailboxes={clientMailboxes}
      members={
        <Suspense fallback={<MembersSkeleton />}>
          <MembersSection
            roleId={roleId}
            page={parseMembersPage(searchParams.membersPage)}
            gate={toMembersGate(sequence)}
            refreshSending={refreshSending}
            sendingLapseMilliseconds={sendingLapseMilliseconds}
            linkedinControlItems={linkedInEnrollmentControlItems(
              linkedinControls,
            )}
            senderIncident={
              linkedinIncident.status === "ready" &&
              linkedinIncident.incident !== null
                ? {
                    roleId,
                    senderAccountId: linkedinIncident.incident.senderAccountId,
                    senderFullName: linkedinIncident.incident.senderFullName,
                  }
                : null
            }
            triageUnmatchedHref={
              triageInboxEnabled()
                ? triageHref({
                    companyId: workspace.view.companyId,
                    roleId: workspace.view.roleId,
                    // An unmatched reply can come from a Role the Member is
                    // not assigned, so the link asks for every Role.
                    scope: "all_roles",
                    tab: "unmatched",
                  })
                : null
            }
          />
        </Suspense>
      }
    />
  );
}
import type { Route } from "next";
import { Suspense } from "react";

import {
  MembersCard,
  MembersSkeleton,
} from "@/features/outreach/components/members-card";
import { loadMembersData } from "@/features/outreach/members-data";
import {
  parseMembersPage,
  toMembersGate,
  type MembersGate,
} from "@/features/outreach/members-view-model";
