import type { SlackCallFailure, SlackResult } from "@provena/application";
import {
  slackApiErrorSchema,
  slackChatPostEphemeralResponseSchema,
  slackUsersListResponseSchema,
  slackViewsOpenResponseSchema,
} from "@provena/contracts";
import type { z } from "zod";

import { encodeSlackForm } from "./form.ts";

export const slackApiBaseUrl = "https://slack.com/api";

export type SlackFetch = typeof fetch;

/**
 * What one call leaves behind: the method, whether Slack accepted it, the
 * error token when it did not, and how long it took. No argument, response
 * body, identifier or the token is carried, so a sink can log it as is.
 */
export type SlackCallRecord = Readonly<{
  method: string;
  ok: boolean;
  error: string | null;
  elapsedMs: number;
}>;

export type SlackClientOptions = Readonly<{
  botToken: string;
  /**
   * The only transport. Injected by the composition root so the adapter never
   * reaches for a global, and so a test can serve fixtures without a socket.
   */
  fetchApi: SlackFetch;
  recordCall?: (call: SlackCallRecord) => void;
  /** Injected in tests. Production passes nothing and uses the wall clock. */
  now?: () => number;
}>;

/** Failure tokens this adapter produces itself; Slack's own arrive verbatim. */
export const slackClientErrors = Object.freeze({
  ratelimited: "ratelimited",
  responseNotJson: "response_not_json",
  responseMalformed: "response_malformed",
  transportFailed: "transport_failed",
});

export type SlackCall = <T>(
  method: string,
  payload: Readonly<Record<string, unknown>>,
  schema: z.ZodType<T>,
) => Promise<SlackResult<T>>;

export function failure(
  error: string,
  retryAfterSeconds?: number,
): SlackCallFailure {
  return Object.freeze(
    retryAfterSeconds === undefined
      ? { ok: false as const, error }
      : { ok: false as const, error, retryAfterSeconds },
  );
}

export function success<T>(value: T): SlackResult<T> {
  return Object.freeze({ ok: true as const, value });
}

export function mapResult<T, U>(
  result: SlackResult<T>,
  map: (value: T) => U,
): SlackResult<U> {
  return result.ok ? success(map(result.value)) : result;
}

function readRetryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  if (header === null || !/^\d+$/u.test(header)) return undefined;
  const seconds = Number(header);
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}

/**
 * One Web API call. The token travels in the `Authorization` header and
 * nowhere else: it is not in the URL, the body, any error this function
 * produces, or the call record. A transport failure is the injected fetch's
 * own error and is rethrown unchanged after the call is recorded; it carries
 * no header.
 */
export function createSlackCall(options: SlackClientOptions): SlackCall {
  const now = options.now ?? Date.now;
  const authorization = `Bearer ${options.botToken}`;

  return async (method, payload, schema) => {
    const startedAt = now();
    const record = (ok: boolean, error: string | null): void => {
      options.recordCall?.(
        Object.freeze({ method, ok, error, elapsedMs: now() - startedAt }),
      );
    };
    const finish = <T>(result: SlackResult<T>): SlackResult<T> => {
      record(result.ok, result.ok ? null : result.error);
      return result;
    };

    let response: Response;
    try {
      response = await options.fetchApi(`${slackApiBaseUrl}/${method}`, {
        method: "POST",
        headers: {
          authorization,
          "content-type": "application/x-www-form-urlencoded; charset=utf-8",
        },
        body: encodeSlackForm(payload),
      });
    } catch (error) {
      record(false, slackClientErrors.transportFailed);
      throw error;
    }
    if (response.status === 429) {
      return finish(
        failure(slackClientErrors.ratelimited, readRetryAfterSeconds(response)),
      );
    }
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      return finish(failure(slackClientErrors.responseNotJson));
    }
    const refused = slackApiErrorSchema.safeParse(body);
    if (refused.success) {
      return finish(failure(refused.data.error));
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return finish(failure(slackClientErrors.responseMalformed));
    }
    return finish(success(parsed.data));
  };
}

export function emptyToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === "" ? null : value;
}

/**
 * The calls the web deployable may make: the two an interaction
 * acknowledgement needs, and the one read the Company page's Add-a-person
 * search needs. They live beside the call core rather than in the full client
 * so `slack/interactive` carries exactly these and nothing that posts to a
 * channel.
 */
export function openViewWith(call: SlackCall) {
  return async (input: Readonly<{ triggerId: string; view: unknown }>) =>
    mapResult(
      await call(
        "views.open",
        { trigger_id: input.triggerId, view: input.view },
        slackViewsOpenResponseSchema,
      ),
      (value) => ({ viewId: value.view.id }),
    );
}

export function postEphemeralWith(call: SlackCall) {
  return async (
    input: Readonly<{ channelId: string; userId: string; text: string }>,
  ) =>
    mapResult(
      await call(
        "chat.postEphemeral",
        { channel: input.channelId, user: input.userId, text: input.text },
        slackChatPostEphemeralResponseSchema,
      ),
      () => ({}),
    );
}

/** Slack pages `users.list` two hundred at a time at most. */
const teamUsersPageSize = 200;
/** Slack's own bot user, listed on every team and never a person to invite. */
const slackbotUserId = "USLACKBOT";

/**
 * The installation workspace's people as a directory: deleted accounts, bots and Slackbot are
 * dropped, and so is anyone with neither a real nor a display name, because
 * the one screen this serves must never offer a raw user id as a person.
 */
export function listTeamUsersWith(call: SlackCall) {
  return async (input: Readonly<{ teamId: string; cursor?: string }>) =>
    mapResult(
      await call(
        "users.list",
        {
          team_id: input.teamId,
          limit: teamUsersPageSize,
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        },
        slackUsersListResponseSchema,
      ),
      (value) => ({
        users: value.members.flatMap((member) => {
          const realName = emptyToNull(
            member.real_name ?? member.profile?.real_name,
          );
          const displayName = emptyToNull(member.profile?.display_name);
          if (
            member.deleted === true ||
            member.is_bot === true ||
            member.id === slackbotUserId ||
            (realName === null && displayName === null)
          ) {
            return [];
          }
          return [
            Object.freeze({
              userId: member.id,
              teamId: emptyToNull(member.team_id),
              realName,
              displayName,
              title: emptyToNull(member.profile?.title),
            }),
          ];
        }),
        nextCursor: emptyToNull(value.response_metadata?.next_cursor),
      }),
    );
}
