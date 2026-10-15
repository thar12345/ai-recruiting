import { z } from "zod";

/**
 * What `GET /api/shell/badges` answers: the two sidebar counts and the time
 * they were read. A count is null when its gate is closed, when it is zero, or
 * when its read failed, which is never drawn as zero. The server and the
 * browser both import this file, so it carries no server-only code.
 */
const count = z.number().int().min(1).nullable();

export const shellBadgesResponseSchema = z.strictObject({
  readAt: z.number().int().min(0),
  tasksOpen: count,
  triageUnread: count,
});

export type ShellBadgesResponse = z.infer<typeof shellBadgesResponseSchema>;

export const shellBadgesPath = "/api/shell/badges";
