/**
 * How a candidacy entered the pipeline, as `app.candidacies.origin` stores it.
 * Every candidacy starts as `sourcing`; only the approval of an autonomously
 * sourced result writes `autonomous_sourcing`. The database CHECK holds the same
 * list as a literal, and a repository test keeps the two equal.
 */
export const candidacyOrigins = ["sourcing", "autonomous_sourcing"] as const;

export type CandidacyOrigin = (typeof candidacyOrigins)[number];

export function isCandidacyOrigin(value: unknown): value is CandidacyOrigin {
  return (
    typeof value === "string" &&
    (candidacyOrigins as readonly string[]).includes(value)
  );
}
