import {
  autonomousSourcingRolePersonaSchema,
  parseAutonomousSourcingRolePersona,
} from "@provena/contracts";
import {
  autonomousSourcingRolePersonaRetireNoteLength,
  checkAutonomousSourcingRolePersonaSet,
  findAutonomousSourcingRolePersonaBandAdjustment,
  type AutonomousSourcingRolePersona,
  type AutonomousSourcingRolePersonaAddOutcome,
  type AutonomousSourcingRolePersonaChangeOutcome,
  type AutonomousSourcingRolePersonaEditContextOutcome,
  type AutonomousSourcingRolePersonaEditOutcome,
  type AutonomousSourcingRolePersonaEditRefusal,
  type AutonomousSourcingRolePersonaRefusal,
  type AutonomousSourcingRolePersonaRetireReason,
  type AutonomousSourcingRolePersonaSpec,
  type AutonomousSourcingRolePersonaStatus,
  type AutonomousSourcingRolePersonaVersionOrigin,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import type { AutonomousSourcingActor } from "../autonomous-sourcing.ts";

/**
 * A Member's changes to a Role's personas. A persona is never edited in place: an edit or an add
 * writes a new version marked as the Member's and the persona is then held by that Member, so the
 * persona writer leaves it alone until the Member hands it back. A retired persona plans no
 * searches, and a restore brings it back at its last version, held. No command here calls a model.
 *
 * Each command checks what code alone can judge (the persona rules of the model's own output, the
 * age and gender screen, the seniority band, which companies are offered) before it calls the
 * database door, and the door re-checks structure, counts and labels under the Role's lock. A
 * refused edit says which rule it broke and where. The label, the rationale and the retire note are
 * typed by a Member and can name people: they travel only through these commands and the web read,
 * never through an event or a log.
 */

/** One persona of a Role as a Member sees it, retired ones included. */
export type AutonomousSourcingRolePersonaEditState = Readonly<{
  personaId: string;
  status: AutonomousSourcingRolePersonaStatus;
  /** The lock version every action on this persona carries. */
  lockVersion: bigint;
  versionId: string;
  versionNumber: number;
  origin: AutonomousSourcingRolePersonaVersionOrigin;
  /** Who wrote the version when a Member did; null for a version the writer wrote. */
  versionCreatedByName: string | null;
  label: string;
  rationale: string;
  spec: AutonomousSourcingRolePersonaSpec;
  held: boolean;
  heldByName: string | null;
  heldAt: Date | null;
  retiredReason: AutonomousSourcingRolePersonaRetireReason | null;
  retiredAt: Date | null;
  retiredByName: string | null;
  /** The Member's note when a Member retired it. */
  retiredNote: string | null;
  /** Held, and written against another brief than the newest persona run's. */
  possiblyOutOfDate: boolean;
}>;

export type AutonomousSourcingRolePersonaEditContext = Readonly<{
  roleId: string;
  /** The band of the approved Role Brain version; null while the Role has none. */
  seniorityBand: RoleBrainSeniorityBand | null;
  roleBrainVersionId: string | null;
  limits: Readonly<{ personasMax: number; sourceCompaniesMax: number }>;
  /** The target companies a persona may name, in target order. */
  offerableCompanies: ReadonlyArray<
    Readonly<{ targetCompanyId: string; name: string; listPosition: number }>
  >;
  /** The brief of the newest persona run; null before any run. */
  currentBriefId: string | null;
  /** Every persona of the Role, in the order they were created. */
  personas: readonly AutonomousSourcingRolePersonaEditState[];
}>;

export type AutonomousSourcingRolePersonaEditContextResult =
  | Readonly<{
      outcome: "loaded";
      context: AutonomousSourcingRolePersonaEditContext;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingRolePersonaEditContextOutcome,
        "loaded"
      >;
    }>;

type MemberCommand = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  roleId: string;
  /** A repeat of the same request answers `replayed`; the same key with other input is refused. */
  idempotencyKey: string;
  correlationId: string;
}>;

/** What a Member sees for a persona right after an edit door answered. */
type EditVersionState = Readonly<{
  versionId: string;
  versionNumber: number;
  lockVersion: bigint;
}>;

