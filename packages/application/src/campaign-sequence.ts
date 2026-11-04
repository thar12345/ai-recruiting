/**
 * A Role's campaign sequence: read the version it is on, list every version it
 * has had, and append a new one.
 *
 * The database owns the invariants -- two or three steps, day zero first,
 * offsets strictly increasing to at most day fourteen, `position` ranked by day
 * offset, an optional first subject and none on a follow-up -- and refuses
 * anything else whoever is writing. This layer normalises what the editor
 * posted, sanitises every body through the port, and maps the command's nine
 * outcomes onto a typed result the screen can name.
 *
 * The Role Brain approval check is the database's, not this layer's: a lock on
 * a tab is a screen, and approval fails closed at the door.
 */

import {
  campaignMaximumStepCount,
  campaignMinimumStepCount,
  deriveCampaignStepPositions,
  validateCampaignSequenceShape,
  type CampaignBodyModel,
  type CampaignCopyRefusal,
  type CampaignSequenceRefusal,
  type CampaignSequenceStep,
  type CampaignVariableName,
} from "@provena/domain";

import type { CampaignBodySanitizerPort } from "./campaign-copy.ts";

export type CampaignSequenceActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type CampaignVersionOrigin = "agent_drafted" | "cpl_edited" | "restored";

/** One stored step, as the loader read it back. */
export type CampaignStepSnapshot = Readonly<{
  body: string;
  dayOffset: number;
  id: string;
  position: number;
  /** Step one only; a follow-up replies on its thread. */
  subject: string | null;
  variables: readonly CampaignVariableName[];
}>;

export type CampaignVersionSnapshot = Readonly<{
  /**
   * The Member who saved it, for the card's provenance line. Null when that
   * Member has no display name: `app.members.display_name` is nullable, and a
   * version whose author cannot be named is still a version.
   */
  authorName: string | null;
  companyBrainVersionId: string | null;
  createdAt: Date;
  id: string;
  jobDescriptionVersionId: string | null;
  origin: CampaignVersionOrigin;
  roleBrainVersionId: string | null;
  /** Empty for a version written before a sequence existed; not an error. */
  steps: readonly CampaignStepSnapshot[];
  versionNumber: number;
}>;

export type CampaignSequenceSourceProvenanceSnapshot = Readonly<{
  companyBrainVersionNumber: number | null;
  companyBrainVersionIsCurrent: boolean | null;
  jobDescriptionVersionNumber: number | null;
  jobDescriptionVersionIsCurrent: boolean | null;
  roleBrainVersionNumber: number | null;
  roleBrainVersionIsCurrent: boolean | null;
}>;

export type CampaignSequenceSnapshot = Readonly<{
  campaignId: string | null;
  clientReviewedAt: Date | null;
  clientReviewedByName: string | null;
  /**
   * The copy the client signed off, for the re-tick diff. Null both when
   * nothing is attested and when the attestation names the current version:
   * there is nothing to diff against in either case.
   */
  clientReviewedVersion: CampaignVersionSnapshot | null;
  clientReviewedVersionId: string | null;
  /**
   * `screens.md` SC9. The Company's stored domain, bare: the toolbar's one
   * click composes an address from it. Null when the Company carries none.
   */
  companyDomain: string | null;
  /** Null while the Role's campaign has not been opened. */
  currentVersion: CampaignVersionSnapshot | null;
  /** Source pins for the current version, including whether each has moved on. */
  currentVersionProvenance?: CampaignSequenceSourceProvenanceSnapshot | null;
  currentVersionId: string | null;
  /**
   * `screens.md` SC9. The Role's job description address, for the toolbar's
   * other click. Null unless the job description arrived as a URL.
   */
  jobDescriptionUrl: string | null;
  /** When the campaign went live, for the collapsed card's "live since" line. */
  launchedAt: Date | null;
  launchedVersionId: string | null;
  lockVersion: bigint | null;
  /** The A2 operand: the Outreach tab's editor is locked without it. */
  roleBrainApproved: boolean;
  status: "archived" | "draft" | "launched" | "paused" | "ready" | null;
}>;

export type LoadCampaignSequencePortResult =
  | Readonly<{ outcome: "loaded"; snapshot: CampaignSequenceSnapshot }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

