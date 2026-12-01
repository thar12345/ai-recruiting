/**
 * PRO-784. Search hints for the persona writer: what a source outside the Role's own brief knows
 * about how people in this kind of Role are found. The writer works the same with or without them,
 * and a hint is a suggestion the writer may ignore, never a field and never a rule.
 *
 * The default port answers with no hints. A later adapter (a talent intelligence source) replaces
 * it in the worker's composition root; nothing else changes. A port that cannot answer says
 * `unavailable`, and the writer then runs with empty hints and reports it; a port that throws fails
 * the step before any paid call.
 */

export type AutonomousSourcingPersonaSearchHints = Readonly<{
  /** Other titles people in this Role carry on their profiles. */
  titleVariants: readonly string[];
  /** Company names that people in this Role often come from. */
  feederCompanies: readonly string[];
  /** The usual months a person spends in a role like this, or null when unknown. */
  usualMonthsInRole: number | null;
}>;

export type AutonomousSourcingPersonaSearchHintsQuery = Readonly<{
  roleId: string;
  runId: string;
}>;

export type AutonomousSourcingPersonaSearchHintsResult =
  | Readonly<{
      outcome: "loaded";
      hints: AutonomousSourcingPersonaSearchHints;
    }>
  | Readonly<{ outcome: "unavailable" }>;

export interface AutonomousSourcingPersonaSearchHintsPort {
  readonly loadAutonomousSourcingPersonaSearchHints: (
    query: AutonomousSourcingPersonaSearchHintsQuery,
  ) => Promise<AutonomousSourcingPersonaSearchHintsResult>;
}

export const emptyAutonomousSourcingPersonaSearchHints: AutonomousSourcingPersonaSearchHints =
  Object.freeze({
    feederCompanies: Object.freeze([]),
    titleVariants: Object.freeze([]),
    usualMonthsInRole: null,
  });

/** The default adapter: a Role with no outside knowledge. */
export const noAutonomousSourcingPersonaSearchHints: AutonomousSourcingPersonaSearchHintsPort =
  Object.freeze({
    loadAutonomousSourcingPersonaSearchHints: () =>
      Promise.resolve(
        Object.freeze({
          hints: emptyAutonomousSourcingPersonaSearchHints,
          outcome: "loaded" as const,
        }),
      ),
  });
