import { notFound } from "next/navigation";

import { loadAutonomousSourcingMetricsData } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-data";
import { parseAutonomousSourcingMetricsChoice } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-query";
import { AutonomousSourcingMetricsScreen } from "@/features/autonomous-sourcing/components/autonomous-sourcing-metrics-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingMetricsPage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]/metrics">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const choice = parseAutonomousSourcingMetricsChoice(await props.searchParams);
  const state = await loadAutonomousSourcingMetricsData(
    roleId,
    choice.window,
    choice.split,
  );

  if (state.status === "not_found") notFound();

  return (
    <AutonomousSourcingMetricsScreen
      choice={choice}
      path={`/beta/autonomous-sourcing/${roleId}/metrics`}
      state={state}
    />
  );
}
