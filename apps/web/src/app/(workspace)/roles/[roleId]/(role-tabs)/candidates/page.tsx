import { Suspense } from "react";
import { notFound } from "next/navigation";

import type { CandidatePipelineState } from "@provena/domain";

import { loadRoleMeetingBookingsData } from "@/features/booking-sync/booking-sync-data";
import { parseCandidateSelection } from "@/features/roles/candidate-detail-view-model";
import { loadCandidateStagesData } from "@/features/roles/candidate-stages-data";
import {
  CandidatesScreen,
  CandidatesTableSkeleton,
} from "@/features/roles/components/candidates-screen";
import { CandidatesTable } from "@/features/roles/components/candidates-table";
import {
  CandidateStagesSection,
  CandidateStagesSkeleton,
} from "@/features/roles/components/candidate-stages-section";
import { loadRoleCandidatesData } from "@/features/roles/role-candidates-data";
import {
  parseCandidatesPage,
  parseCandidatesStateFilter,
} from "@/features/roles/role-candidates-view-model";
import { parseScopedId } from "@/features/roles/scoped-id";
import { requireMember } from "@/lib/auth/require-member";

async function CandidateStages({ roleId }: { roleId: string }) {
  const [data, bookings] = await Promise.all([
    loadCandidateStagesData(roleId),
    loadRoleMeetingBookingsData(roleId),
  ]);
  if (data.status === "not_found") notFound();
  return (
    <CandidateStagesSection
      roleId={roleId}
      data={data}
      bookings={bookings.status === "ready" ? bookings.byCandidacy : {}}
    />
  );
}

async function RoleCandidates({
  candidacyId,
  page,
  roleId,
  state,
}: {
  candidacyId: string | null;
  page: number;
  roleId: string;
  state: CandidatePipelineState | null;
}) {
  const data = await loadRoleCandidatesData(roleId, state, page);
  if (data.status === "not_found") notFound();
  return (
    <CandidatesTable
      data={data}
      initialCandidacyId={candidacyId}
      roleId={roleId}
    />
  );
}

/**
 * The progress card and the pipeline table are two loaders in two Suspense
 * boundaries, so a read that fails takes down one card rather than the tab.
 * The filter and the page live in the address (`state`, `candidatesPage`), and
 * so does the candidate whose details are open (`candidate`), which the table
 * opens on first paint and the detail route then reads on demand.
 */
export default async function RoleCandidatesPage(
  props: PageProps<"/roles/[roleId]/candidates">,
) {
  await requireMember();
  const parsedRole = parseScopedId((await props.params).roleId);
  if (parsedRole.kind !== "valid") notFound();
  const searchParams = await props.searchParams;

  return (
    <CandidatesScreen
      stagesSection={
        <Suspense fallback={<CandidateStagesSkeleton />}>
          <CandidateStages roleId={parsedRole.value} />
        </Suspense>
      }
      table={
        <Suspense fallback={<CandidatesTableSkeleton />}>
          <RoleCandidates
            candidacyId={parseCandidateSelection(searchParams.candidate)}
            page={parseCandidatesPage(searchParams.candidatesPage)}
            roleId={parsedRole.value}
            state={parseCandidatesStateFilter(searchParams.state)}
          />
        </Suspense>
      }
    />
  );
}
