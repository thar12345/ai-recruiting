import {
  contextAskCodesFor,
  contextAskCodesForSection,
  findContextAsk,
  type ContextAsk,
  type ContextAskScope,
} from "./client-context-ask.ts";
import { textContainsContactDetails } from "./contact-details.ts";
import {
  contextBrainSectionsFor,
  type ContextBrainCoverage,
  type ContextBrainSection,
} from "./context-brain.ts";

/**
 * Asking for what a Brain still lacks. Rules in code, not a model: the catalogue is short and the
 * mapping from an empty section to its asks is fixed (`contextAskCodesForSection`). The database
 * keeps the structure (one open gap follow-up and one open Member question per scope, one
 * follow-up per build); these rules decide which asks are worth sending.
 */

/** An ask answered or still unanswered this recently is not sent again. */
export const contextFollowUpSuppressionDays = 14;
/** A gap follow-up holds at most one request's worth of a scope's asks. */
export const contextFollowUpAsksMaximum = 9;
export const contextMemberQuestionMaximumCharacters = 500;
/**
 * A Member question's text is cleared this many days after its request was queued. The request, its
 * ask and its results stay as the history the rules above read.
 */
export const contextMemberQuestionRetentionDays = 90;
/** Member questions a status read lists, newest first. */
export const contextMemberQuestionHistoryMaximum = 10;

const millisecondsPerDay = 86_400_000;

/** What the database knows about one catalogue ask of a scope, from every request of the scope. */
export type ContextFollowUpAskHistory = Readonly<{
  askCode: string;
  /** When the ask was first queued in a request that can still be answered and has no result yet. */
  waitingSince: Date | null;
  lastFoundAt: Date | null;
  lastNothingFoundAt: Date | null;
  lastSourceUnavailableAt: Date | null;
  lastDeclinedAt: Date | null;
}>;

/** What an active connection last said it can reach. */
export type ContextFollowUpConnection = Readonly<{
  reportedSourceGroups: readonly string[] | null;
  sourcesReportedAt: Date | null;
}>;

export type ContextFollowUpSection = Readonly<{
  sectionKey: string;
  coverage: ContextBrainCoverage;
}>;

/** The stored state one plan or one status read decides from. Ids, codes, times and booleans. */
export type ContextFollowUpState = Readonly<{
  scope: ContextAskScope;
  /** Null when the Brain has no current version. */
  versionNumber: number | null;
  sections: readonly ContextFollowUpSection[];
  /** For a Role, whether the current version carries a seniority band. Null for a Company. */
  hasSeniorityBand: boolean | null;
  hasActiveConnection: boolean;
  connections: readonly ContextFollowUpConnection[];
  asks: readonly ContextFollowUpAskHistory[];
  openGapFollowUpId: string | null;
  openMemberQuestionId: string | null;
  /** The database's clock when the state was read. */
  readAt: Date;
}>;

export type ContextFollowUpGaps = Readonly<{
  /** The sections of the current version that no item covers, in section order. */
  sections: readonly ContextBrainSection[];
  /** A Role Brain whose version carries no seniority band. */
  seniorityBandMissing: boolean;
}>;

/**
 * The sections a Brain does not cover, in section order. A Brain with no version covers none, so all
 * of its sections are gaps. A Role without a band is flagged on its own, because later steps
 * cannot run without it, even when its seniority section has items.
 */
export function contextFollowUpGaps(
  state: ContextFollowUpState,
): ContextFollowUpGaps {
  const order = contextBrainSectionsFor(state.scope);
  const sections: ContextBrainSection[] =
    state.versionNumber === null
      ? [...order]
      : order.filter((key) =>
          state.sections.some(
            (section) =>
              section.sectionKey === key && section.coverage === "not_covered",
          ),
        );
  return {
    sections,
    seniorityBandMissing:
      state.scope === "role" && state.hasSeniorityBand === false,
  };
}

export type ContextAskSuppression =
  | Readonly<{ reason: "waiting"; at: Date; until: null }>
  | Readonly<{
      reason: "answered";
      outcome: "found" | "nothing_found" | "declined";
      at: Date;
      until: Date;
    }>
  | Readonly<{ reason: "source_unavailable"; at: Date; until: Date }>;

function plusSuppression(at: Date): Date {
  return new Date(
    at.getTime() + contextFollowUpSuppressionDays * millisecondsPerDay,
  );
}

/**
 * Why an ask should not be sent now, or null. In order: an ask already waiting; an ask answered
 * `found`, `nothing_found` or `declined` within 14 days of the latest such answer; an ask answered
 * `source_unavailable` within 14 days, unless an active connection has reported, after that
 * answer, a source group the ask usually draws on. The end of each window is exclusive.
 */