export type EditAutonomousSourcingRolePersonaCommand = MemberCommand &
  Readonly<{
    personaId: string;
    /** The lock version of the persona on the screen the Member was looking at. */
    expectedLockVersion: bigint;
    /** The whole persona as submitted: label, rationale and spec, from the form. */
    persona: unknown;
  }>;

export type AddAutonomousSourcingRolePersonaCommand = MemberCommand &
  Readonly<{ persona: unknown }>;

export type RetireAutonomousSourcingRolePersonaCommand = MemberCommand &
  Readonly<{
    personaId: string;
    expectedLockVersion: bigint;
    /** One line, at most `autonomousSourcingRolePersonaRetireNoteLength` characters. */
    note: string;
  }>;

export type RestoreAutonomousSourcingRolePersonaCommand = MemberCommand &
  Readonly<{ personaId: string; expectedLockVersion: bigint }>;

export type ReleaseAutonomousSourcingRolePersonaCommand =
  RestoreAutonomousSourcingRolePersonaCommand;

/** What the edit door receives: the persona after every check, never the raw form. */
export type EditAutonomousSourcingRolePersonaPortCommand = MemberCommand &
  Readonly<{
    personaId: string;
    expectedLockVersion: bigint;
    persona: AutonomousSourcingRolePersona;
  }>;

export type AddAutonomousSourcingRolePersonaPortCommand = MemberCommand &
  Readonly<{ persona: AutonomousSourcingRolePersona }>;

export type RetireAutonomousSourcingRolePersonaPortCommand = MemberCommand &
  RetireAutonomousSourcingRolePersonaCommand;

type EditOutcomeWithVersion =
  | "edited"
  | "replayed"
  | "unchanged"
  | "stale"
  | "persona_retired"
  | "company_not_offered"
  | "label_duplicate";

export type EditAutonomousSourcingRolePersonaPortResult =
  | (Readonly<{ outcome: EditOutcomeWithVersion }> & EditVersionState)
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingRolePersonaEditOutcome,
        EditOutcomeWithVersion
      >;
    }>;

export type EditAutonomousSourcingRolePersonaResult =
  | AutonomousSourcingRolePersonaEditRefusal
  | EditAutonomousSourcingRolePersonaPortResult;

export type AddAutonomousSourcingRolePersonaPortResult =
  | Readonly<{
      outcome: "added" | "replayed";
      personaId: string;
      versionId: string;
      lockVersion: bigint;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingRolePersonaAddOutcome,
        "added" | "replayed"
      >;
    }>;

export type AddAutonomousSourcingRolePersonaResult =
  | AutonomousSourcingRolePersonaEditRefusal
  | AddAutonomousSourcingRolePersonaPortResult;

type ChangeOutcomeWithState =
  | "retired"
  | "restored"
  | "released"
  | "replayed"
  | "unchanged"
  | "stale"
  | "last_persona"
  | "persona_count"
  | "label_duplicate";

export type ChangeAutonomousSourcingRolePersonaPortResult =
  | Readonly<{
      outcome: ChangeOutcomeWithState;
      personaStatus: AutonomousSourcingRolePersonaStatus;
      held: boolean;
      lockVersion: bigint;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingRolePersonaChangeOutcome,
        ChangeOutcomeWithState
      >;
    }>;

export type RetireAutonomousSourcingRolePersonaResult =
  | AutonomousSourcingRolePersonaEditRefusal
  | ChangeAutonomousSourcingRolePersonaPortResult;

export type RestoreAutonomousSourcingRolePersonaResult =
  ChangeAutonomousSourcingRolePersonaPortResult;
export type ReleaseAutonomousSourcingRolePersonaResult =
  ChangeAutonomousSourcingRolePersonaPortResult;

