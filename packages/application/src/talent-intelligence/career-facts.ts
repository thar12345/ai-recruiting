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

/**
 * A claim looks at the next people after a cursor and names the ones who are due. `lastId` is where the next
 * claim starts and `scannedCount` how many people were looked at.
 */
export type ClaimPeopleForCareerFactsPortResult =
  | Readonly<{
      lastId: string;
      outcome: "claimed";
      people: readonly ClaimedCareerFactsPerson[];
      scannedCount: number;
    }>
  | Readonly<{
      lastId: string;
      outcome: "none_due";
      people: readonly [];
      scannedCount: number;
    }>
  | Readonly<{
      lastId: null;
      outcome: "done";
      people: readonly [];
      scannedCount: 0;
    }>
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
      lastId: string;
      outcome: Extract<CareerFactsRelinkOutcome, "relinked" | "unchanged">;
      relinkedCount: number;
      scannedCount: number;
    }>
  | Readonly<{
      lastId: null;
      outcome: "empty";
      relinkedCount: 0;
      scannedCount: 0;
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
      after: string | null;
      figuresAsOf: string;
      limit: number;
      ruleVersion: number;
      scanLimit: number;
    }>,
  ) => Promise<ClaimPeopleForCareerFactsPortResult>;
  writePersonCareerFacts: (
    command: WritePersonCareerFactsCommand,
  ) => Promise<WritePersonCareerFactsPortResult>;
  deletePersonCareerFacts: (
    personId: string,
  ) => Promise<Readonly<{ outcome: CareerFactsDeleteOutcome }>>;
  relinkPersonEmploymentStints: (
    command: Readonly<{ after: string | null; limit: number }>,
  ) => Promise<RelinkPersonEmploymentStintsPortResult>;
  readUnlinkedEmployerCounts: (
    command: Readonly<{ limit: number; minimumPeople: number }>,
  ) => Promise<readonly UnlinkedEmployerGroup[]>;
}

/** People named per claim, and people looked at per claim. */
export const personCareerFactsBatchSize = 100;
export const personCareerFactsScanLimit = 10_000;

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
  scanned: number;
  snapshotRedacted: number;
  staleSnapshot: number;
  unchanged: number;
  unreadable: number;
  written: number;
}>;

export type PersonCareerFactsBatchResult = Readonly<{
  counts: PersonCareerFactsBatchCounts;
  /**
   * Where the next batch starts: the last person this one looked at, an id. The cursor only moves forward,
   * so a person who keeps answering a refusal is met once and cannot keep a run going.
   */
  nextAfter: string | null;
  /** `continue`: more people may be left after the cursor. `done`: the claim found nobody. */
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
  scanned: 0,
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
 * One batch: looks at the next people after the cursor, then deletes or builds and writes each one due. A
 * claim reads at most `scanLimit` people and names at most `batchSize`, and the cursor it answers only moves
 * forward, so a run walks the table in bounded steps and always ends. A door that throws propagates, so the
 * step is retried from the cursor it was given and finds again whatever is still due.
 */
export async function runPersonCareerFactsBatch(
  dependencies: PersonCareerFactsBatchDependencies,
  input: Readonly<{
    after: string | null;
    batchSize?: number;
    scanLimit?: number;
  }>,
): Promise<PersonCareerFactsBatchResult> {
  const now = dependencies.now ?? (() => new Date());
  const figuresAsOf = careerFactsFiguresAsOf(now());
  const claim = await dependencies.doors.claimPeopleForCareerFacts({
    after: input.after,
    figuresAsOf,
    limit: input.batchSize ?? personCareerFactsBatchSize,
    ruleVersion: personCareerFactsRuleVersion,
    scanLimit: input.scanLimit ?? personCareerFactsScanLimit,
  });
  if (claim.outcome === "invalid_request") {
    throw new Error("The career facts claim was refused.");
  }
  if (claim.outcome === "done") {
    return Object.freeze({
      counts: emptyCounts,
      nextAfter: input.after,
      outcome: "done" as const,
    });
  }

  let counts: PersonCareerFactsBatchCounts = Object.freeze({
    ...emptyCounts,
    claimed: claim.people.length,
    scanned: claim.scannedCount,
  });
  for (const person of claim.people) {
    if (person.action === "delete") {
      const deleted = await dependencies.doors.deletePersonCareerFacts(
        person.personId,
      );
      counts = addTo(
        counts,
        deleted.outcome === "deleted"
          ? "deleted"
          : deleted.outcome === "kept"
            ? "kept"
            : "notFound",
      );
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
  }
  return Object.freeze({
    counts,
    nextAfter: claim.lastId,
    outcome: "continue" as const,
  });
}

export type PersonEmploymentStintRelinkResult = Readonly<{
  /** Where the next round starts, null when no candidate was left after the cursor. */
  lastId: string | null;
  /** `relinked`: some stint changed. `unchanged`: stints were looked at and none changed. `empty`: none was left. */
  outcome: "relinked" | "unchanged" | "empty";
  relinkedCount: number;
  scannedCount: number;
}>;

/**
 * One relink round: re-reads the identifiers for the next `limit` candidate stints after the cursor. The
 * round looks at no more than `limit` stints and its `lastId` is the cursor for the next one.
 */
export async function runPersonEmploymentStintRelink(
  dependencies: Readonly<{
    doors: Pick<PersonCareerFactsWorkerPort, "relinkPersonEmploymentStints">;
  }>,
  input: Readonly<{ after: string | null; limit: number }>,
): Promise<PersonEmploymentStintRelinkResult> {
  const result = await dependencies.doors.relinkPersonEmploymentStints({
    after: input.after,
    limit: input.limit,
  });
  if (result.outcome === "invalid_request") {
    throw new Error("The employment stint relink was refused.");
  }
  return Object.freeze({
    lastId: result.lastId,
    outcome: result.outcome,
    relinkedCount: result.relinkedCount,
    scannedCount: result.scannedCount,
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
