import type {
  AutonomousSourcingBrief,
  AutonomousSourcingPersonaRunBeginOutcome,
  AutonomousSourcingPersonaRunCompleteOutcome,
  AutonomousSourcingPersonaRunFailOutcome,
  AutonomousSourcingPersonaRunFailureReason,
  AutonomousSourcingPersonaRunStatus,
  AutonomousSourcingPersonaRunTrigger,
  AutonomousSourcingRolePersonaEducationLevel,
  AutonomousSourcingRolePersonaLoadOutcome,
  AutonomousSourcingRolePersonaSpec,
  AutonomousSourcingRolePersonaVersionOrigin,
} from "@provena/domain";
import { autonomousSourcingPersonaRunTriggers } from "@provena/domain";

import type { AutonomousSourcingActor } from "../autonomous-sourcing.ts";
import { isUuid } from "../agent-conversation.ts";

/**
 * The Role persona store as the application sees it. A Role in the `role_personas` mode has personas,
 * each a kind of person searched across companies; a persona is never edited, a new version replaces
 * it, and a persona-writing run opens, then completes with every version at once or fails. Nothing
 * here writes a persona's text: the writer builds the answer, the domain checks it, and the store
 * keeps it. The label and rationale are model text and travel only through these commands and the
 * web read, never through an event or a log.
 */

/** A company a version names, by the name of its target company. */
export type AutonomousSourcingRolePersonaCompanyView = Readonly<{
  targetCompanyId: string;
  name: string;
  /** True when a Member has removed the company or excluded it since the version was written. */
  skipped: boolean;
}>;

/** What a persona's results have earned so far. */
export type AutonomousSourcingRolePersonaNumbers = Readonly<{
  found: number;
  codePassed: number;
  strong: number;
  maybe: number;
  no: number;
  approved: number;
  rejected: number;
}>;

/** One active persona with its newest version in plain fields, as the web read returns it. */
export type AutonomousSourcingRolePersonaView = Readonly<{
  personaId: string;
  lockVersion: bigint;
  label: string;
  rationale: string;
  titles: readonly string[];
  employment: AutonomousSourcingRolePersonaSpec["employment"];
  locations: readonly string[];
  experienceYearsMin: number;
  experienceYearsMax: number | null;
  minTenureMonths: number;
  educationLevel: AutonomousSourcingRolePersonaEducationLevel;
  sourceCompanies: readonly AutonomousSourcingRolePersonaCompanyView[];
  pastEmployers: readonly AutonomousSourcingRolePersonaCompanyView[];
  origin: AutonomousSourcingRolePersonaVersionOrigin;
  versionNumber: number;
  versionCount: number;
  versionCreatedAt: Date;
  held: boolean;
  heldAt: Date | null;
  numbers: AutonomousSourcingRolePersonaNumbers;
}>;

export type AutonomousSourcingPersonaRunSummary = Readonly<{
  runId: string;
  trigger: AutonomousSourcingPersonaRunTrigger;
  status: AutonomousSourcingPersonaRunStatus;
  failureReason: AutonomousSourcingPersonaRunFailureReason | null;
  personasWritten: number;
  personasKept: number;
  personasRetired: number;
  createdAt: Date;
  completedAt: Date | null;
}>;

export type AutonomousSourcingRolePersonasResult =
  | Readonly<{
      outcome: "loaded";
      personas: readonly AutonomousSourcingRolePersonaView[];
      /** The newest run of the Role, whatever its status; null when it has had none. */
      latestRun: AutonomousSourcingPersonaRunSummary | null;
      /** The offered companies no persona covered when the newest completed run ended. */
      uncoveredCompanies: ReadonlyArray<
        Readonly<{ targetCompanyId: string; name: string }>
      >;
    }>
  | Readonly<{
      outcome: Exclude<AutonomousSourcingRolePersonaLoadOutcome, "loaded">;
    }>;

