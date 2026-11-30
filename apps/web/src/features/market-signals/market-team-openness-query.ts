import {
  marketSignalFunctionKeys,
  type MarketSignalFunctionKey,
} from "@provena/domain";

/**
 * Reads `?team=` of a company page. A team that is missing, repeated or not one of the teams a
 * signal can name is no choice, so a mistyped address still shows the whole page and asks for one.
 */
export function parseMarketTeamChoice(
  searchParams: Readonly<Record<string, string | string[] | undefined>>,
): MarketSignalFunctionKey | null {
  const value = searchParams.team;
  return typeof value === "string" &&
    (marketSignalFunctionKeys as readonly string[]).includes(value)
    ? (value as MarketSignalFunctionKey)
    : null;
}

/** The address of a company page with a team chosen. */
export function marketTeamOpennessHref(
  path: string,
  team: MarketSignalFunctionKey,
): string {
  return `${path}?${new URLSearchParams({ team }).toString()}`;
}
