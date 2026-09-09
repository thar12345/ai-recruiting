import type {
  CampaignBodySanitizerPort,
  CampaignCopyDraftErrorCode,
  CampaignCopyDraftScope,
  CampaignCopyDraftStateSnapshot,
  CampaignSequenceHistorySnapshot,
  CampaignSequenceSnapshot,
  CampaignSequenceSourceProvenanceSnapshot,
  CampaignVersionOrigin,
  CampaignVersionSnapshot,
} from "@provena/application";
import {
  campaignLinkHrefForDomain,
  validateCampaignLinkHref,
  type CampaignBodyModel,
} from "@provena/domain";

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
 * Why a draft stopped, as the card names it. `architecture.md` §5.5.
 *
 * Six states are distinct because each one asks the CPL for something
 * different: top up an account, wait, fix configuration, or give up on the
 * agent and write it. Everything else -- a rejected key, a forbidden project, a
 * rate limit, an outage, an unexplained error, and this slice's own grounding
 * failure -- collapses into one "could not finish", because the CPL's next move
 * is the same for all of them and a sixth-and-a-half state would not change it.
 */
export const campaignDraftFailures = [
  "configuration",
  "credits",
  "exhausted",
  "invalidOutput",
  "refused",
  "timeout",
  "unknown",
] as const;

export type CampaignDraftFailure = (typeof campaignDraftFailures)[number];

/**
 * Every stored error code, mapped once.
 *
 * A record rather than a `switch` with a `default:` arm, because a `default:`
 * silently swallows a code somebody forgot: this is exhaustive over
 * `CampaignCopyDraftErrorCode`, so adding a code to `@provena/application`
 * without deciding what the card says is a type error. The lookup below still
 * falls back for a value a newer migration wrote, which is the one case the
 * compiler genuinely cannot know about.
 */
const failureByErrorCode = {
  campaign_copy_base_stale: "unknown",
  campaign_copy_campaign_locked: "unknown",
  campaign_copy_grounding_invalid: "unknown",
  campaign_copy_output_invalid: "invalidOutput",
  configuration_unavailable: "configuration",
  provider_authentication_failed: "unknown",
  provider_credits_exhausted: "credits",
  provider_permission_denied: "unknown",
  provider_rate_limited: "unknown",
  provider_refused: "refused",
  provider_timeout: "timeout",
  provider_unavailable: "unknown",
  provider_unknown_failure: "unknown",
  workflow_retries_exhausted: "exhausted",
} as const satisfies Readonly<
  Record<CampaignCopyDraftErrorCode, CampaignDraftFailure>
>;

const failureLookup: ReadonlyMap<string, CampaignDraftFailure> = new Map(
  Object.entries(failureByErrorCode),
);

export function toCampaignDraftFailure(
  errorCode: string | null,
): CampaignDraftFailure {
  return (
    (errorCode === null ? undefined : failureLookup.get(errorCode)) ?? "unknown"
  );
}

/**
 * The one line the collapsed card reads, decided here so the card and any
 * future register cannot phrase the same state differently. `screens.md` A.
 */
export type CampaignSequenceSummaryLine =
  | Readonly<{ kind: "not_written" }>
  | Readonly<{ kind: "awaiting_company_brain" }>
  | Readonly<{
      companyBrainVersionNumber: number | null;
      jobDescriptionVersionNumber: number | null;
      kind: "drafting";
      roleBrainVersionNumber: number | null;
    }>
  | Readonly<{ failure: CampaignDraftFailure; kind: "draft_failed" }>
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

/**
 * `screens.md` E. What the client-review row reads, decided here so the card
 * never re-derives "is the attestation still about this copy" from two
 * pointers.
 *
 * `stale` is the state the whole design turns on: nothing cleared the tick, the
 * reviewed pointer simply stopped naming the current version, so the gate is
 * shut and the re-tick dialog has a version to diff against.
 */
