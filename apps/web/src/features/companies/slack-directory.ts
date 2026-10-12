import type { SlackResult, SlackTeamUser } from "@provena/application";

import type { SlackDirectoryPerson } from "@/features/companies/slack-channel-action-state";

/**
 * The Provena installation workspace's people, as the Add-a-person search reads them.
 *
 * The list is provider data, not durable state: it is held in process for a
 * minute per team so a CPL's repeated searches never reach Slack per keystroke,
 * and it is lost on restart without consequence. Filtering happens here on the
 * whole list, so Slack sees at most one listing per team per minute however
 * many queries are typed.
 */

export const slackDirectoryCacheTtlMs = 60_000;
/** Five pages of two hundred: more than any client team this product serves. */
export const slackDirectoryMaximumPages = 5;
export const slackDirectoryMaximumResults = 20;
export const slackDirectoryMaximumQueryLength = 80;
const maximumCachedTeams = 50;

export type SlackDirectoryLister = (
  input: Readonly<{ teamId: string; cursor?: string }>,
) => Promise<
  SlackResult<
    Readonly<{ users: readonly SlackTeamUser[]; nextCursor: string | null }>
  >
>;

type CachedDirectory = Readonly<{
  expiresAt: number;
  people: readonly SlackDirectoryPerson[];
}>;

export type SlackDirectoryCache = Map<string, CachedDirectory>;

export function createSlackDirectoryCache(): SlackDirectoryCache {
  return new Map();
}

async function listWholeTeam(
  list: SlackDirectoryLister,
  teamId: string,
): Promise<readonly SlackDirectoryPerson[] | null> {
  const people: SlackDirectoryPerson[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < slackDirectoryMaximumPages; page += 1) {
    const result = await list(
      cursor === undefined ? { teamId } : { teamId, cursor },
    );
    if (!result.ok) return null;
    for (const user of result.value.users) {
      if (user.teamId !== teamId) continue;
      const name = user.realName ?? user.displayName;
      // The adapter drops a nameless user already; a fake port may not.
      if (name === null) continue;
      people.push(
        Object.freeze({ name, title: user.title, userId: user.userId }),
      );
    }
    if (result.value.nextCursor === null) break;
    cursor = result.value.nextCursor;
  }
  return Object.freeze(people);
}

/**
 * The team's people from the cache, or from one bounded listing when the
 * cache has none fresh. A listing Slack refuses is not cached, so the next
 * search asks again rather than remembering a failure for a minute.
 */
export async function loadSlackTeamDirectory(
  cache: SlackDirectoryCache,
  list: SlackDirectoryLister,
  teamId: string,
  now: number,
): Promise<readonly SlackDirectoryPerson[] | null> {
  const cached = cache.get(teamId);
  if (cached !== undefined && cached.expiresAt > now) return cached.people;
  const people = await listWholeTeam(list, teamId);
  if (people === null) return null;
  if (cache.size >= maximumCachedTeams && !cache.has(teamId)) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(teamId, { expiresAt: now + slackDirectoryCacheTtlMs, people });
  return people;
}

/**
 * Case-insensitive substring match on the name or title. An empty query lists
 * the first people as Slack ordered them, so a small team is browsable
 * without typing.
 */
export function filterSlackDirectory(
  people: readonly SlackDirectoryPerson[],
  query: string,
): readonly SlackDirectoryPerson[] {
  const needle = query.trim().toLowerCase();
  const matches =
    needle === ""
      ? people
      : people.filter(
          (person) =>
            person.name.toLowerCase().includes(needle) ||
            (person.title?.toLowerCase().includes(needle) ?? false),
        );
  return Object.freeze(matches.slice(0, slackDirectoryMaximumResults));
}