/**
 * Every version the Role's campaign has had, newest first, with the pointers
 * that say which of them the client reviewed and which one launched.
 *
 * `app.campaign_versions` is immutable and nothing deletes a row, so the list
 * is complete by construction rather than by filtering. It is bounded all the
 * same: a Role edited for months would otherwise hand the browser every body it
 * has ever stored, so the loader takes the newest
 * `campaignVersionHistoryLimit` and says when it left older ones behind.
 */
export type CampaignSequenceHistorySnapshot = Readonly<{
  campaignId: string | null;
  clientReviewedVersionId: string | null;
  currentVersionId: string | null;
  launchedVersionId: string | null;
  /** True when older versions exist beyond the ones listed. */
  truncated: boolean;
  /** Newest first. Empty when the Role's campaign has not been opened. */
  versions: readonly CampaignVersionSnapshot[];
}>;

export type LoadCampaignSequenceHistoryPortResult =
  | Readonly<{ outcome: "loaded"; snapshot: CampaignSequenceHistorySnapshot }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

/**
 * How many versions one read carries. A Role that has been edited more times
 * than this shows its newest, and the history says so rather than presenting a
 * truncated list as the whole story.
 */
export const campaignVersionHistoryLimit = 50;

export type LoadCampaignSequenceVersionPortResult =
  | Readonly<{
      outcome: "loaded";
      provenance: CampaignSequenceSourceProvenanceSnapshot;
      version: CampaignVersionSnapshot;
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "role_not_found" | "version_not_found";
    }>;

/** One step as the editor posted it, before sanitisation. */
export type CampaignSequenceStepDraft = Readonly<{
  body: string;
  dayOffset: number;
  subject: string | null;
}>;

export type SaveCampaignSequenceCommand = CampaignSequenceActor &
  Readonly<{
    correlationId: string;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    idempotencyKey: string;
    origin: CampaignVersionOrigin;
    /** Provenance is carried forward by the caller; nothing derives it here. */
    provenance: CampaignSequenceProvenance | null;
    restoredFromVersionId: string | null;
    roleId: string;
    steps: readonly CampaignSequenceStepDraft[];
  }>;

export type CampaignSequenceProvenance = Readonly<{
  companyBrainVersionId: string | null;
  jobDescriptionVersionId: string | null;
  roleBrainVersionId: string | null;
}>;

/** What the command writes: already sanitised bodies, in the caller's order. */
export type SaveCampaignSequencePortCommand = CampaignSequenceActor &
  Readonly<{
    correlationId: string;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    idempotencyKey: string;
    origin: CampaignVersionOrigin;
    provenance: CampaignSequenceProvenance | null;
    restoredFromVersionId: string | null;
    roleId: string;
    steps: readonly CampaignSequencePortStep[];
  }>;

export type CampaignSequencePortStep = Readonly<{
  body: string;
  dayOffset: number;
  subject: string | null;
  variables: readonly CampaignVariableName[];
}>;

export type SaveCampaignSequencePortResult = Readonly<{
  campaignId: string | null;
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "campaign_locked"
    | "conflict"
    | "invalid_request"
    | "replayed"
    | "role_brain_not_approved"
    | "role_not_found"
    | "saved"
    | "unchanged";
  versionId: string | null;
  versionNumber: number | null;
}>;

export interface CampaignSequencePort {
  readonly loadCampaignSequence: (
    actor: CampaignSequenceActor,
    roleId: string,
  ) => Promise<LoadCampaignSequencePortResult>;
  readonly loadCampaignSequenceHistory: (
    actor: CampaignSequenceActor,
    roleId: string,
  ) => Promise<LoadCampaignSequenceHistoryPortResult>;
  readonly loadCampaignSequenceVersion: (
    actor: CampaignSequenceActor,
    roleId: string,
    versionId: string,
  ) => Promise<LoadCampaignSequenceVersionPortResult>;
  readonly saveCampaignSequence: (
    command: SaveCampaignSequencePortCommand,
  ) => Promise<SaveCampaignSequencePortResult>;
}

export type CampaignSequenceForbidden = Readonly<{
  code: "campaign_sequence_forbidden";
  kind: "forbidden";
}>;

export type CampaignSequenceRoleNotFound = Readonly<{
  code: "campaign_sequence_role_not_found";
  kind: "not_found";
}>;

