import { EmployerFactsSummary } from "./employer-facts-summary";
import { loadEmployerFactsSummaryData } from "./employer-facts-summary-data";

export async function EmployerFactsSummarySlot({
  roleId,
}: Readonly<{ roleId: string }>) {
  return (
    <EmployerFactsSummary view={await loadEmployerFactsSummaryData(roleId)} />
  );
}
