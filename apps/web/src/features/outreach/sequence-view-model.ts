import type {
  CampaignBodySanitizerPort,
  CampaignSequenceHistorySnapshot,
  CampaignSequenceSnapshot,
  CampaignVersionOrigin,
  CampaignVersionSnapshot,
} from "@provena/application";
import type { CampaignBodyModel } from "@provena/domain";

/**
 * The serialisable shape the Sequence card renders. Everything it shows is
 * decided here; the client component chooses copy and layout from it and never
 * re-derives a state.
 *
 * Two things are deliberate and carried from the sending half. Dates cross as
 * ISO strings and the campaign lock version as a decimal string, because a
 * Server Component cannot hand a bigint to a Client Component. And the whole
 * state machine arrives as one summary line, so the card renders every state by
 * changing data rather than by branching on flags of its own.
 */

/**
 * The one line the collapsed card reads, decided here so the card and any
 * future register cannot phrase the same state differently. `screens.md` A.
 *
 * The two drafting rows of that table -- a draft in flight and a draft that
 * failed -- are absent because nothing drafts yet. The drafting agent adds
 * them, and this union is where they go.
 */
export type CampaignSequenceSummaryLine =
  | Readonly<{ kind: "not_written" }>
  | Readonly<{
      dayOffsets: readonly number[];
      kind: "unreviewed";
      stepCount: number;
    }>
  | Readonly<{
      kind: "reviewed";
      reviewedAt: string;
      /** Null when the reviewing Member's name could not be read. */
      reviewedBy: string | null;
      stepCount: number;
    }>
  | Readonly<{
      kind: "live";
      launchedAt: string | null;
      stepCount: number;
      versionNumber: number;
    }>
  | Readonly<{ kind: "paused_for_editing" }>;

/**
 * One stored step. The body crosses as the document model rather than as its
 * canonical HTML because nothing in this deployable may inject markup: both the
 * editor, which renders the stored copy into its contenteditable, and any later
 * preview build elements from this model instead.
 */
export type CampaignSequenceStepView = Readonly<{
  /** Empty when the stored body no longer satisfies the policy that stored it. */
  body: CampaignBodyModel;
  dayOffset: number;
  id: string;
  position: number;
  /** Step one only; the follow-ups reply on its thread. */
  subject: string | null;
  variables: readonly string[];
}>;

export type CampaignSequenceVersionView = Readonly<{
  /** Null when the Member who saved it carries no display name. */
  authorName: string | null;
  /** ISO; formatted against `generatedAt`, never the client's clock. */
  createdAt: string;
  id: string;
  origin: CampaignVersionOrigin;
  steps: readonly CampaignSequenceStepView[];
  versionNumber: number;
}>;

export type CampaignSequenceView = Readonly<{
  campaignId: string | null;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  campaignLockVersion: string | null;
  /**
   * The version the client signed off. It is a pointer rather than a boolean,
   * so a later save clears the tick by no longer matching.
   */
  clientReviewedVersionId: string | null;
  currentVersion: CampaignSequenceVersionView | null;
  currentVersionId: string | null;
  /**
   * When the view was projected. Times on the card are formatted against this
   * rather than the client's clock, so the server render and the hydrated
   * render agree.
   */
  generatedAt: string;
  /**
   * PRD V1-OUT-27. Nothing is written against a Brain nobody approved, so the
   * card says why rather than offering an editor the command would refuse.
   */
  roleBrainApproved: boolean;
  roleId: string;
  summaryLine: CampaignSequenceSummaryLine;
}>;