export type CampaignClientReviewView =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "not_reviewed" }>
  | Readonly<{
      kind: "current";
      reviewedAt: string;
      /** Null when the reviewing Member carries no display name. */
      reviewedBy: string | null;
      versionNumber: number;
    }>
  | Readonly<{
      kind: "stale";
      reviewedAt: string;
      reviewedBy: string | null;
      /**
       * The copy the client last saw. Null when that version could not be
       * read, which leaves the dialog without a diff rather than without a
       * tick.
       */
      reviewedVersion: CampaignSequenceVersionView | null;
    }>;

export type CampaignSequenceVersionView = Readonly<{
  /** Null when the Member who saved it carries no display name. */
  authorName: string | null;
  /** ISO; formatted against `generatedAt`, never the client's clock. */
  createdAt: string;
  id: string;
  origin: CampaignVersionOrigin;
  sourceProvenance?: CampaignSequenceSourceProvenanceView | null;
  steps: readonly CampaignSequenceStepView[];
  versionNumber: number;
}>;

export type CampaignSequenceSourceProvenanceView = Readonly<{
  companyBrainVersionNumber: number | null;
  jobDescriptionVersionNumber: number | null;
  roleBrainVersionNumber: number | null;
  stale: boolean;
}>;

/**
 * `screens.md` SC9. What one click on the editor's toolbar puts into a body.
 *
 * Both are finished `href`s rather than the facts they came from, and both are
 * already through `validateCampaignLinkHref` -- the one function that decides
 * what a stored body may link to. A null is a control the toolbar does not
 * render at all, which is the whole reason the decision is made here: an
 * address the save command would refuse can never be one click away, and an
 * absent one inserts nothing rather than an empty link.
 */
export type CampaignSequenceLinkInsertsView = Readonly<{
  /** `https://` and the Company's stored domain. Null when it has none. */
  companyDomainHref: string | null;
  /** The Role's job description address. Null unless it arrived as a URL. */
  jobDescriptionHref: string | null;
}>;

export type CampaignSequenceView = Readonly<{
  campaignId: string | null;
  /**
   * PRD E5. Approving the Role Brain asked for a draft and the Company's own
   * Brain is still being researched, so the request was refused with a wait.
   * The offer to draft stays: research that finished a moment ago is not
   * visible to a page already rendered, and a refusal names itself.
   */
  companyBrainPending: boolean;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  campaignLockVersion: string | null;
  /**
   * The version the client signed off. It is a pointer rather than a boolean,
   * so a later save clears the tick by no longer matching.
   */
  clientReviewedVersionId: string | null;
  /** `screens.md` SC17-SC19, decided rather than re-derived by the card. */
  clientReview: CampaignClientReviewView;
  currentVersion: CampaignSequenceVersionView | null;
  currentVersionId: string | null;
  draft: CampaignSequenceDraftView | null;
  /**
   * When the view was projected. Times on the card are formatted against this
   * rather than the client's clock, so the server render and the hydrated
   * render agree.
   */
  generatedAt: string;
  /** `screens.md` SC9. The two addresses the editor's toolbar can insert. */
  linkInserts: CampaignSequenceLinkInsertsView;
  /**
   * PRD V1-OUT-27. Nothing is written against a Brain nobody approved, so the
   * card says why rather than offering an editor the command would refuse.
   */
  roleBrainApproved: boolean;
  roleId: string;
  summaryLine: CampaignSequenceSummaryLine;
}>;

/**
 * The latest draft, as the expanded card needs it.
 *
 * It is beside the sequence rather than inside it because the two are loaded
 * separately and fail independently: a draft state that cannot be read leaves
 * the stored copy standing, and the card simply offers no drafting action.
 */
export type CampaignSequenceDraftView = Readonly<{
  /** ISO; formatted against `generatedAt`, never the client's clock. */
  createdAt: string;
  /** Null while it is still running, or when it succeeded. */
  failure: CampaignDraftFailure | null;
  id: string;
  inFlight: boolean;
  scope: CampaignCopyDraftScope;
  /** The step a single-step redraft was about. */
  stepPosition: number | null;
}>;

/**
 * What pausing and resuming a campaign need, without either card holding the
 * other half's view. Both operands are the sequence half's: the campaign row
 * and the version the resume fences on, so the Launch card takes this rather
 * than re-reading a campaign the sending projection describes at a different
 * moment.
 */