export type AutonomousSourcingPersonaRunInputs = Readonly<{
  runId: string;
  roleId: string;
  trigger: AutonomousSourcingPersonaRunTrigger;
  cycleId: string | null;
  briefId: string;
  /** The brief snapshot the run pinned, as stored. */
  brief: AutonomousSourcingBrief;
  learningsVersionId: string | null;
  /** The lessons of the pinned version, numbered `l1`, `l2` in order. */
  lessons: ReadonlyArray<
    Readonly<{ ref: string; text: string; origin: "agent" | "human" }>
  >;
  limits: Readonly<{
    personasMax: number;
    sourceCompaniesMax: number;
    companyPool: number;
  }>;
  /** The first `companyPool` offered target companies, in target order. */
  targetCompanies: ReadonlyArray<
    Readonly<{
      targetCompanyId: string;
      name: string;
      domain: string | null;
      providerCompanyId: string | null;
      listPosition: number;
      sources: ReadonlyArray<Readonly<{ sourceGroup: string; reason: string }>>;
    }>
  >;
  /** The Role's active personas at their newest version. */
  personas: ReadonlyArray<
    Readonly<{
      personaId: string;
      held: boolean;
      versionId: string;
      versionNumber: number;
      label: string;
      rationale: string;
      spec: AutonomousSourcingRolePersonaSpec;
      numbers: AutonomousSourcingRolePersonaNumbers;
    }>
  >;
  /** Offered companies the latest completed run left uncovered and that are still offered. */
  previousUncovered: readonly string[];
}>;

export type BeginAutonomousSourcingPersonaRunCommand = Readonly<{
  roleId: string;
  /** A repeat of the same request returns the same run. */
  requestKey: string;
  trigger: AutonomousSourcingPersonaRunTrigger;
  cycleId: string | null;
  briefId: string;
  /** Present exactly when the trigger is `member_request`. */
  requestedByMemberId: string | null;
  correlationId: string;
}>;

export type BeginAutonomousSourcingPersonaRunResult =
  | Readonly<{
      outcome: "opened" | "replayed";
      runId: string;
      inputs: AutonomousSourcingPersonaRunInputs;
    }>
  | Readonly<{ outcome: "run_open" | "ended"; runId: string }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaRunBeginOutcome,
        "opened" | "replayed" | "run_open" | "ended"
      >;
    }>;

export type AutonomousSourcingPersonaWrite = Readonly<{
  /** An active persona of the Role to give a new version, or null for a new persona. */
  personaId: string | null;
  label: string;
  rationale: string;
  spec: AutonomousSourcingRolePersonaSpec;
}>;

export type CompleteAutonomousSourcingPersonaRunCommand = Readonly<{
  runId: string;
  /** The succeeded AI run whose manifest names the run. */
  aiRunId: string;
  writes: readonly AutonomousSourcingPersonaWrite[];
  retiredPersonaIds: readonly string[];
  uncoveredTargetCompanyIds: readonly string[];
  correlationId: string;
}>;

export type CompleteAutonomousSourcingPersonaRunResult =
  | Readonly<{
      outcome: "completed" | "replayed";
      personasWritten: number;
      personasKept: number;
      personasRetired: number;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaRunCompleteOutcome,
        "completed" | "replayed"
      >;
    }>;

export type FailAutonomousSourcingPersonaRunCommand = Readonly<{
  runId: string;
  failureReason: AutonomousSourcingPersonaRunFailureReason;
  correlationId: string;
}>;

export type FailAutonomousSourcingPersonaRunResult = Readonly<{
  outcome: AutonomousSourcingPersonaRunFailOutcome;
}>;

export interface AutonomousSourcingRolePersonaReadPort {
  /**
   * Reads a Role's active personas for the web. A Role that is not in the `role_personas` mode loads
   * an empty list. It locks nothing and writes nothing.
   */
  loadAutonomousSourcingRolePersonas: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<AutonomousSourcingRolePersonasResult>;
}

