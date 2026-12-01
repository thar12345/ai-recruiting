import {
  contextAskCatalogue,
  contextItemMaximumParts,
  contextItemPartMaximumCharacters,
  type ClientContextSourceGroup,
  type ContextItemKind,
} from "@provena/domain";
import type {
  ClientContextSyncFixture,
  ClientContextSyncProfile,
  ClientContextSyncRoleKey,
} from "@provena/testkit";

/**
 * The pure half of the simulated client assistant: which addresses it may touch, how it cuts a long
 * item into parts, which ask each item answers, what it sends for the open asks, and what it reports
 * for each ask afterwards. Nothing here reads the network, the database or the clock, so every rule
 * is tested on its own.
 */

const localHostnames: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
]);

/**
 * An address was not a plain http address on this machine. The message names what the address was
 * for and never the address, so a mistyped remote host never reaches a terminal or a log.
 */
export class LocalOriginRefused extends Error {
  readonly purpose: string;

  constructor(purpose: string) {
    super(
      `The ${purpose} must be an http address on this machine (127.0.0.1, localhost or [::1]) with an explicit port.`,
    );
    this.name = "LocalOriginRefused";
    this.purpose = purpose;
  }
}

/**
 * The address as a URL, only if it is `http:` on a loopback host with an explicit port and no
 * userinfo. Everything else is refused before any request or database call. A host such as
 * `127.0.0.1.example.com` is a different hostname and is refused.
 */
export function requireLocalUrl(value: string | URL, purpose: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LocalOriginRefused(purpose);
  }
  if (
    url.protocol !== "http:" ||
    !localHostnames.has(url.hostname) ||
    url.port === "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new LocalOriginRefused(purpose);
  }
  return url;
}

export const syncFailureReasons = [
  "unknown_ask",
  "bad_part_size",
  "split_refused",
  "unexpected_outcome",
  "malformed_answer",
  "tool_error",
  "rate_limited",
  "rounds_exhausted",
] as const;
export type SyncFailureReason = (typeof syncFailureReasons)[number];

/** A run that cannot go on. The reason is one of a closed list and never carries what was sent. */
export class SimulatedSyncFailure extends Error {
  readonly reason: SyncFailureReason;

  constructor(reason: SyncFailureReason) {
    super(`The simulated sync stopped: ${reason}.`);
    this.name = "SimulatedSyncFailure";
    this.reason = reason;
  }
}

function hasText(value: string): boolean {
  return /[^\s\uFEFF]/u.test(value);
}

function codePointLength(value: string): number {
  return Array.from(value).length;
}

/** The units a long item is packed from: a line with its newline, and any blank lines after it. */
function packingUnits(content: string): readonly string[] {
  const units: string[] = [];
  let leading = "";
  for (const line of content.match(/[^\n]*\n|[^\n]+$/gu) ?? []) {
    if (hasText(line)) {
      units.push(leading + line);
      leading = "";
    } else if (units.length > 0) {
      units[units.length - 1] += line;
    } else {
      leading += line;
    }
  }
  if (leading !== "") units.push(leading);
  return units;
}

/**
 * Cut an item into the parts a call can carry: whole lines packed into parts of at most
 * `partCharacters` code points, a longer line cut by code points. The parts join back to exactly the
 * input. A cut that would leave a part with nothing but whitespace is refused, because the connector
 * refuses such a part.
 */