const sequenceForbidden = Object.freeze({
  code: "campaign_sequence_forbidden",
  kind: "forbidden",
} as const satisfies CampaignSequenceForbidden);

const sequenceRoleNotFound = Object.freeze({
  code: "campaign_sequence_role_not_found",
  kind: "not_found",
} as const satisfies CampaignSequenceRoleNotFound);

export type LoadCampaignSequenceResult =
  | Readonly<{ ok: true; snapshot: CampaignSequenceSnapshot }>
  | Readonly<{
      error: CampaignSequenceForbidden | CampaignSequenceRoleNotFound;
      ok: false;
    }>;

export async function loadCampaignSequence(
  port: CampaignSequencePort,
  actor: CampaignSequenceActor,
  roleId: string,
): Promise<LoadCampaignSequenceResult> {
  const result = await port.loadCampaignSequence(actor, roleId);
  switch (result.outcome) {
    case "loaded":
      return Object.freeze({ ok: true, snapshot: result.snapshot });
    case "actor_forbidden":
      return Object.freeze({ error: sequenceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: sequenceRoleNotFound, ok: false });
  }
}

export type LoadCampaignSequenceHistoryResult =
  | Readonly<{ ok: true; snapshot: CampaignSequenceHistorySnapshot }>
  | Readonly<{
      error: CampaignSequenceForbidden | CampaignSequenceRoleNotFound;
      ok: false;
    }>;

/**
 * PRD V1-OUT-36 and `screens.md` SC20. Every version the campaign has had.
 *
 * It is a second read rather than a wider `loadCampaignSequence`, because the
 * Outreach tab pays for that one on every visit and only a CPL who opened the
 * history needs the bodies of versions nobody is editing.
 */
export async function loadCampaignSequenceHistory(
  port: CampaignSequencePort,
  actor: CampaignSequenceActor,
  roleId: string,
): Promise<LoadCampaignSequenceHistoryResult> {
  const result = await port.loadCampaignSequenceHistory(actor, roleId);
  switch (result.outcome) {
    case "loaded":
      return Object.freeze({ ok: true, snapshot: result.snapshot });
    case "actor_forbidden":
      return Object.freeze({ error: sequenceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: sequenceRoleNotFound, ok: false });
  }
}

export type LoadCampaignSequenceVersionResult =
  | Readonly<{
      ok: true;
      provenance: CampaignSequenceSourceProvenanceSnapshot;
      version: CampaignVersionSnapshot;
    }>
  | Readonly<{
      error:
        | CampaignSequenceForbidden
        | CampaignSequenceRoleNotFound
        | Readonly<{
            code: "campaign_sequence_version_not_found";
            kind: "not_found";
          }>;
      ok: false;
    }>;

/** Read one exact immutable version without depending on the bounded history page. */
export async function loadCampaignSequenceVersion(
  port: CampaignSequencePort,
  actor: CampaignSequenceActor,
  roleId: string,
  versionId: string,
): Promise<LoadCampaignSequenceVersionResult> {
  const result = await port.loadCampaignSequenceVersion(
    actor,
    roleId,
    versionId,
  );
  switch (result.outcome) {
    case "loaded":
      return Object.freeze({
        ok: true,
        provenance: result.provenance,
        version: result.version,
      });
    case "actor_forbidden":
      return Object.freeze({ error: sequenceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: sequenceRoleNotFound, ok: false });
    case "version_not_found":
      return Object.freeze({
        error: Object.freeze({
          code: "campaign_sequence_version_not_found",
          kind: "not_found",
        }),
        ok: false,
      });
  }
}

/**
 * A refusal the CPL has to fix before a save can be attempted again, carrying
 * the step it is about. The body refusals come from the sanitiser, which
 * deliberately does not know which step it was handed -- the caller holding all
 * three is the one that can say.
 */
export type CampaignSequenceStepRefusal = Readonly<{
  refusal: CampaignCopyRefusal;
  stepNumber: number;
}>;

export type SaveCampaignSequenceError = Readonly<{
  code:
    | "campaign_locked"
    | "campaign_sequence_conflict"
    | "campaign_sequence_role_not_found"
    | "invalid_sequence"
    | "role_brain_not_approved";
  kind: "conflict" | "forbidden" | "not_found" | "validation";
}>;

