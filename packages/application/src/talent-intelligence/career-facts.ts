/**
 * Career facts: the worker's loop over the people whose stored work history is not yet a set of dated
 * stints, or no longer agrees with their state. The database names who is due (the claim is a predicate,
 * not a queue), the domain builds the facts from the history the claim sends, and the database writes them
 * whole. A run that stops and is retried simply claims what is still due.
 *
 * What passes through here is ids, codes and counts, and the history of the claimed people, which the claim
 * projects to a job's employer, title and dates only. A step's result carries ids and counts and nothing
 * else.
 */

import {
  buildPersonCareerFacts,
  careerFactsFiguresAsOf,
  personCareerFactsRuleVersion,
  unreadablePersonCareerFacts,
  type CareerFactsClaimReason,
  type CareerFactsDeleteOutcome,
  type CareerFactsProvider,
  type CareerFactsRelinkOutcome,
  type CareerFactsWriteOutcome,
  type CareerHistoryInput,
  type PersonCareerFactsDraft,
} from "@provena/domain";

/** A person whose facts must be deleted: merged, or without a usable current snapshot. */
export type ClaimedCareerFactsDelete = Readonly<{
  action: "delete";
  personId: string;
  reason: Extract<CareerFactsClaimReason, "merged" | "snapshot_unusable">;
}>;

/**
 * A person whose facts must be built from their current snapshot. `history` is null when the history the
 * claim sent could not be read, and the person is then stored as unreadable.
 */
export type ClaimedCareerFactsBuild = Readonly<{
  action: "build";
  history: CareerHistoryInput | null;
  personId: string;
  profileSnapshotId: string;
  reason: Exclude<CareerFactsClaimReason, "merged" | "snapshot_unusable">;
}>;

export type ClaimedCareerFactsPerson =
  ClaimedCareerFactsBuild | ClaimedCareerFactsDelete;

export type ClaimPeopleForCareerFactsPortResult =
  | Readonly<{
      outcome: "claimed";
      people: readonly ClaimedCareerFactsPerson[];
    }>
  | Readonly<{ outcome: "empty"; people: readonly [] }>
  | Readonly<{ outcome: "invalid_request" }>;

export type WritePersonCareerFactsCommand = Readonly<{
  facts: PersonCareerFactsDraft;
  figuresAsOf: string;
  personId: string;
  profileSnapshotId: string;
  ruleVersion: number;
}>;

export type WritePersonCareerFactsPortResult = Readonly<{
  linkedCount: number | null;
  outcome: CareerFactsWriteOutcome;
  stintCount: number | null;
}>;