export interface AutonomousSourcingPersonaRunWorkerPort {
  /**
   * Opens a persona-writing run for a Role in the `role_personas` mode and returns what the writer
   * needs. One run per Role is open at a time. It checks the Role and its mode only: the writer's
   * attempt doors check the switch, the pauses, the prompt and the caps before any paid call.
   */
  beginAutonomousSourcingPersonaRun: (
    command: BeginAutonomousSourcingPersonaRunCommand,
  ) => Promise<BeginAutonomousSourcingPersonaRunResult>;
  /**
   * Writes the answer of a succeeded AI run: every version, company row, retirement and uncovered
   * row, or nothing. Every refusal is decided before the first write.
   */
  completeAutonomousSourcingPersonaRun: (
    command: CompleteAutonomousSourcingPersonaRunCommand,
  ) => Promise<CompleteAutonomousSourcingPersonaRunResult>;
  /** Ends a writing run with a closed reason. The previous personas stay in force. */
  failAutonomousSourcingPersonaRun: (
    command: FailAutonomousSourcingPersonaRunCommand,
  ) => Promise<FailAutonomousSourcingPersonaRunResult>;
}

/**
 * The most writes one completion carries. It is the policy maximum of the personas of a Role, and the
 * database door refuses more; this only spares the call.
 */
const completionWritesMaximum = 30;

function distinct(values: readonly string[]): boolean {
  return (
    new Set(values.map((value) => value.toLowerCase())).size === values.length
  );
}

export async function loadAutonomousSourcingRolePersonas(
  port: Pick<
    AutonomousSourcingRolePersonaReadPort,
    "loadAutonomousSourcingRolePersonas"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
): Promise<AutonomousSourcingRolePersonasResult> {
  if (!isUuid(actor.actorMemberId) || !isUuid(actor.actorAuthUserId)) {
    return { outcome: "actor_forbidden" };
  }
  if (!isUuid(roleId)) return { outcome: "role_not_found" };
  return port.loadAutonomousSourcingRolePersonas(actor, roleId);
}

export async function beginAutonomousSourcingPersonaRun(
  port: Pick<
    AutonomousSourcingPersonaRunWorkerPort,
    "beginAutonomousSourcingPersonaRun"
  >,
  command: BeginAutonomousSourcingPersonaRunCommand,
): Promise<BeginAutonomousSourcingPersonaRunResult> {
  const asksForMember = command.trigger === "member_request";
  if (
    !isUuid(command.roleId) ||
    !isUuid(command.requestKey) ||
    !autonomousSourcingPersonaRunTriggers.includes(command.trigger) ||
    !isUuid(command.briefId) ||
    !isUuid(command.correlationId) ||
    (command.cycleId !== null && !isUuid(command.cycleId)) ||
    (command.requestedByMemberId !== null &&
      !isUuid(command.requestedByMemberId)) ||
    asksForMember !== (command.requestedByMemberId !== null)
  ) {
    return { outcome: "invalid_request" };
  }
  return port.beginAutonomousSourcingPersonaRun(command);
}

export async function completeAutonomousSourcingPersonaRun(
  port: Pick<
    AutonomousSourcingPersonaRunWorkerPort,
    "completeAutonomousSourcingPersonaRun"
  >,
  command: CompleteAutonomousSourcingPersonaRunCommand,
): Promise<CompleteAutonomousSourcingPersonaRunResult> {
  const writtenIds = command.writes.flatMap((write) =>
    write.personaId === null ? [] : [write.personaId],
  );
  if (
    !isUuid(command.runId) ||
    !isUuid(command.aiRunId) ||
    !isUuid(command.correlationId) ||
    command.writes.length > completionWritesMaximum ||
    writtenIds.some((id) => !isUuid(id)) ||
    !command.retiredPersonaIds.every(isUuid) ||
    !command.uncoveredTargetCompanyIds.every(isUuid) ||
    !distinct([...writtenIds, ...command.retiredPersonaIds]) ||
    !distinct(command.uncoveredTargetCompanyIds)
  ) {
    return { outcome: "invalid_request" };
  }
  return port.completeAutonomousSourcingPersonaRun(command);
}

export async function failAutonomousSourcingPersonaRun(
  port: Pick<
    AutonomousSourcingPersonaRunWorkerPort,
    "failAutonomousSourcingPersonaRun"
  >,
  command: FailAutonomousSourcingPersonaRunCommand,
): Promise<FailAutonomousSourcingPersonaRunResult> {
  if (!isUuid(command.runId) || !isUuid(command.correlationId)) {
    return { outcome: "invalid_request" };
  }
  return port.failAutonomousSourcingPersonaRun(command);
}
