import type { V2ChatPartProps } from "../actions";
import { ComparisonTable } from "./comparison-table";
import { DifferentRolesCard } from "./different-roles-card";
import type { CandidateComparisonData } from "./schema";

export function CandidateComparisonPart({
  data,
}: V2ChatPartProps<CandidateComparisonData>) {
  return data.state === "compared" ? (
    <ComparisonTable data={data} />
  ) : (
    <DifferentRolesCard data={data} />
  );
}
