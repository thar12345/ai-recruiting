import { Suspense } from "react";
import { notFound } from "next/navigation";

import { loadCandidateStagesData } from "@/features/roles/candidate-stages-data";
import { CandidatesScreen } from "@/features/roles/components/candidates-screen";
import {
  CandidateStagesSection,
  CandidateStagesSkeleton,
} from "@/features/roles/components/candidate-stages-section";
import { parseScopedId } from "@/features/roles/scoped-id";
import { requireMember } from "@/lib/auth/require-member";

async function CandidateStages({ roleId }: { roleId: string }) {
  const data = await loadCandidateStagesData(roleId);
  if (data.status === "not_found") notFound();
  return <CandidateStagesSection roleId={roleId} data={data} />;
}

export default async function RoleCandidatesPage(
  props: PageProps<"/roles/[roleId]/candidates">,
) {
  await requireMember();
  const parsedRole = parseScopedId((await props.params).roleId);
  if (parsedRole.kind !== "valid") notFound();

  return (
    <CandidatesScreen
      stagesSection={
        <Suspense fallback={<CandidateStagesSkeleton />}>
          <CandidateStages roleId={parsedRole.value} />
        </Suspense>
      }
    />
  );
}
