import { notFound } from "next/navigation";

import { loadAutonomousSourcingCompaniesData } from "@/features/autonomous-sourcing/autonomous-sourcing-companies-data";
import { AutonomousSourcingCompanyList } from "@/features/autonomous-sourcing/components/autonomous-sourcing-company-list";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingCompaniesPage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]/companies">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadAutonomousSourcingCompaniesData(roleId);

  if (state.status === "not_found") notFound();

  return <AutonomousSourcingCompanyList roleId={roleId} state={state} />;
}
