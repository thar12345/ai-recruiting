/**
 * Version numbers for prompt rows that local tests insert.
 *
 * Reviewed prompts are numbered sequentially by seed migrations, and no runtime
 * role may delete a prompt row. A test prompt numbered after the current
 * reviewed row therefore keeps that number, and the next reviewed seed
 * migration then refuses on `ai_prompt_versions_capability_version_key`. Test
 * prompts take their numbers from a range no reviewed row will reach instead.
 */
export const syntheticPromptVersionFloor = 1_000_000_000;

const identifierPrefixPattern = /^[0-9a-f]{7}/u;

/** A per-run number in the reserved range, derived from the prompt's own UUID. */
export function syntheticPromptVersionNumber(promptId: string): number {
  if (!identifierPrefixPattern.test(promptId)) {
    throw new Error("A synthetic prompt version needs a UUID identifier.");
  }
  return (
    syntheticPromptVersionFloor + Number.parseInt(promptId.slice(0, 7), 16)
  );
}