export function splitIntoParts(
  content: string,
  partCharacters: number,
): readonly string[] {
  if (
    !Number.isInteger(partCharacters) ||
    partCharacters < 1 ||
    partCharacters > contextItemPartMaximumCharacters
  )
    throw new SimulatedSyncFailure("bad_part_size");
  if (!hasText(content)) throw new SimulatedSyncFailure("split_refused");
  const parts: string[] = [];
  let current = "";
  let currentLength = 0;
  const flush = () => {
    if (current !== "") parts.push(current);
    current = "";
    currentLength = 0;
  };
  for (const unit of packingUnits(content)) {
    const length = codePointLength(unit);
    if (length > partCharacters) {
      flush();
      const points = Array.from(unit);
      for (let start = 0; start < points.length; start += partCharacters) {
        const piece = points.slice(start, start + partCharacters).join("");
        if (start + partCharacters < points.length) parts.push(piece);
        else {
          current = piece;
          currentLength = codePointLength(piece);
        }
      }
    } else if (currentLength + length > partCharacters) {
      flush();
      current = unit;
      currentLength = length;
    } else {
      current += unit;
      currentLength += length;
    }
  }
  flush();
  if (
    parts.length > contextItemMaximumParts ||
    parts.some((part) => !hasText(part)) ||
    parts.join("") !== content
  )
    throw new SimulatedSyncFailure("split_refused");
  return Object.freeze(parts);
}

/** The catalogue code of the ask the connector described with this text, in this scope. */
export function askCodeFor(askText: string, scope: "company" | "role"): string {
  const entry = contextAskCatalogue.find(
    (candidate) => candidate.text === askText && candidate.scope === scope,
  );
  if (entry === undefined) throw new SimulatedSyncFailure("unknown_ask");
  return entry.code;
}

export const submitOutcomes = [
  "accepted",
  "received",
  "duplicate",
  "ask_closed",
  "source_not_allowed",
  "too_large",
  "limit_reached",
  "not_found",
  "part_conflict",
  "idempotency_conflict",
  "invalid_request",
] as const;
export type SubmitOutcome = (typeof submitOutcomes)[number];

export const askResultOutcomes = [
  "found",
  "nothing_found",
  "source_unavailable",
  "declined",
] as const;
export type AskResultOutcome = (typeof askResultOutcomes)[number];

export type OpenRequestAsk = Readonly<{ askId: string; askCode: string }>;

export type OpenRequest = Readonly<{
  requestId: string;
  scope: "company" | "role";
  roleTitle: string | null;
  roleReference: string | null;
  asks: readonly OpenRequestAsk[];
}>;

export type PlannedSubmission = Readonly<{
  fixtureKey: string;
  askId: string;
  askCode: string;
  roleReference: string | null;
  kind: ContextItemKind;
  sourceGroup: ClientContextSourceGroup;
  originLabel: string;
  title: string;
  sourceDate: string | null;
  /** Shared by the parts of a long item, and absent for an item sent in one part. */
  itemKey: string | null;
  parts: readonly string[];
}>;

export type PlannedRequest = Readonly<{
  requestId: string;
  asks: readonly OpenRequestAsk[];
  submissions: readonly PlannedSubmission[];
}>;

export type SyncCorpus = Readonly<{
  roles: readonly Readonly<{
    key: ClientContextSyncRoleKey;
    title: string;
  }>[];
  items: readonly ClientContextSyncFixture[];
}>;

export type PlanOptions = Readonly<{
  partCharacters: number;
  /** Makes an item key unique to one run, so a later run's copy is a duplicate and not a replay. */
  runId: string;
  /** Fixtures an earlier round of this run already sent. */
  alreadySent?: ReadonlySet<string>;
}>;

/**
 * Which corpus Role each Role of the Company is, by exact title first and then in order. A Role of
 * the Company that no corpus Role is left for maps to nothing, and a corpus Role with no Role of the
 * Company is not sent.
 */
