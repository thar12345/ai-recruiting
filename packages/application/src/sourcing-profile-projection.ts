/**
 * The identity-stripped, model-facing profile projection F9's
 * `preview_people` tool introduced (`sourcing-chat-tools.ts`) and F13's
 * profile judge reuses for the same reason: display-neutral fields only --
 * never a name, LinkedIn URL, photo or provider id (owner decision).
 * `profileJson` schema v2 is exactly `sourcing-run-normalizer.ts`'s own
 * reading, so these keys already exclude every identity field.
 */
export function toModelPreviewSample(
  profileJson: Record<string, unknown>,
): unknown {
  return {
    currentCompanyName: profileJson.currentCompanyName ?? null,
    currentEmployment: profileJson.currentEmployment ?? [],
    currentTitle: profileJson.currentTitle ?? null,
    headline: profileJson.headline ?? null,
    location: profileJson.location ?? null,
    pastEmployment: profileJson.pastEmployment ?? [],
    schools: profileJson.schools ?? [],
  };
}