export type SaveCampaignSequenceRefused = Readonly<{
  bodyRefusals: readonly CampaignSequenceStepRefusal[];
  code: "invalid_sequence";
  kind: "validation";
  shapeRefusals: readonly CampaignSequenceRefusal[];
}>;

export type SaveCampaignSequenceResult =
  | Readonly<{
      campaignId: string;
      lockVersion: bigint;
      ok: true;
      outcome: "replayed" | "saved" | "unchanged";
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{
      error:
        | CampaignSequenceForbidden
        | SaveCampaignSequenceError
        | SaveCampaignSequenceRefused;
      ok: false;
    }>;

function saveError(
  code: SaveCampaignSequenceError["code"],
  kind: SaveCampaignSequenceError["kind"],
): SaveCampaignSequenceError {
  return Object.freeze({ code, kind });
}

function refused(
  bodyRefusals: readonly CampaignSequenceStepRefusal[],
  shapeRefusals: readonly CampaignSequenceRefusal[],
): SaveCampaignSequenceRefused {
  return Object.freeze({
    bodyRefusals: Object.freeze(bodyRefusals),
    code: "invalid_sequence" as const,
    kind: "validation" as const,
    shapeRefusals: Object.freeze(shapeRefusals),
  });
}

/** What a sanitised step carries alongside the canonical body. */
type SanitizedStep = Readonly<{
  dayOffset: number;
  html: string;
  links: readonly string[];
  model: CampaignBodyModel;
  refusals: readonly CampaignCopyRefusal[];
  subject: string | null;
  variables: readonly CampaignVariableName[];
}>;

/**
 * What the sanitiser saw, for a caller that has to judge the copy rather than
 * only store it. The drafting agent's grounding check needs the body's links
 * and its document model, and re-parsing the canonical HTML to get them would
 * be a second parser answering about a string the first one already read.
 */
export type CampaignSanitizedBody = Readonly<{
  links: readonly string[];
  model: CampaignBodyModel;
}>;

/**
 * A blank subject is no subject. The editor posts an empty string for a
 * follow-up's untouched field, and treating that as a subject would refuse a
 * sequence for carrying one where the CPL wrote nothing at all.
 */
function normalizeSubject(subject: string | null): string | null {
  const trimmed = subject?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/**
 * Sanitise every body, then judge the shape of what survived.
 *
 * Both passes run before either refuses, because SC10 names every offending
 * token at once: a CPL who fixes one link only to be shown the next is being
 * made to save three times. The step number a refusal carries is the derived
 * position rather than the array index, because a CPL who moved a step to a
 * different day has changed which email it is.
 */
export function prepareCampaignSequence(
  sanitizer: CampaignBodySanitizerPort,
  steps: readonly CampaignSequenceStepDraft[],
):
  | Readonly<{
      bodies: readonly CampaignSanitizedBody[];
      ok: true;
      steps: readonly CampaignSequencePortStep[];
    }>
  | Readonly<{ ok: false; refusal: SaveCampaignSequenceRefused }> {
  const sanitized: readonly SanitizedStep[] = Object.freeze(
    steps.map((draft): SanitizedStep => {
      const result = sanitizer.sanitizeBody(draft.body);
      return Object.freeze({
        dayOffset: draft.dayOffset,
        // A refused body keeps what the CPL typed, so the shape check reads a
        // step that exists rather than a blank one and reports the day and
        // subject problems alongside the markup ones.
        html: result.ok ? result.html : draft.body,
        links: result.ok ? result.links : Object.freeze([]),
        model: result.ok ? result.model : Object.freeze([]),
        refusals: result.ok ? Object.freeze([]) : result.refusals,
        subject: normalizeSubject(draft.subject),
        variables: result.ok ? result.variables : Object.freeze([]),
      });
    }),
  );

  const sequenceSteps: readonly CampaignSequenceStep[] = Object.freeze(
    sanitized.map((entry) =>
      Object.freeze({
        body: entry.html,
        dayOffset: entry.dayOffset,
        subject: entry.subject,
      }),
    ),
  );

  // Day offsets are unique in any sequence that passes the shape check, so the
  // offset is what maps a step back to the position it was given. When two
  // steps share a day the shape refusal names the collision, and both bodies
  // report against the same number, which is the step a CPL has to open.
  const positionByDayOffset = new Map<number, number>();
  for (const positioned of deriveCampaignStepPositions(sequenceSteps)) {
    if (!positionByDayOffset.has(positioned.dayOffset)) {
      positionByDayOffset.set(positioned.dayOffset, positioned.position);
    }
  }

  const bodyRefusals: readonly CampaignSequenceStepRefusal[] = Object.freeze(
    sanitized.flatMap((entry, index) =>
      entry.refusals.map((refusal) =>
        Object.freeze({
          refusal,
          stepNumber: positionByDayOffset.get(entry.dayOffset) ?? index + 1,
        }),
      ),
    ),
  );

  const shapeRefusals = validateCampaignSequenceShape(sequenceSteps);
  if (bodyRefusals.length > 0 || shapeRefusals.length > 0) {
    return Object.freeze({
      ok: false,
      refusal: refused(bodyRefusals, shapeRefusals),
    });
  }

  return Object.freeze({
    bodies: Object.freeze(
      sanitized.map((entry) =>
        Object.freeze({ links: entry.links, model: entry.model }),
      ),
    ),
    ok: true,
    steps: Object.freeze(
      sanitized.map((entry) =>
        Object.freeze({
          body: entry.html,
          dayOffset: entry.dayOffset,
          subject:
            positionByDayOffset.get(entry.dayOffset) === 1
              ? (entry.subject ?? "")
              : null,
          variables: entry.variables,
        } satisfies CampaignSequencePortStep),
      ),
    ),
  });
}

/**
 * PRD V1-OUT-8/10/32. Save the Role's sequence, appending at most one version.
 *
 * The step count is checked before a body is sanitised, because parsing four
 * bodies to then refuse the fourth spends work on copy that was never going to
 * be stored.
 */
export async function saveCampaignSequence(
  port: CampaignSequencePort,
  sanitizer: CampaignBodySanitizerPort,
  command: SaveCampaignSequenceCommand,
): Promise<SaveCampaignSequenceResult> {
  if (
    command.steps.length < campaignMinimumStepCount ||
    command.steps.length > campaignMaximumStepCount
  ) {
    return Object.freeze({
      error: refused(
        Object.freeze([]),
        Object.freeze([
          Object.freeze({
            code: "step_count_refused" as const,
            stepCount: command.steps.length,
          }),
        ]),
      ),
      ok: false,
    });
  }

  const prepared = prepareCampaignSequence(sanitizer, command.steps);
  if (!prepared.ok) {
    return Object.freeze({ error: prepared.refusal, ok: false });
  }

  const result = await port.saveCampaignSequence({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    correlationId: command.correlationId,
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedLockVersion: command.expectedLockVersion,
    idempotencyKey: command.idempotencyKey,
    origin: command.origin,
    provenance: command.provenance,
    restoredFromVersionId: command.restoredFromVersionId,
    roleId: command.roleId,
    steps: prepared.steps,
  });

  switch (result.outcome) {
    case "replayed":
    case "saved":
    case "unchanged":
      if (
        result.campaignId === null ||
        result.versionId === null ||
        result.versionNumber === null ||
        result.lockVersion === null
      ) {
        // The command returns all four together or none of them, so a partial
        // row is a contract violation rather than a state the screen can show.
        return Object.freeze({
          error: saveError("invalid_sequence", "validation"),
          ok: false,
        });
      }
      return Object.freeze({
        campaignId: result.campaignId,
        lockVersion: result.lockVersion,
        ok: true,
        outcome: result.outcome,
        versionId: result.versionId,
        versionNumber: result.versionNumber,
      });
    case "actor_forbidden":
      return Object.freeze({ error: sequenceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({
        error: saveError("campaign_sequence_role_not_found", "not_found"),
        ok: false,
      });
    case "role_brain_not_approved":
      return Object.freeze({
        error: saveError("role_brain_not_approved", "forbidden"),
        ok: false,
      });
    case "campaign_locked":
      return Object.freeze({
        error: saveError("campaign_locked", "conflict"),
        ok: false,
      });
    case "conflict":
      return Object.freeze({
        error: saveError("campaign_sequence_conflict", "conflict"),
        ok: false,
      });
    // The database refused a shape this layer thought it had already checked,
    // which means the two disagree. It is reported as a refusal rather than
    // swallowed, because the database is the authority on what may be stored.
    case "invalid_request":
      return Object.freeze({
        error: saveError("invalid_sequence", "validation"),
        ok: false,
      });
  }
}