function corpusRoleByReference(
  requests: readonly OpenRequest[],
  roles: SyncCorpus["roles"],
): ReadonlyMap<string, ClientContextSyncRoleKey> {
  const seen = new Map<string, string | null>();
  for (const request of requests)
    if (request.scope === "role" && request.roleReference !== null)
      if (!seen.has(request.roleReference))
        seen.set(request.roleReference, request.roleTitle);
  const assigned = new Map<string, ClientContextSyncRoleKey>();
  const used = new Set<ClientContextSyncRoleKey>();
  for (const [reference, title] of seen) {
    const match = roles.find(
      (role) => role.title === title && !used.has(role.key),
    );
    if (match !== undefined) {
      assigned.set(reference, match.key);
      used.add(match.key);
    }
  }
  for (const reference of seen.keys()) {
    if (assigned.has(reference)) continue;
    const next = roles.find((role) => !used.has(role.key));
    if (next !== undefined) {
      assigned.set(reference, next.key);
      used.add(next.key);
    }
  }
  return assigned;
}

/**
 * What to send for the asks that are open: for each request in the order given, the items of the
 * corpus that this connection sends, that answer an ask of that request and that no request has
 * taken yet. A request for a Role with no corpus Role gets no item and every ask reported as
 * nothing found.
 */
export function planSync(
  requests: readonly OpenRequest[],
  profile: ClientContextSyncProfile,
  corpus: SyncCorpus,
  options: PlanOptions,
): readonly PlannedRequest[] {
  const roleKeys = corpusRoleByReference(requests, corpus.roles);
  const taken = new Set(options.alreadySent ?? []);
  return requests.map((request) => {
    const target =
      request.scope === "company"
        ? "company"
        : request.roleReference === null
          ? undefined
          : roleKeys.get(request.roleReference);
    const submissions: PlannedSubmission[] = [];
    if (target !== undefined)
      for (const fixture of corpus.items) {
        if (fixture.expected[profile] === undefined || taken.has(fixture.key))
          continue;
        const inScope =
          target === "company"
            ? fixture.scope === "company"
            : fixture.scope !== "company" && fixture.scope.role === target;
        const ask = request.asks.find(
          (candidate) => candidate.askCode === fixture.answers,
        );
        if (!inScope || ask === undefined) continue;
        const parts = splitIntoParts(fixture.content, options.partCharacters);
        taken.add(fixture.key);
        submissions.push({
          fixtureKey: fixture.key,
          askId: ask.askId,
          askCode: ask.askCode,
          roleReference:
            request.scope === "role" ? request.roleReference : null,
          kind: fixture.kind,
          sourceGroup: fixture.sourceGroup,
          originLabel: fixture.originLabel,
          title: fixture.title,
          sourceDate: fixture.sourceDatedOn,
          itemKey: parts.length > 1 ? `${options.runId}:${fixture.key}` : null,
          parts,
        });
      }
    return {
      requestId: request.requestId,
      asks: request.asks,
      submissions,
    };
  });
}

export type ItemIntake = Readonly<{ askId: string; outcome: SubmitOutcome }>;
export type AskResult = Readonly<{ askId: string; outcome: AskResultOutcome }>;

const foundOutcomes: ReadonlySet<SubmitOutcome> = new Set([
  "accepted",
  "duplicate",
  "ask_closed",
]);

/**
 * What to report for each ask of one request. An ask is found when any of its items was stored or
 * was a repeat of text the connector already held, unavailable when it had items and the connector
 * refused every one for its source, and nothing found when it had none. Any other answer means the
 * run went wrong and no result is reported.
 */
export function finishOutcomes(
  asks: readonly OpenRequestAsk[],
  intakes: readonly ItemIntake[],
): readonly AskResult[] {
  return asks.map((ask) => {
    const own = intakes.filter((intake) => intake.askId === ask.askId);
    for (const intake of own)
      if (
        !foundOutcomes.has(intake.outcome) &&
        intake.outcome !== "source_not_allowed"
      )
        throw new SimulatedSyncFailure("unexpected_outcome");
    if (own.some((intake) => foundOutcomes.has(intake.outcome)))
      return { askId: ask.askId, outcome: "found" as const };
    return {
      askId: ask.askId,
      outcome:
        own.length > 0
          ? ("source_unavailable" as const)
          : ("nothing_found" as const),
    };
  });
}