export function contextAskSuppression(
  history: ContextFollowUpAskHistory | null,
  connections: readonly ContextFollowUpConnection[],
  ask: ContextAsk,
  now: Date,
): ContextAskSuppression | null {
  if (history === null) return null;
  if (history.waitingSince !== null) {
    return { reason: "waiting", at: history.waitingSince, until: null };
  }
  let latest: {
    outcome: "found" | "nothing_found" | "declined";
    at: Date;
  } | null = null;
  for (const candidate of [
    { outcome: "found", at: history.lastFoundAt },
    { outcome: "nothing_found", at: history.lastNothingFoundAt },
    { outcome: "declined", at: history.lastDeclinedAt },
  ] as const) {
    if (
      candidate.at !== null &&
      (latest === null || candidate.at.getTime() > latest.at.getTime())
    ) {
      latest = { outcome: candidate.outcome, at: candidate.at };
    }
  }
  if (latest !== null) {
    const until = plusSuppression(latest.at);
    if (now.getTime() < until.getTime()) {
      return {
        reason: "answered",
        outcome: latest.outcome,
        at: latest.at,
        until,
      };
    }
  }
  const unavailableAt = history.lastSourceUnavailableAt;
  if (unavailableAt !== null) {
    const until = plusSuppression(unavailableAt);
    const lifted = connections.some(
      (connection) =>
        connection.sourcesReportedAt !== null &&
        connection.sourcesReportedAt.getTime() > unavailableAt.getTime() &&
        (connection.reportedSourceGroups ?? []).some((group) =>
          (ask.sourceGroups as readonly string[]).includes(group),
        ),
    );
    if (now.getTime() < until.getTime() && !lifted) {
      return { reason: "source_unavailable", at: unavailableAt, until };
    }
  }
  return null;
}

export type ContextFollowUpPlan = Readonly<{
  gaps: ContextFollowUpGaps;
  /** The asks worth sending, in catalogue order. */
  askCodes: readonly string[];
  suppressed: readonly Readonly<{
    askCode: string;
    reason: ContextAskSuppression["reason"];
    until: Date | null;
  }>[];
}>;

/**
 * Which catalogue asks the gaps call for. The candidates are the asks of every gap section plus, for
 * a Role with no band, the compensation and level ask; the waiting, 14-day and source rules still
 * apply to it. The result keeps catalogue order.
 *
 * This is also the loop guard. A follow-up whose asks all came back `nothing_found` suppresses them
 * for 14 days, so the next plan leaves them out, and a build caused by a follow-up's items asks only
 * for sections still empty whose asks pass the rules.
 */
export function planContextFollowUpAsks(
  state: ContextFollowUpState,
  now: Date,
): ContextFollowUpPlan {
  const gaps = contextFollowUpGaps(state);
  const wanted = new Set<string>();
  for (const key of gaps.sections) {
    for (const code of contextAskCodesForSection(state.scope, key)) {
      wanted.add(code);
    }
  }
  if (gaps.seniorityBandMissing) wanted.add("role_compensation_level");

  const askCodes: string[] = [];
  const suppressed: {
    askCode: string;
    reason: ContextAskSuppression["reason"];
    until: Date | null;
  }[] = [];
  for (const code of contextAskCodesFor(state.scope)) {
    if (!wanted.has(code)) continue;
    const ask = findContextAsk(code);
    if (ask === null) continue;
    const history = state.asks.find((entry) => entry.askCode === code) ?? null;
    const suppression = contextAskSuppression(
      history,
      state.connections,
      ask,
      now,
    );
    if (suppression === null) {
      askCodes.push(code);
    } else {
      suppressed.push({
        askCode: code,
        reason: suppression.reason,
        until: suppression.until,
      });
    }
  }
  return { gaps, askCodes, suppressed };
}

export type ContextMemberQuestionRefusal =
  "invalid_question" | "question_has_contact_details" | "question_names_tool";

export type NormalizedContextMemberQuestion =
  | Readonly<{ ok: true; text: string }>
  | Readonly<{ ok: false; reason: ContextMemberQuestionRefusal }>;

/**
 * Words that name a connector or a plugin. A question is a description of what Provena needs, never
 * an instruction to the client's assistant about how to get it. Matched as whole words, lower
 * case, wherever they stand, with the phrase and prefix entries below.
 */
export const contextMemberQuestionToolWords: readonly string[] = Object.freeze([
  "connector",
  "connectors",
  "mcp",
  "plugin",
  "plugins",
]);

/**
 * Words that name a tool but also appear in ordinary hiring questions ("Which integration partners
 * do they have?"). They are refused only in instruction phrasing: an instruction verb followed
 * within three words by one of them ("call the API", "use the tool").
 */
export const contextMemberQuestionToolInstructionWords: readonly string[] =
  Object.freeze([
    "tool",
    "tools",
    "integration",
    "integrations",
    "api",
    "apis",
  ]);

