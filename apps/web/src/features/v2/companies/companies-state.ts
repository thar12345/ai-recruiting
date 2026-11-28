export type CompaniesState = "default" | "empty" | "unavailable";

/** The preview state `?state=` asks for. Anything else shows the sample companies. */
export function parseCompaniesState(
  value: string | readonly string[] | undefined,
): CompaniesState {
  return value === "empty" || value === "unavailable" ? value : "default";
}
