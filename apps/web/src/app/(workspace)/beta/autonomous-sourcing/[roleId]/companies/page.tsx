import { notFound } from "next/navigation";

import { loadAutonomousSourcingRoleData } from "@/features/autonomous-sourcing/autonomous-sourcing-role-data";
import { AutonomousSourcingCompanyList } from "@/features/autonomous-sourcing/components/autonomous-sourcing-company-list";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingCompaniesPage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]/companies">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadAutonomousSourcingRoleData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Autonomous sourcing Role data is unavailable.");
  }

  return <AutonomousSourcingCompanyList companies={state.view.companies} />;
}