/** Phrases that name a tool call, matched as consecutive whole words. */
export const contextMemberQuestionToolPhrases: readonly string[] =
  Object.freeze(["function call", "function calls"]);

/** A name of Provena's own tools starts with this, matched anywhere in the text. */
export const contextMemberQuestionToolPrefix = "provena_";

/** Words that tell an assistant to act. One of these followed closely by a source name is refused. */
export const contextMemberQuestionInstructionVerbs: readonly string[] =
  Object.freeze([
    "use",
    "call",
    "run",
    "invoke",
    "open",
    "query",
    "search",
    "check",
    "look in",
  ]);

/** Product names of the places a client keeps its context. Matched as whole words or phrases. */
export const contextMemberQuestionSourceNames: readonly string[] =
  Object.freeze([
    "slack",
    "gmail",
    "google drive",
    "drive",
    "google docs",
    "notion",
    "confluence",
    "jira",
    "github",
    "hubspot",
    "salesforce",
    "granola",
    "otter",
    "fireflies",
    "zoom",
    "teams",
    "linkedin",
  ]);

/** How many words may lie between an instruction verb and the source name it points at. */
const instructionReachWords = 3;

/**
 * Control, Unicode format and default-ignorable characters. Zero-width, bidi and tag characters and
 * invisible marks such as the variation selectors hide text or split a word without showing.
 */
const hiddenCharacterPattern =
  /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
}

function phraseWords(phrase: string): string[] {
  return phrase.split(" ");
}

function matchesAt(
  tokens: readonly string[],
  index: number,
  phrase: string,
): number {
  const parts = phraseWords(phrase);
  return parts.every((part, offset) => tokens[index + offset] === part)
    ? parts.length
    : 0;
}

function namesATool(lowered: string, tokens: readonly string[]): boolean {
  if (lowered.includes(contextMemberQuestionToolPrefix)) return true;
  if (tokens.some((token) => contextMemberQuestionToolWords.includes(token))) {
    return true;
  }
  return tokens.some((_, index) =>
    contextMemberQuestionToolPhrases.some(
      (phrase) => matchesAt(tokens, index, phrase) > 0,
    ),
  );
}

/** An instruction verb followed within three words by one of the targets. */
function instructsAnyOf(
  tokens: readonly string[],
  targets: readonly string[],
): boolean {
  for (let index = 0; index < tokens.length; index += 1) {
    for (const verb of contextMemberQuestionInstructionVerbs) {
      const verbLength = matchesAt(tokens, index, verb);
      if (verbLength === 0) continue;
      const first = index + verbLength;
      for (
        let start = first;
        start < first + instructionReachWords && start < tokens.length;
        start += 1
      ) {
        if (targets.some((name) => matchesAt(tokens, start, name) > 0)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Text a question may not carry: the Context Brain's contact details (an email address, a phone-like
 * run of digits, a personal LinkedIn link) and any other link. The question goes to a client's model
 * and is stored as written, so it names no person's contact and sends no address to open.
 * `private.ask_client_assistant` and the ask table's text check repeat these patterns.
 */
function carriesContactDetails(text: string): boolean {
  return (
    textContainsContactDetails(text) ||
    /https?:\/\//iu.test(text) ||
    /\bwww\./iu.test(text)
  );
}

/**
 * A Member's question for the client's assistant: Unicode NFKC, line endings as LF, trimmed, 1 to
 * 500 characters, no control or Unicode format character but the line feed. A question with an
 * email address, a phone-like run of digits or a link is refused with `question_has_contact_details`.
 * Then the deny-list: a question that names a connector or plugin, or tells the assistant to use,
 * open or search a named source or a tool, is refused with `question_names_tool`. The list is a heuristic and the refusal is never a verdict on the
 * Member; the question is shown to the assistant as a person's, never as an instruction.
 */
export function normalizeContextMemberQuestion(
  raw: unknown,
): NormalizedContextMemberQuestion {
  if (typeof raw !== "string") return { ok: false, reason: "invalid_question" };
  const text = raw.normalize("NFKC").replace(/\r\n/gu, "\n").trim();
  const length = Array.from(text).length;
  if (
    length < 1 ||
    length > contextMemberQuestionMaximumCharacters ||
    hiddenCharacterPattern.test(text.replace(/\n/gu, ""))
  ) {
    return { ok: false, reason: "invalid_question" };
  }
  if (carriesContactDetails(text)) {
    return { ok: false, reason: "question_has_contact_details" };
  }
  const tokens = words(text);
  if (
    namesATool(text.toLowerCase(), tokens) ||
    instructsAnyOf(tokens, contextMemberQuestionSourceNames) ||
    instructsAnyOf(tokens, contextMemberQuestionToolInstructionWords)
  ) {
    return { ok: false, reason: "question_names_tool" };
  }
  return { ok: true, text };
}