export interface AutonomousSourcingRolePersonaEditPort {
  /**
   * Reads what the commands need: the band, the limits, the offerable companies and every persona
   * of the Role with its hold, retirement and out-of-date flag. It locks nothing and writes
   * nothing.
   */
  loadAutonomousSourcingRolePersonaEditContext: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<AutonomousSourcingRolePersonaEditContextResult>;
  /** Writes a new version marked as the Member's and holds the persona. */
  editAutonomousSourcingRolePersona: (
    command: EditAutonomousSourcingRolePersonaPortCommand,
  ) => Promise<EditAutonomousSourcingRolePersonaPortResult>;
  /** Adds a persona as version 1 marked as the Member's and holds it. */
  addAutonomousSourcingRolePersona: (
    command: AddAutonomousSourcingRolePersonaPortCommand,
  ) => Promise<AddAutonomousSourcingRolePersonaPortResult>;
  /** Retires an active persona with the Member's note; the Role keeps at least one active. */
  retireAutonomousSourcingRolePersona: (
    command: RetireAutonomousSourcingRolePersonaPortCommand,
  ) => Promise<ChangeAutonomousSourcingRolePersonaPortResult>;
  /** Restores a retired persona at its last version and holds it. */
  restoreAutonomousSourcingRolePersona: (
    command: RestoreAutonomousSourcingRolePersonaCommand,
  ) => Promise<ChangeAutonomousSourcingRolePersonaPortResult>;
  /** Hands a held persona back to the persona writer. */
  releaseAutonomousSourcingRolePersona: (
    command: ReleaseAutonomousSourcingRolePersonaCommand,
  ) => Promise<ChangeAutonomousSourcingRolePersonaPortResult>;
}

function refuse(
  reason: AutonomousSourcingRolePersonaEditRefusal["reason"],
  path: string,
): AutonomousSourcingRolePersonaEditRefusal {
  return { outcome: "refused", path, reason };
}

function idKey(id: string): string {
  return id.toLowerCase();
}

function memberCommandIsWellFormed(command: MemberCommand): boolean {
  return (
    isUuid(command.actorMemberId) &&
    isUuid(command.actorAuthUserId) &&
    isUuid(command.roleId) &&
    isUuid(command.idempotencyKey) &&
    isUuid(command.correlationId)
  );
}

function lockVersionIsWellFormed(value: bigint): boolean {
  return typeof value === "bigint" && value >= BigInt(0);
}

function personaEmployers(
  spec: AutonomousSourcingRolePersonaSpec,
): readonly string[] {
  return [...spec.currentEmployers, ...spec.pastEmployers];
}

/**
 * Whether the submitted persona names a company that is neither offered nor already named by the
 * version it replaces. A Member may keep a company removed since the version was written, so an
 * edit that does not touch it is not refused for it; adding a new one needs it to be offered.
 */
function findUnofferedEmployer(
  spec: AutonomousSourcingRolePersonaSpec,
  offered: ReadonlySet<string>,
  kept: ReadonlySet<string>,
): AutonomousSourcingRolePersonaRefusal | null {
  for (const field of ["currentEmployers", "pastEmployers"] as const) {
    const index = spec[field].findIndex(
      (id) => !offered.has(idKey(id)) && !kept.has(idKey(id)),
    );
    if (index >= 0) {
      return {
        outcome: "refused",
        path: `spec.${field}[${String(index)}]`,
        reason: "employer_not_offered",
      };
    }
  }
  return null;
}

/**
 * The shared checks of an edit and an add on the submitted persona: the strict shape, the age and
 * gender screen, every persona rule and the band clamp (all of `parseAutonomousSourcingRolePersona`),
 * then a refusal where the band would have changed what was submitted, so a Member never saves
 * something other than what they wrote.
 */
function checkSubmittedPersona(
  submitted: unknown,
  context: AutonomousSourcingRolePersonaEditContext,
):
  | Readonly<{ outcome: "accepted"; persona: AutonomousSourcingRolePersona }>
  | AutonomousSourcingRolePersonaEditRefusal {
  if (context.seniorityBand === null) {
    return refuse("brief_not_ready", "persona");
  }
  const checked = parseAutonomousSourcingRolePersona(submitted, {
    seniorityBand: context.seniorityBand,
    sourceCompaniesMax: context.limits.sourceCompaniesMax,
  });
  if (checked.outcome === "refused") return checked;
  const shape = autonomousSourcingRolePersonaSchema.safeParse(submitted);
  if (shape.success) {
    const adjustment = findAutonomousSourcingRolePersonaBandAdjustment(
      shape.data.spec,
      checked.persona.spec,
    );
    if (adjustment !== null) {
      return refuse("outside_seniority_band", adjustment.path);
    }
  }
  return checked;
}

