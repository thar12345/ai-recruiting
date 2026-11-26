import { notFound } from "next/navigation";

import { loadAutonomousSourcingReviewData } from "@/features/autonomous-sourcing/autonomous-sourcing-review-data";
import { AutonomousSourcingReviewScreen } from "@/features/autonomous-sourcing/components/autonomous-sourcing-review-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingReviewPage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadAutonomousSourcingReviewData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Autonomous sourcing review data is unavailable.");
  }

  return <AutonomousSourcingReviewScreen view={state.view} />;
}
