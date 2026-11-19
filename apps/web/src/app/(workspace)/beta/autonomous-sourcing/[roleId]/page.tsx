import { redirect } from "next/navigation";

import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingRolePage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]">,
) {
  await requireMember();
  const { roleId } = await props.params;

  redirect(`/beta/autonomous-sourcing/${roleId}/companies`);
}
