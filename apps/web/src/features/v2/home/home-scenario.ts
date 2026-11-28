export type HomeScenario = "default" | "loading" | "empty" | "error";

/** Reads `?state=` for the Home preview states; anything unknown is the default. */
export function parseHomeScenario(
  value: string | string[] | undefined,
): HomeScenario {
  if (value === "loading" || value === "empty" || value === "error") {
    return value;
  }

  return "default";
}
