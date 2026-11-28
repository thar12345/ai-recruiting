import {
  normaliseV2ChatPrompt,
  type V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import { v2ChatScriptedTurns } from "@/features/v2/sample-data/chat";

import { turnFocusMatches, type ChatFocus } from "./chat-focus";

/**
 * The scripted turn that answers a prompt, or `null` when the fallback reply
 * should. A prompt equal to an example (after `normaliseV2ChatPrompt`) wins
 * outright. Otherwise the first turn with a matching pattern wins, but a turn
 * whose focus is the current focus goes ahead of one that is not. There is no
 * scoring, so the same prompt and focus always give the same answer.
 */
export function matchV2ChatTurn(
  prompt: string,
  focus?: ChatFocus,
  turns: readonly V2ScriptedTurn[] = v2ChatScriptedTurns,
): V2ScriptedTurn | null {
  const normalised = normaliseV2ChatPrompt(prompt);

  if (normalised === "") return null;

  const exact = turns.find(({ examples }) =>
    examples.some((example) => normaliseV2ChatPrompt(example) === normalised),
  );

  if (exact !== undefined) return exact;

  const matching = turns.filter(({ patterns }) =>
    patterns.some((pattern) => pattern.test(prompt)),
  );

  return (
    matching.find((turn) => turnFocusMatches(turn.focus, focus)) ??
    matching[0] ??
    null
  );
}
