/**
 * What the sourcing chat agent remembers of the cards it showed in earlier
 * turns. A turn's components are stored with it, but only its reply, questions
 * and answers used to reach the model, so a company named only in a
 * `company_list` card was forgotten by the next message ("find SDRs at these
 * companies"). This reads the stored components back through the validated
 * component schema and renders the three the agent writes as information the
 * Member can refer to (`text`, `company_list`, `fact_list`) as bounded plain
 * text. Everything else is left out: a proposal is kept as the thread's own
 * persona, a question bundle is already carried as `questions`, suggested
 * actions are not facts, and run status and candidate cards are written by
 * code and may hold person data, which must never enter this memory.
 *
 * The text is model output replayed as data, and is sent under
 * `untrustedRequest` like every other earlier turn.
 *
 * Pure and deterministic: no clock, no fetch, no database.
 */

import {
  sourcingChatComponentSchema,
  type SourcingChatComponent,
} from "@provena/contracts";

/** How many characters the cards of earlier turns render to: at most
 * `perTurn` for one turn and `total` for all of them together (ten turns at the
 * per-turn bound would be several times the total). */
export type RecentTurnCardsBounds = Readonly<{
  perTurn: number;
  total: number;
}>;

/** The bounds a turn pinned to a prompt before v26 was written for. */
export const recentTurnCardsFullBounds: RecentTurnCardsBounds = Object.freeze({
  perTurn: 1_500,
  total: 6_000,
});

/** The bounds of a turn pinned to a prompt that names `jobDescriptionCut`,
 * which sends the smaller input. */
export const recentTurnCardsCompactBounds: RecentTurnCardsBounds =
  Object.freeze({ perTurn: 1_000, total: 3_000 });

export const recentTurnCardsTruncationMarker = "[truncated]";
export const recentTurnCardsOmittedMarker =
  "[cards of this earlier turn omitted for length]";

/** The part of a stored turn this reads. */
export type RecentTurnCardsSource = Readonly<{
  components?: readonly SourcingChatComponent[] | null;
}>;

/**
 * The shown components of one stored `components_json`, read through the
 * component schema. A value that is not an array reads as none, and an element
 * the schema refuses is dropped on its own, so a turn stored before a schema
 * change still gives its readable cards.
 */
export function readRecentTurnComponents(
  value: unknown,
): readonly SourcingChatComponent[] | null {
  if (!Array.isArray(value)) return null;
  const components: SourcingChatComponent[] = [];
  for (const element of value) {
    const parsed = sourcingChatComponentSchema.safeParse(element);
    if (parsed.success) components.push(parsed.data);
  }
  return components.length === 0 ? null : Object.freeze(components);
}

/** One line of the agent's own words, with a markdown link reduced to its
 * label, since a link target is noise to the model and a citation can be long. */
function oneLine(value: string): string {
  return value
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
}

function renderComponent(component: SourcingChatComponent): string[] {
  switch (component.kind) {
    case "text":
      return component.paragraphs.map(oneLine);
    case "company_list":
      return [
        component.title === null
          ? "Companies shown:"
          : `Companies shown, ${oneLine(component.title)}:`,
        ...component.companies.map((company) => {
          const size =
            company.headcount === null
              ? ""
              : ` (about ${String(company.headcount)} employees)`;
          const note =
            company.note === null ? "" : `: ${oneLine(company.note)}`;
          return `- ${oneLine(company.name)}${size}${note}`;
        }),
      ];
    case "fact_list":
      return [
        component.title === null
          ? "Facts shown:"
          : `Facts shown, ${oneLine(component.title)}:`,
        ...component.facts.map(
          (fact) => `- ${oneLine(fact.label)}: ${oneLine(fact.value)}`,
        ),
      ];
    default:
      return [];
  }
}

function truncated(text: string, maximum: number): string {
  if (text.length <= maximum) return text;
  const room = maximum - recentTurnCardsTruncationMarker.length - 1;
  const cut = text.slice(0, Math.max(0, room));
  const lineEnd = cut.lastIndexOf("\n");
  const kept = (lineEnd > 0 ? cut.slice(0, lineEnd) : cut).replace(
    /[\uD800-\uDBFF]$/u,
    "",
  );
  return `${kept.trimEnd()}\n${recentTurnCardsTruncationMarker}`;
}

/** One turn's cards as plain text, cut at a line boundary at the per-turn
 * bound with a marker, or null when it shows none. */
export function renderRecentTurnCards(
  components: readonly SourcingChatComponent[] | null | undefined,
  bounds: RecentTurnCardsBounds = recentTurnCardsFullBounds,
): string | null {
  if (components === null || components === undefined) return null;
  const lines = components.flatMap(renderComponent);
  return lines.length === 0
    ? null
    : truncated(lines.join("\n"), bounds.perTurn);
}

/**
 * The rendered cards of every recent turn, oldest first, one entry per turn
 * (null for a turn that showed none). The overall bound is spent from the
 * newest turn backwards, since a reference such as "these companies" is to the
 * most recent cards: a turn that no longer fits is cut with a marker, and one
 * with no room at all reads as an omission marker rather than as nothing.
 */
export function renderRecentTurnsCards(
  turns: readonly RecentTurnCardsSource[],
  bounds: RecentTurnCardsBounds = recentTurnCardsFullBounds,
): readonly (string | null)[] {
  const rendered = turns.map((turn) =>
    renderRecentTurnCards(turn.components, bounds),
  );
  const result = [...rendered];
  let remaining = bounds.total;
  for (let index = rendered.length - 1; index >= 0; index -= 1) {
    const text = rendered[index];
    if (text === null || text === undefined) continue;
    if (text.length <= remaining) {
      remaining -= text.length;
    } else if (remaining >= 200) {
      result[index] = truncated(text, remaining);
      remaining = 0;
    } else {
      result[index] = recentTurnCardsOmittedMarker;
    }
  }
  return Object.freeze(result);
}