export type CampaignControlTarget = Readonly<{
  campaignId: string;
  /** Decimal string; empty when the projection carried no lock version. */
  lockVersion: string;
  roleId: string;
  /** Null when no current version could be read, which refuses the resume. */
  versionId: string | null;
}>;

/** Null when there is no stored campaign, which leaves both controls absent. */
export function toCampaignControlTarget(
  view: CampaignSequenceView,
): CampaignControlTarget | null {
  if (view.campaignId === null) return null;
  return Object.freeze({
    campaignId: view.campaignId,
    lockVersion: view.campaignLockVersion ?? "",
    roleId: view.roleId,
    versionId: view.currentVersionId,
  });
}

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
  draft: CampaignCopyDraftStateSnapshot | null,
  companyBrainPending: boolean,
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
  // A draft in flight is what the CPL came back to find out about, and a
  // failure is what they have to act on, so both are said before the state of
  // the copy underneath them. A failure the CPL has already worked around --
  // they wrote the copy themselves afterwards -- is not reported at all.
  if (
    draft !== null &&
    (draft.status === "pending" || draft.status === "processing")
  ) {
    return Object.freeze({
      companyBrainVersionNumber: draft.companyBrainVersionNumber,
      jobDescriptionVersionNumber: draft.jobDescriptionVersionNumber,
      kind: "drafting",
      roleBrainVersionNumber: draft.roleBrainVersionNumber,
    });
  }
  if (isUnresolvedFailure(draft, version)) {
    return Object.freeze({
      failure: toCampaignDraftFailure(draft.errorCode),
      kind: "draft_failed",
    });
  }
  // A version with no steps is a version nobody has written copy for. CS1's
  // migration stopped creating one, and the rows it already created are
  // immutable, so both a null pointer and an empty version mean the same thing.
  if (version === null || version.steps.length === 0) {
    // Approving the Brain asked for a draft, and PRD E5 answered with a wait.
    // Only an approved Brain says this: with an unapproved one the Company's
    // research is not what drafting is waiting for, and the card already says
    // what is.
    return snapshot.roleBrainApproved && companyBrainPending
      ? Object.freeze({ kind: "awaiting_company_brain" })
      : Object.freeze({ kind: "not_written" });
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
 * A failed draft the CPL has not moved past. A version saved after the draft
 * was asked for is them having written it themselves, and the card leads with
 * the copy rather than with a failure they have already answered.
 */
function isUnresolvedFailure(
  draft: CampaignCopyDraftStateSnapshot | null,
  version: CampaignSequenceSnapshot["currentVersion"],
): draft is CampaignCopyDraftStateSnapshot {
  return (
    draft !== null &&
    (draft.status === "failed" || draft.status === "dead_lettered") &&
    (version === null ||
      draft.createdAt.getTime() > version.createdAt.getTime())
  );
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

function toVersionView(
  sanitizer: CampaignBodySanitizerPort,
  version: CampaignVersionSnapshot | null,
  provenance: CampaignSequenceSourceProvenanceSnapshot | null = null,
): CampaignSequenceVersionView | null {
  if (version === null) return null;
  return Object.freeze({
    authorName: version.authorName,
    createdAt: version.createdAt.toISOString(),
    id: version.id,
    origin: version.origin,
    sourceProvenance:
      provenance === null ||
      (version.roleBrainVersionId === null &&
        version.companyBrainVersionId === null &&
        version.jobDescriptionVersionId === null)
        ? null
        : Object.freeze({
            companyBrainVersionNumber: provenance.companyBrainVersionNumber,
            jobDescriptionVersionNumber: provenance.jobDescriptionVersionNumber,
            roleBrainVersionNumber: provenance.roleBrainVersionNumber,
            stale: [
              provenance.roleBrainVersionIsCurrent,
              provenance.companyBrainVersionIsCurrent,
              provenance.jobDescriptionVersionIsCurrent,
            ].some((current) => current === false),
          }),
    steps: toStepViews(sanitizer, version),
    versionNumber: version.versionNumber,
  });
}

/**
 * PRD V1-OUT-28. Whether the attestation is still about the copy on the screen.
 *
 * It is decided by comparing two pointers and nothing else, which is the whole
 * point: a save appends a version, the pointers stop matching, and this reads
 * `stale` without anything having cleared a flag.
 */
function toClientReview(
  snapshot: CampaignSequenceSnapshot,
  reviewedVersion: CampaignSequenceVersionView | null,
): CampaignClientReviewView {
  const version = snapshot.currentVersion;
  // A version nobody has written copy for is not a version a client can be
  // asked about, and the empty version-1 rows earlier environments carry are
  // exactly that.
  if (version === null || version.steps.length === 0) {
    return Object.freeze({ kind: "unavailable" });
  }
  if (
    snapshot.clientReviewedVersionId === null ||
    snapshot.clientReviewedAt === null
  ) {
    return Object.freeze({ kind: "not_reviewed" });
  }
  if (snapshot.clientReviewedVersionId === snapshot.currentVersionId) {
    return Object.freeze({
      kind: "current",
      reviewedAt: snapshot.clientReviewedAt.toISOString(),
      reviewedBy: snapshot.clientReviewedByName,
      versionNumber: version.versionNumber,
    });
  }
  return Object.freeze({
    kind: "stale",
    reviewedAt: snapshot.clientReviewedAt.toISOString(),
    reviewedBy: snapshot.clientReviewedByName,
    reviewedVersion,
  });
}

/**
 * The two toolbar addresses, decided once.
 *
 * The job description address is stored as the CPL typed it at intake and is
 * checked here rather than assumed: Create Role refuses anything but `https://`
 * today, but the copy policy is what a body is held to, so the policy is what
 * says whether this may be inserted. The Company's domain is stored bare and
 * `campaignLinkHrefForDomain` adds the scheme, refusing a stored value that is
 * not a hostname rather than composing an address that would parse as one.
 */
function toLinkInserts(
  snapshot: CampaignSequenceSnapshot,
): CampaignSequenceLinkInsertsView {
  const jobDescription =
    snapshot.jobDescriptionUrl === null
      ? null
      : validateCampaignLinkHref(snapshot.jobDescriptionUrl);
  return Object.freeze({
    companyDomainHref:
      snapshot.companyDomain === null
        ? null
        : campaignLinkHrefForDomain(snapshot.companyDomain),
    jobDescriptionHref:
      jobDescription !== null && jobDescription.ok ? jobDescription.href : null,
  });
}

export function toCampaignSequenceView(
  snapshot: CampaignSequenceSnapshot,
  draft: CampaignCopyDraftStateSnapshot | null,
  companyBrainPending: boolean,
  roleId: string,
  now: Date,
  sanitizer: CampaignBodySanitizerPort,
): CampaignSequenceView {
  const reviewedVersion = toVersionView(
    sanitizer,
    snapshot.clientReviewedVersion,
  );
  const version = snapshot.currentVersion;
  const inFlight =
    draft !== null &&
    (draft.status === "pending" || draft.status === "processing");
  return Object.freeze({
    campaignId: snapshot.campaignId,
    campaignLockVersion: snapshot.lockVersion?.toString() ?? null,
    clientReview: toClientReview(snapshot, reviewedVersion),
    clientReviewedVersionId: snapshot.clientReviewedVersionId,
    companyBrainPending,
    currentVersion: toVersionView(
      sanitizer,
      snapshot.currentVersion,
      snapshot.currentVersionProvenance ?? null,
    ),
    currentVersionId: snapshot.currentVersionId,
    draft:
      draft === null
        ? null
        : Object.freeze({
            createdAt: draft.createdAt.toISOString(),
            failure: isUnresolvedFailure(draft, version)
              ? toCampaignDraftFailure(draft.errorCode)
              : null,
            id: draft.draftId,
            inFlight,
            scope: draft.scope,
            stepPosition: draft.baseStepPosition,
          }),
    generatedAt: now.toISOString(),
    linkInserts: toLinkInserts(snapshot),
    roleBrainApproved: snapshot.roleBrainApproved,
    roleId,
    summaryLine: toSummaryLine(snapshot, draft, companyBrainPending),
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