export type CampaignSequenceData =
  | Readonly<{ status: "ready"; view: CampaignSequenceView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

function toIsoString(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/**
 * Decide the one line. A campaign that is launched or paused says so first,
 * because a live campaign is sending whatever its review pointer now reads and
 * a paused one is dark; PRD V1-OUT-12 and `screens.md`'s paused-to-edit row
 * both turn on saying that before anything else.
 */
function toSummaryLine(
  snapshot: CampaignSequenceSnapshot,
): CampaignSequenceSummaryLine {
  const version = snapshot.currentVersion;
  if (snapshot.status === "paused") {
    return Object.freeze({ kind: "paused_for_editing" });
  }
  if (snapshot.status === "launched" && version !== null) {
    return Object.freeze({
      kind: "live",
      launchedAt: toIsoString(snapshot.launchedAt),
      stepCount: version.steps.length,
      versionNumber: version.versionNumber,
    });
  }
  // A version with no steps is a version nobody has written copy for. CS1's
  // migration stopped creating one, and the rows it already created are
  // immutable, so both a null pointer and an empty version mean the same thing.
  if (version === null || version.steps.length === 0) {
    return Object.freeze({ kind: "not_written" });
  }
  if (
    snapshot.clientReviewedVersionId !== null &&
    snapshot.clientReviewedVersionId === snapshot.currentVersionId &&
    snapshot.clientReviewedAt !== null
  ) {
    return Object.freeze({
      kind: "reviewed",
      reviewedAt: snapshot.clientReviewedAt.toISOString(),
      reviewedBy: snapshot.clientReviewedByName,
      stepCount: version.steps.length,
    });
  }
  return Object.freeze({
    dayOffsets: Object.freeze(version.steps.map((step) => step.dayOffset)),
    kind: "unreviewed",
    stepCount: version.steps.length,
  });
}

/**
 * The stored body is canonical, so re-sanitising it is a fixed point: this asks
 * the one parser for the document model, it does not decide anything again. A
 * body the policy has since stopped accepting comes back empty rather than
 * throwing, because a version already written is not a page that cannot load.
 */
function toBodyModel(
  sanitizer: CampaignBodySanitizerPort,
  body: string,
): CampaignBodyModel {
  const result = sanitizer.sanitizeBody(body);
  return result.ok ? result.model : Object.freeze([]);
}

function toStepViews(
  sanitizer: CampaignBodySanitizerPort,
  version: CampaignVersionSnapshot,
): readonly CampaignSequenceStepView[] {
  return Object.freeze(
    version.steps.map((step) =>
      Object.freeze({
        body: toBodyModel(sanitizer, step.body),
        dayOffset: step.dayOffset,
        id: step.id,
        position: step.position,
        subject: step.subject,
        variables: step.variables,
      }),
    ),
  );
}

export function toCampaignSequenceView(
  snapshot: CampaignSequenceSnapshot,
  roleId: string,
  now: Date,
  sanitizer: CampaignBodySanitizerPort,
): CampaignSequenceView {
  const version = snapshot.currentVersion;
  return Object.freeze({
    campaignId: snapshot.campaignId,
    campaignLockVersion: snapshot.lockVersion?.toString() ?? null,
    clientReviewedVersionId: snapshot.clientReviewedVersionId,
    currentVersion:
      version === null
        ? null
        : Object.freeze({
            authorName: version.authorName,
            createdAt: version.createdAt.toISOString(),
            id: version.id,
            origin: version.origin,
            steps: toStepViews(sanitizer, version),
            versionNumber: version.versionNumber,
          }),
    currentVersionId: snapshot.currentVersionId,
    generatedAt: now.toISOString(),
    roleBrainApproved: snapshot.roleBrainApproved,
    roleId,
    summaryLine: toSummaryLine(snapshot),
  });
}

/**
 * One row of the history. `screens.md` SC20.
 *
 * Which version the client reviewed and which one launched are marks on a row
 * rather than separate lists, because a CPL reads the history to find one
 * version and both facts are about the same line.
 */
export type CampaignSequenceHistoryEntryView = Readonly<{
  /** Null when the Member who saved it carries no display name. */
  authorName: string | null;
  /** ISO; formatted against the history's `generatedAt`, never the client's clock. */
  createdAt: string;
  id: string;
  isClientReviewed: boolean;
  /**
   * The copy the campaign is on. It is the one row with nothing to restore:
   * restoring it would write a version identical to the current one, which the
   * save command answers as unchanged.
   */
  isCurrent: boolean;
  isLaunched: boolean;
  origin: CampaignVersionOrigin;
  steps: readonly CampaignSequenceStepView[];
  versionNumber: number;
}>;

export type CampaignSequenceHistoryView = Readonly<{
  /** Times are formatted against this, so server and hydrated renders agree. */
  generatedAt: string;
  /** True when older versions exist beyond the ones listed. */
  truncated: boolean;
  /** Newest first. */
  versions: readonly CampaignSequenceHistoryEntryView[];
}>;

export function toCampaignSequenceHistoryView(
  snapshot: CampaignSequenceHistorySnapshot,
  now: Date,
  sanitizer: CampaignBodySanitizerPort,
): CampaignSequenceHistoryView {
  return Object.freeze({
    generatedAt: now.toISOString(),
    truncated: snapshot.truncated,
    versions: Object.freeze(
      snapshot.versions.map((version) =>
        Object.freeze({
          authorName: version.authorName,
          createdAt: version.createdAt.toISOString(),
          id: version.id,
          isClientReviewed: snapshot.clientReviewedVersionId === version.id,
          isCurrent: snapshot.currentVersionId === version.id,
          isLaunched: snapshot.launchedVersionId === version.id,
          origin: version.origin,
          steps: toStepViews(sanitizer, version),
          versionNumber: version.versionNumber,
        }),
      ),
    ),
  });
}