export type RelinkPersonEmploymentStintsPortResult =
  | Readonly<{
      outcome: Extract<CareerFactsRelinkOutcome, "relinked" | "empty">;
      relinkedCount: number;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

/** An employer that people list and no tracked company holds. No person is named. */
export type UnlinkedEmployerGroup = Readonly<{
  employerDomain: string | null;
  employerKey: string;
  employerName: string | null;
  hasConflict: boolean;
  personCount: number;
  provider: CareerFactsProvider | null;
  providerCompanyId: string | null;
}>;

/** What the worker runtime calls. */
export interface PersonCareerFactsWorkerPort {
  claimPeopleForCareerFacts: (
    command: Readonly<{
      excludedPersonIds: readonly string[];
      figuresAsOf: string;
      limit: number;
      ruleVersion: number;
    }>,
  ) => Promise<ClaimPeopleForCareerFactsPortResult>;
  writePersonCareerFacts: (
    command: WritePersonCareerFactsCommand,
  ) => Promise<WritePersonCareerFactsPortResult>;
  deletePersonCareerFacts: (
    personId: string,
  ) => Promise<Readonly<{ outcome: CareerFactsDeleteOutcome }>>;
  relinkPersonEmploymentStints: (
    command: Readonly<{ limit: number }>,
  ) => Promise<RelinkPersonEmploymentStintsPortResult>;
  readUnlinkedEmployerCounts: (
    command: Readonly<{ limit: number; minimumPeople: number }>,
  ) => Promise<readonly UnlinkedEmployerGroup[]>;
}

export const personCareerFactsBatchSize = 100;

export type PersonCareerFactsBatchDependencies = Readonly<{
  doors: Pick<
    PersonCareerFactsWorkerPort,
    | "claimPeopleForCareerFacts"
    | "deletePersonCareerFacts"
    | "writePersonCareerFacts"
  >;
  now?: () => Date;
}>;

export type PersonCareerFactsBatchCounts = Readonly<{
  claimed: number;
  deleted: number;
  invalidRequest: number;
  kept: number;
  merged: number;
  notFound: number;
  olderRule: number;
  snapshotRedacted: number;
  staleSnapshot: number;
  unchanged: number;
  unreadable: number;
  written: number;
}>;

export type PersonCareerFactsBatchResult = Readonly<{
  counts: PersonCareerFactsBatchCounts;
  /**
   * The people this run has met and will not meet again, ids only: leave them out of the next claim so
   * that a person who keeps answering a refusal cannot keep a run going.
   */
  excludedPersonIds: readonly string[];
  /** `continue`: more people may be due. `done`: the claim found nobody. */
  outcome: "continue" | "done";
}>;

const emptyCounts: PersonCareerFactsBatchCounts = Object.freeze({
  claimed: 0,
  deleted: 0,
  invalidRequest: 0,
  kept: 0,
  merged: 0,
  notFound: 0,
  olderRule: 0,
  snapshotRedacted: 0,
  staleSnapshot: 0,
  unchanged: 0,
  unreadable: 0,
  written: 0,
});

function addTo(
  counts: PersonCareerFactsBatchCounts,
  key: keyof PersonCareerFactsBatchCounts,
): PersonCareerFactsBatchCounts {
  return Object.freeze({ ...counts, [key]: counts[key] + 1 });
}

const writeOutcomeCounts = Object.freeze({
  invalid_request: "invalidRequest",
  merged: "merged",
  not_found: "notFound",
  older_rule: "olderRule",
  snapshot_redacted: "snapshotRedacted",
  stale_snapshot: "staleSnapshot",
  unchanged: "unchanged",
  written: "written",
} as const satisfies Record<
  CareerFactsWriteOutcome,
  keyof PersonCareerFactsBatchCounts
>);

/**
 * One batch: claims up to `batchSize` people, then deletes or builds and writes each. A door that throws
 * propagates, so the step is retried and claims again what is still due. Every outcome but a write that
 * landed or a delete is counted and its person excluded from the next claim, so a run always ends.
 */
export async function runPersonCareerFactsBatch(
  dependencies: PersonCareerFactsBatchDependencies,
  input: Readonly<{
    batchSize?: number;
    excludedPersonIds: readonly string[];
  }>,
): Promise<PersonCareerFactsBatchResult> {
  const now = dependencies.now ?? (() => new Date());
  const figuresAsOf = careerFactsFiguresAsOf(now());
  const claim = await dependencies.doors.claimPeopleForCareerFacts({
    excludedPersonIds: input.excludedPersonIds,
    figuresAsOf,
    limit: input.batchSize ?? personCareerFactsBatchSize,
    ruleVersion: personCareerFactsRuleVersion,
  });
  if (claim.outcome === "invalid_request") {
    throw new Error("The career facts claim was refused.");
  }
  if (claim.outcome === "empty") {
    return Object.freeze({
      counts: emptyCounts,
      excludedPersonIds: input.excludedPersonIds,
      outcome: "done" as const,
    });
  }

  let counts: PersonCareerFactsBatchCounts = Object.freeze({
    ...emptyCounts,
    claimed: claim.people.length,
  });
  const excluded = new Set(input.excludedPersonIds);
  for (const person of claim.people) {
    if (person.action === "delete") {
      const deleted = await dependencies.doors.deletePersonCareerFacts(
        person.personId,
      );
      if (deleted.outcome === "deleted") {
        counts = addTo(counts, "deleted");
      } else {
        excluded.add(person.personId);
        counts = addTo(
          counts,
          deleted.outcome === "kept" ? "kept" : "notFound",
        );
      }
      continue;
    }
    const facts =
      person.history === null
        ? unreadablePersonCareerFacts()
        : buildPersonCareerFacts(person.history, figuresAsOf);
    const written = await dependencies.doors.writePersonCareerFacts({
      facts,
      figuresAsOf,
      personId: person.personId,
      profileSnapshotId: person.profileSnapshotId,
      ruleVersion: personCareerFactsRuleVersion,
    });
    counts = addTo(counts, writeOutcomeCounts[written.outcome]);
    if (written.outcome === "written" || written.outcome === "unchanged") {
      if (facts.buildStatus === "unreadable") {
        counts = addTo(counts, "unreadable");
      }
    }
    if (written.outcome !== "written") excluded.add(person.personId);
  }
  return Object.freeze({
    counts,
    excludedPersonIds: Object.freeze([...excluded]),
    outcome: "continue" as const,
  });
}

export type PersonEmploymentStintRelinkResult = Readonly<{
  outcome: "relinked" | "empty";
  relinkedCount: number;
}>;

/** One relink round: re-reads the identifiers for the stints whose link would change. */
export async function runPersonEmploymentStintRelink(
  dependencies: Readonly<{
    doors: Pick<PersonCareerFactsWorkerPort, "relinkPersonEmploymentStints">;
  }>,
  input: Readonly<{ limit: number }>,
): Promise<PersonEmploymentStintRelinkResult> {
  const result = await dependencies.doors.relinkPersonEmploymentStints({
    limit: input.limit,
  });
  if (result.outcome === "invalid_request") {
    throw new Error("The employment stint relink was refused.");
  }
  return Object.freeze({
    outcome: result.outcome,
    relinkedCount: result.relinkedCount,
  });
}

export type UnlinkedEmployerSummary = Readonly<{
  conflictGroups: number;
  groups: number;
  topGroupPeople: number;
}>;

/** How many employers at least `minimumPeople` people list that no tracked company holds: counts only. */
export async function summarizeUnlinkedEmployers(
  dependencies: Readonly<{
    doors: Pick<PersonCareerFactsWorkerPort, "readUnlinkedEmployerCounts">;
  }>,
  input: Readonly<{ limit: number; minimumPeople: number }>,
): Promise<UnlinkedEmployerSummary> {
  const groups = await dependencies.doors.readUnlinkedEmployerCounts({
    limit: input.limit,
    minimumPeople: input.minimumPeople,
  });
  return Object.freeze({
    conflictGroups: groups.filter((group) => group.hasConflict).length,
    groups: groups.length,
    topGroupPeople: groups.reduce(
      (most, group) => Math.max(most, group.personCount),
      0,
    ),
  });
}
