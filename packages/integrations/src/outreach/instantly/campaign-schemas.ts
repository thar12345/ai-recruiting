import { z } from "zod";
import type { SendingPage, SendingPageRequest } from "@provena/application";
import { refuseResponse } from "./campaign-runner.ts";

export const providerId = z.uuid();
// Pagination tokens are opaque: the Email endpoint also returns timestamp
// cursors. Preserve bytes; UUID validation belongs to resource identifiers.
export const cursorToken = z.string().min(1).max(2048);
export const address = z.email().max(320);
export const timestamp = z.iso.datetime({ offset: true });
export const dayString = z.iso.date();
export const count = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
export const pageRequest = z.object({
  cursor: cursorToken.nullable(),
  limit: z.number().int().min(1).max(100),
  previousCursors: z.array(cursorToken).max(10000),
});
export const httpsUrl = z
  .url({ protocol: /^https$/ })
  .max(2048)
  .refine((s) => {
    const url = new URL(s);
    return url.username === "" && url.password === "" && url.hash === "";
  });
export const day = z
  .object({
    policyDay: dayString,
    timezone: z
      .string()
      .min(1)
      .max(100)
      .refine((s) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: s });
          return true;
        } catch {
          return false;
        }
      }),
    from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    totalDailyLimit: z.number().int().min(1).max(150),
  })
  .refine((s) => s.from < s.to);
export const sequences = z.tuple([
  z.object({
    steps: z
      .array(
        z.object({
          type: z.literal("email"),
          delay: z.number().int().min(0).max(14),
          delay_unit: z.literal("days"),
          variants: z.tuple([
            z.object({
              subject: z.string().max(200),
              body: z.string().min(1).max(10000),
            }),
          ]),
        }),
      )
      .min(2)
      .max(3),
  }),
]);
export function pageSchema<T>(item: z.ZodType<T>) {
  return z.object({
    items: z.array(item).max(100),
    next_starting_after: cursorToken.nullish(),
    has_more: z.boolean().optional(),
  });
}
export function mapPage<T extends Readonly<{ id: string }>>(
  request: SendingPageRequest,
  response: Readonly<{
    items: readonly T[];
    next_starting_after?: string | null | undefined;
    has_more?: boolean | undefined;
  }>,
): SendingPage<T> {
  const next = response.next_starting_after ?? null;
  if (
    response.items.length > request.limit ||
    new Set(response.items.map((item) => item.id)).size !==
      response.items.length ||
    (next !== null &&
      (next === request.cursor ||
        request.previousCursors.includes(next) ||
        response.items.length === 0)) ||
    (response.has_more === true && next === null) ||
    (response.has_more === false && next !== null)
  )
    refuseResponse();
  return Object.freeze({
    items: response.items,
    nextCursor: next,
    pagination: next === null ? "exhausted" : "more",
  });
}