function activePersonaOf(
  state: AutonomousSourcingRolePersonaEditState,
): AutonomousSourcingRolePersona {
  return {
    label: state.label,
    rationale: state.rationale,
    spec: state.spec,
  };
}

/**
 * The persona rules over the active set a command would leave: the count within the policy
 * maximum, distinct labels and distinct specs. Employers were checked one by one before, and a
 * persona another Member kept may still name a company since removed, so every employer of the
 * resulting set counts as listed here.
 */
function checkResultingSet(
  personas: readonly AutonomousSourcingRolePersona[],
  personasMax: number,
): AutonomousSourcingRolePersonaRefusal | null {
  const checked = checkAutonomousSourcingRolePersonaSet(personas, {
    personasMax,
    targetCompanyIds: personas.flatMap((persona) =>
      personaEmployers(persona.spec),
    ),
  });
  return checked.outcome === "refused" ? checked : null;
}

export async function loadAutonomousSourcingRolePersonaEditContext(
  port: Pick<
    AutonomousSourcingRolePersonaEditPort,
    "loadAutonomousSourcingRolePersonaEditContext"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
): Promise<AutonomousSourcingRolePersonaEditContextResult> {
  if (!isUuid(actor.actorMemberId) || !isUuid(actor.actorAuthUserId)) {
    return { outcome: "actor_forbidden" };
  }
  if (!isUuid(roleId)) return { outcome: "role_not_found" };
  return port.loadAutonomousSourcingRolePersonaEditContext(actor, roleId);
}

export async function editAutonomousSourcingRolePersona(
  port: Pick<
    AutonomousSourcingRolePersonaEditPort,
    | "editAutonomousSourcingRolePersona"
    | "loadAutonomousSourcingRolePersonaEditContext"
  >,
  command: EditAutonomousSourcingRolePersonaCommand,
): Promise<EditAutonomousSourcingRolePersonaResult> {
  if (
    !memberCommandIsWellFormed(command) ||
    !isUuid(command.personaId) ||
    !lockVersionIsWellFormed(command.expectedLockVersion)
  ) {
    return { outcome: "invalid_request" };
  }
  const loaded = await loadAutonomousSourcingRolePersonaEditContext(
    port,
    command,
    command.roleId,
  );
  if (loaded.outcome !== "loaded") return { outcome: loaded.outcome };
  const { context } = loaded;

  const current = context.personas.find(
    ({ personaId }) => idKey(personaId) === idKey(command.personaId),
  );
  if (current === undefined) return { outcome: "persona_not_found" };
  if (current.status === "retired") {
    return {
      lockVersion: current.lockVersion,
      outcome: "persona_retired",
      versionId: current.versionId,
      versionNumber: current.versionNumber,
    };
  }

  const checked = checkSubmittedPersona(command.persona, context);
  if (checked.outcome === "refused") return checked;
  const { persona } = checked;

  const offered = new Set(
    context.offerableCompanies.map(({ targetCompanyId }) =>
      idKey(targetCompanyId),
    ),
  );
  const kept = new Set(personaEmployers(current.spec).map(idKey));
  const unoffered = findUnofferedEmployer(persona.spec, offered, kept);
  if (unoffered !== null) return unoffered;

  const active = context.personas.filter(({ status }) => status === "active");
  const resulting = active.map((state) =>
    idKey(state.personaId) === idKey(command.personaId)
      ? persona
      : activePersonaOf(state),
  );
  // An edit never changes how many personas are active, so a policy maximum lowered below the
  // current count must not refuse it.
  const refusal = checkResultingSet(
    resulting,
    Math.max(context.limits.personasMax, resulting.length),
  );
  if (refusal !== null) return refusal;

  // A lock version that is no longer current is left to the door: under the Role's lock it answers
  // `stale`, or `replayed` when this is a retry of an edit that already went through.
  return port.editAutonomousSourcingRolePersona({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    correlationId: command.correlationId,
    expectedLockVersion: command.expectedLockVersion,
    idempotencyKey: command.idempotencyKey,
    persona,
    personaId: command.personaId,
    roleId: command.roleId,
  });
}

