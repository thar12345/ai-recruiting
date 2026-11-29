import { contextBrainItemTextRefusal } from "@provena/contracts";
import {
  contextBrainSectionsFor,
  contextBrainVersionListMaximum,
  contextBrainVersionNumberMaximum,
  deriveContextBrainStableKey,
  groundContextBrainDraft,
  normalizeContextBrainItemText,
  type ContextBrainCarriedMemberItem,
  type ContextBrainCoverage,
  type ContextBrainDraftItem,
  type ContextBrainDropCounts,
  type ContextBrainEvidenceRow,
  type ContextBrainInvalidVersionReason,
  type ContextBrainItemOrigin,
  type ContextBrainScope,
  type ContextBrainSection,
  type ContextBrainSegmentTexts,
  type ContextBrainVersionSource,
  type GroundedContextBrainItem,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import type { OutreachActor } from "./outreach-sending.ts";

export type { ContextBrainInvalidVersionReason };

/** A section of a version and whether it holds an item. */
export type ContextBrainSectionState = Readonly<{
  sectionKey: ContextBrainSection;
  coverage: ContextBrainCoverage;
}>;

/** One item of a stored version, with the id it was given. */
export type ContextBrainItemDocument = Readonly<{
  id: string;
  sectionKey: ContextBrainSection;
  position: number;
  text: string;
  origin: ContextBrainItemOrigin;
  stableKey: string;
  pinned: boolean;
  evidence: readonly ContextBrainEvidenceRow[];
}>;

/** A stored version as the reads return it. Item text and quotes are personal data. */
export type ContextBrainVersionDocument = Readonly<{
  id: string;
  versionNumber: number;
  source: ContextBrainVersionSource;
  aiRunId: string | null;
  buildId: string | null;
  replacesVersionId: string | null;
  restoredFromVersionId: string | null;
  createdByMemberId: string | null;
  createdAt: string;
  withdrawn: boolean;
  seniorityBand: RoleBrainSeniorityBand | null;
  sections: readonly ContextBrainSectionState[];
  items: readonly ContextBrainItemDocument[];
}>;

export type ContextBrainSummary = Readonly<{
  id: string;
  scope: ContextBrainScope;
  companyId: string;
  roleId: string | null;
  lockVersion: number;
}>;

export type ContextBrainVersionEntry = Readonly<{
  id: string;
  versionNumber: number;
  source: ContextBrainVersionSource;
  createdAt: string;
  createdByMemberId: string | null;
  aiRunId: string | null;
  buildId: string | null;
  replacesVersionId: string | null;
  restoredFromVersionId: string | null;
  withdrawn: boolean;
  current: boolean;
  itemCount: number;
  coveredSectionCount: number;
}>;

export type ContextBrainPublishPortCommand = Readonly<{
  companyId: string;
  /** The Role whose Brain is published, or null for the Company Brain. */
  roleId: string | null;
  /** The Brain's lock version as the build read it, 0 before the first version. */
  expectedLockVersion: number;
  aiRunId: string | null;
  buildId: string;
  seniorityBand: RoleBrainSeniorityBand | null;
  sections: readonly ContextBrainSectionState[];
  items: readonly GroundedContextBrainItem[];
  correlationId: string;
}>;

/** What the publish door answers. Nothing here carries text. */
export type ContextBrainPublishPortResult =
  | Readonly<{
      outcome: "published";
      brainId: string;
      versionId: string;
      versionNumber: number;
      lockVersion: number;
    }>
  | Readonly<{
      /** The content is the current version's, so nothing was written. */
      outcome: "unchanged";
      versionId: string;
      versionNumber: number;
      lockVersion: number;
    }>
  | Readonly<{
      /** This build already made a version. */
      outcome: "replayed";
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{
      /** The Brain moved since the build read it. */
      outcome: "stale";
      lockVersion: number;
    }>
  | Readonly<{
      outcome: "invalid_version";
      reason: ContextBrainInvalidVersionReason;
      itemIndex: number | null;
    }>
  | Readonly<{
      outcome:
        "not_found" | "company_archived" | "role_archived" | "invalid_request";
    }>;

export type LoadContextBrainResult =
  | Readonly<{
      outcome: "found";
      brain: ContextBrainSummary;
      version: ContextBrainVersionDocument;
      /** The newest earlier version that is not withdrawn, or null when there is none. */
      comparedWithVersionId: string | null;
      /** Stable keys of the current items the compared version does not hold. */
      newStableKeys: readonly string[];
    }>
  | Readonly<{
      outcome:
        "not_built" | "not_found" | "invalid_request" | "actor_forbidden";
    }>;

export type ListContextBrainVersionsResult =
  | Readonly<{
      outcome: "listed";
      versions: readonly ContextBrainVersionEntry[];
      hasMore: boolean;
    }>
  | Readonly<{
      outcome:
        "not_built" | "not_found" | "invalid_request" | "actor_forbidden";
    }>;

export type LoadContextBrainForBuildResult =
  | Readonly<{
      outcome: "found";
      brain: ContextBrainSummary;
      version: ContextBrainVersionDocument;
    }>
  | Readonly<{
      /** Nothing is current. Publish against this lock version. */
      outcome: "not_built";
      lockVersion: number;
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

export type ContextBrainScopeCommand = Readonly<{
  companyId: string;
  roleId: string | null;
}>;

export interface ContextBrainPort {
  publishContextBrainVersion(
    command: ContextBrainPublishPortCommand,
  ): Promise<ContextBrainPublishPortResult>;
  loadContextBrainForBuild(
    command: ContextBrainScopeCommand,
  ): Promise<LoadContextBrainForBuildResult>;
  loadContextBrain(
    actor: OutreachActor,
    command: ContextBrainScopeCommand,
  ): Promise<LoadContextBrainResult>;
  listContextBrainVersions(
    actor: OutreachActor,
    command: ContextBrainScopeCommand &
      Readonly<{ limit: number; beforeVersionNumber: number | null }>,
  ): Promise<ListContextBrainVersionsResult>;
}

/** How many items one composition may propose, before any is dropped. */
export const contextBrainDraftItemsMaximum = 1_000;

const invalidRequest = Object.freeze({ outcome: "invalid_request" as const });
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isActor(actor: OutreachActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

function isScope(command: {
  companyId: unknown;
  roleId: unknown;
}): command is ContextBrainScopeCommand {
  return (
    isUuid(command.companyId) &&
    (command.roleId === null || isUuid(command.roleId))
  );
}

/** What a composition proposes for one item. A missing stable key is derived. */
export type ComposedContextBrainItem = Omit<
  ContextBrainDraftItem,
  "stableKey"
> &
  Readonly<{ stableKey?: string | null }>;

export type ContextBrainDroppedCounts = ContextBrainDropCounts &
  Readonly<{
    /** Items whose text mentions age or gender or holds contact details. */
    refused: number;
  }>;

export type PublishComposedContextBrainCommand = Readonly<{
  companyId: unknown;
  /** The Role whose Brain this is, or null for the Company Brain. */
  roleId: unknown;
  expectedLockVersion: unknown;
  aiRunId: unknown;
  buildId: unknown;
  correlationId: unknown;
  /**
   * The Brain's current version as `loadContextBrainForBuild` returned it, or null when nothing is
   * current. A composed build may keep a Member item only as this version holds it, unchanged.
   */
  currentVersion: ContextBrainVersionDocument | null;
  items: readonly ComposedContextBrainItem[];
  /** Anything the composition returned for a seniority band. */
  seniorityBand: unknown;
  /**
   * The text of every segment the Brain may cite, by `contextBrainSegmentKey`,
   * null where the item was removed. An item missing here cannot ground a quote.
   */
  segments: ContextBrainSegmentTexts;
}>;

export type PublishComposedContextBrainResult =
  | (ContextBrainPublishPortResult &
      Readonly<{ dropped: ContextBrainDroppedCounts }>)
  | Readonly<{
      /** Nothing grounded was left, so the port was not called. */
      outcome: "nothing_to_publish";
      dropped: ContextBrainDroppedCounts;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

function carriedMemberItems(
  version: ContextBrainVersionDocument | null,
): readonly ContextBrainCarriedMemberItem[] {
  if (version === null) return [];
  return version.items.flatMap((item) => {
    const statement = item.evidence.find(
      (row) => row.kind === "member_statement",
    );
    return item.origin === "member" && statement?.memberId
      ? [
          {
            sectionKey: item.sectionKey,
            stableKey: item.stableKey,
            text: item.text,
            pinned: item.pinned,
            memberId: statement.memberId,
          },
        ]
      : [];
  });
}

async function withStableKey(
  scope: ContextBrainScope,
  item: ComposedContextBrainItem,
): Promise<ContextBrainDraftItem> {
  if (typeof item.stableKey === "string")
    return { ...item, stableKey: item.stableKey };
  const derivable =
    typeof item.text === "string" &&
    (contextBrainSectionsFor(scope) as readonly unknown[]).includes(
      item.sectionKey,
    );
  return {
    ...item,
    stableKey: derivable
      ? await deriveContextBrainStableKey(item.sectionKey, item.text)
      : "",
  };
}

export type PrepareComposedContextBrainCommand = Readonly<{
  scope: ContextBrainScope;
  items: readonly ComposedContextBrainItem[];
  /** Anything the composition returned for a seniority band. */
  seniorityBand: unknown;
  /** The text of every segment the Brain may cite, by `contextBrainSegmentKey`. */
  segments: ContextBrainSegmentTexts;
  /**
   * The Brain's current version, or null when nothing is current. A Member item stays only as this
   * version holds it, unchanged.
   */
  currentVersion: ContextBrainVersionDocument | null;
}>;

/** What the store takes once everything it would refuse has been taken out. */
export type PreparedContextBrainVersion = Readonly<{
  sections: readonly ContextBrainSectionState[];
  items: readonly GroundedContextBrainItem[];
  seniorityBand: RoleBrainSeniorityBand | null;
  dropped: ContextBrainDroppedCounts;
}>;

export type PrepareComposedContextBrainResult =
  | (Readonly<{ outcome: "prepared" }> & PreparedContextBrainVersion)
  | Readonly<{
      /** Nothing grounded was left. */
      outcome: "nothing_to_publish";
      dropped: ContextBrainDroppedCounts;
    }>;

/**
 * Take out of a composition everything the store would refuse. Each item loses a missing stable
 * key (derived from its section and text), is dropped when its text mentions age or gender or holds
 * contact details, and is grounded: only an item with evidence that is really in the cited segments
 * stays. A Member item stays only when the current version holds it unchanged. The result holds the
 * normalized text, keys and positions the store takes, and the counts of what was dropped; when
 * nothing is left it says so.
 */
export async function prepareComposedContextBrainVersion(
  command: PrepareComposedContextBrainCommand,
): Promise<PrepareComposedContextBrainResult> {
  let refused = 0;
  const allowed: ContextBrainDraftItem[] = [];
  for (const proposed of command.items) {
    if (
      typeof proposed.text === "string" &&
      contextBrainItemTextRefusal(
        normalizeContextBrainItemText(proposed.text),
      ) !== null
    ) {
      refused += 1;
      continue;
    }
    allowed.push(await withStableKey(command.scope, proposed));
  }

  const grounded = groundContextBrainDraft(
    {
      scope: command.scope,
      items: allowed,
      seniorityBand: command.seniorityBand,
    },
    command.segments,
    carriedMemberItems(command.currentVersion),
  );
  const dropped = Object.freeze({ ...grounded.dropped, refused });
  if (grounded.items.length === 0)
    return Object.freeze({ outcome: "nothing_to_publish" as const, dropped });
  return Object.freeze({
    outcome: "prepared" as const,
    sections: grounded.sections,
    items: grounded.items,
    seniorityBand: grounded.seniorityBand,
    dropped,
  });
}

/**
 * Publish what a build composed, after taking out everything the store would
 * refuse. Ids and shape that are wrong are refused without calling the port.
 * The items are prepared by `prepareComposedContextBrainVersion`, which keeps a Member item only
 * when the current version holds it unchanged. When nothing is left the answer is
 * `nothing_to_publish`; otherwise the port gets the normalized text, keys and positions and its
 * answer comes back with the counts of what was dropped. The answer never carries text.
 */
export async function publishComposedContextBrainVersion(
  port: Pick<ContextBrainPort, "publishContextBrainVersion">,
  command: PublishComposedContextBrainCommand,
): Promise<PublishComposedContextBrainResult> {
  if (
    !isScope(command) ||
    typeof command.expectedLockVersion !== "number" ||
    !Number.isSafeInteger(command.expectedLockVersion) ||
    command.expectedLockVersion < 0 ||
    (command.aiRunId !== null && !isUuid(command.aiRunId)) ||
    !isUuid(command.buildId) ||
    !isUuid(command.correlationId) ||
    !Array.isArray(command.items) ||
    (command.currentVersion !== null &&
      (typeof command.currentVersion !== "object" ||
        !Array.isArray(command.currentVersion.items))) ||
    command.items.length > contextBrainDraftItemsMaximum ||
    !(command.segments instanceof Map)
  )
    return invalidRequest;

  const prepared = await prepareComposedContextBrainVersion({
    scope: command.roleId === null ? "company" : "role",
    items: command.items,
    seniorityBand: command.seniorityBand,
    segments: command.segments,
    currentVersion: command.currentVersion,
  });
  if (prepared.outcome === "nothing_to_publish") return prepared;

  const answer = await port.publishContextBrainVersion({
    companyId: command.companyId,
    roleId: command.roleId,
    expectedLockVersion: command.expectedLockVersion,
    aiRunId: command.aiRunId,
    buildId: command.buildId,
    seniorityBand: prepared.seniorityBand,
    sections: prepared.sections,
    items: prepared.items,
    correlationId: command.correlationId,
  });
  return Object.freeze({ ...answer, dropped: prepared.dropped });
}

export type LoadContextBrainForMemberCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  roleId: unknown;
}>;

/** The current Brain version of a Company or Role with the keys new since the previous one. */
export function loadContextBrainForMember(
  port: Pick<ContextBrainPort, "loadContextBrain">,
  command: LoadContextBrainForMemberCommand,
): Promise<LoadContextBrainResult> {
  if (!isActor(command.actor) || !isScope(command))
    return Promise.resolve(invalidRequest);
  return port.loadContextBrain(command.actor, {
    companyId: command.companyId,
    roleId: command.roleId,
  });
}

export type ListContextBrainVersionsForMemberCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  roleId: unknown;
  limit: unknown;
  /** Lists only versions older than this number, so a caller pages by the last one it saw. */
  beforeVersionNumber: unknown;
}>;

/** One page of a Brain's versions, newest first. */
export function listContextBrainVersionsForMember(
  port: Pick<ContextBrainPort, "listContextBrainVersions">,
  command: ListContextBrainVersionsForMemberCommand,
): Promise<ListContextBrainVersionsResult> {
  if (
    !isActor(command.actor) ||
    !isScope(command) ||
    typeof command.limit !== "number" ||
    !Number.isInteger(command.limit) ||
    command.limit < 1 ||
    command.limit > contextBrainVersionListMaximum ||
    (command.beforeVersionNumber !== null &&
      (typeof command.beforeVersionNumber !== "number" ||
        !Number.isSafeInteger(command.beforeVersionNumber) ||
        command.beforeVersionNumber < 1 ||
        command.beforeVersionNumber > contextBrainVersionNumberMaximum))
  )
    return Promise.resolve(invalidRequest);
  return port.listContextBrainVersions(command.actor, {
    companyId: command.companyId,
    roleId: command.roleId,
    limit: command.limit,
    beforeVersionNumber: command.beforeVersionNumber,
  });
}

export type LoadContextBrainForBuildCommand = Readonly<{
  companyId: unknown;
  roleId: unknown;
}>;

/** The current version a build composes the next one from, and the lock version to publish against. */
export function loadContextBrainForBuild(
  port: Pick<ContextBrainPort, "loadContextBrainForBuild">,
  command: LoadContextBrainForBuildCommand,
): Promise<LoadContextBrainForBuildResult> {
  if (!isScope(command)) return Promise.resolve(invalidRequest);
  return port.loadContextBrainForBuild({
    companyId: command.companyId,
    roleId: command.roleId,
  });
}
