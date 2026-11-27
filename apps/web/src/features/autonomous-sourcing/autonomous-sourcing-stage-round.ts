import { autonomousSourcingStageRoundOrder } from "@provena/domain";

/**
 * The catalog key that names a funding round: the token itself when it has a place in the
 * order the stage rule compares, and `other` for a grant, an IPO or any round without one.
 */
export function stageRoundKeyOf(
  round: string,
): (typeof autonomousSourcingStageRoundOrder)[number] | "other" {
  return (
    autonomousSourcingStageRoundOrder.find((known) => known === round) ??
    "other"
  );
}