export async function addAutonomousSourcingRolePersona(
  port: Pick<
    AutonomousSourcingRolePersonaEditPort,
    | "addAutonomousSourcingRolePersona"
    | "loadAutonomousSourcingRolePersonaEditContext"
  >,
  command: AddAutonomousSourcingRolePersonaCommand,
): Promise<AddAutonomousSourcingRolePersonaResult> {
  if (!memberCommandIsWellFormed(command)) {
    return { outcome: "invalid_request" };
  }
  const loaded = await loadAutonomousSourcingRolePersonaEditContext(
    port,
    command,
    command.roleId,
  );
  if (loaded.outcome !== "loaded") return { outcome: loaded.outcome };
  const { context } = loaded;

  const checked = checkSubmittedPersona(command.persona, context);
  if (checked.outcome === "refused") return checked;
  const { persona } = checked;

  const offered = new Set(
    context.offerableCompanies.map(({ targetCompanyId }) =>
      idKey(targetCompanyId),
    ),
  );
  const unoffered = findUnofferedEmployer(persona.spec, offered, new Set());
  if (unoffered !== null) return unoffered;

  const resulting = [
    ...context.personas
      .filter(({ status }) => status === "active")
      .map(activePersonaOf),
    persona,
  ];
  const refusal = checkResultingSet(resulting, context.limits.personasMax);
  if (refusal !== null) return refusal;

  return port.addAutonomousSourcingRolePersona({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    correlationId: command.correlationId,
    idempotencyKey: command.idempotencyKey,
    persona,
    roleId: command.roleId,
  });
}

/** NFC, trimmed, one line of 1 to 300 characters without control characters, or null. */
function normalizeRetireNote(note: string): string | null {
  const normalized = note.normalize("NFC").trim();
  if (
    normalized.length === 0 ||
    Array.from(normalized).length >
      autonomousSourcingRolePersonaRetireNoteLength ||
    /[\p{Cc}\p{Cs}]/u.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

export async function retireAutonomousSourcingRolePersona(
  port: Pick<
    AutonomousSourcingRolePersonaEditPort,
    "retireAutonomousSourcingRolePersona"
  >,
  command: RetireAutonomousSourcingRolePersonaCommand,
): Promise<RetireAutonomousSourcingRolePersonaResult> {
  if (
    !memberCommandIsWellFormed(command) ||
    !isUuid(command.personaId) ||
    !lockVersionIsWellFormed(command.expectedLockVersion)
  ) {
    return { outcome: "invalid_request" };
  }
  const note = normalizeRetireNote(command.note);
  if (note === null) return refuse("note_invalid", "note");
  return port.retireAutonomousSourcingRolePersona({ ...command, note });
}

export async function restoreAutonomousSourcingRolePersona(
  port: Pick<
    AutonomousSourcingRolePersonaEditPort,
    "restoreAutonomousSourcingRolePersona"
  >,
  command: RestoreAutonomousSourcingRolePersonaCommand,
): Promise<RestoreAutonomousSourcingRolePersonaResult> {
  if (
    !memberCommandIsWellFormed(command) ||
    !isUuid(command.personaId) ||
    !lockVersionIsWellFormed(command.expectedLockVersion)
  ) {
    return { outcome: "invalid_request" };
  }
  return port.restoreAutonomousSourcingRolePersona(command);
}

export async function releaseAutonomousSourcingRolePersona(
  port: Pick<
    AutonomousSourcingRolePersonaEditPort,
    "releaseAutonomousSourcingRolePersona"
  >,
  command: ReleaseAutonomousSourcingRolePersonaCommand,
): Promise<ReleaseAutonomousSourcingRolePersonaResult> {
  if (
    !memberCommandIsWellFormed(command) ||
    !isUuid(command.personaId) ||
    !lockVersionIsWellFormed(command.expectedLockVersion)
  ) {
    return { outcome: "invalid_request" };
  }
  return port.releaseAutonomousSourcingRolePersona(command);
}
