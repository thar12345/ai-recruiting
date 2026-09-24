import { afterEach, describe, expect, it, vi } from "vitest";
import { parseWorkflowsEnv } from "../src/internal/runtime-env.ts";
import { parseWorkflowsReadinessEnv } from "../src/internal/workflows-readiness-env.ts";
import { hostedWorkflowsEnv, localWorkflowsEnv } from "./fixtures.ts";
const sendId = "00000000-0000-4000-8000-000000000001";
const expiresAt = "2026-09-19T12:20:00.000Z";
const selected = {
  TRIAGE_REPLY_DRILL_SEND_ID: sendId,
  TRIAGE_REPLY_DRILL_EXPIRES_AT: expiresAt,
};
afterEach(() => vi.useRealTimers());
describe.each([parseWorkflowsEnv, parseWorkflowsReadinessEnv])(
  "bounded reply drill config",
  (parse) => {
    it("permits the same bounded drill locally with a loopback database", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-19T12:00:00.000Z"));
      expect(parse(localWorkflowsEnv)).not.toHaveProperty("triageReplyDrill");
      expect(
        parse({ ...localWorkflowsEnv, ...selected }).triageReplyDrill,
      ).toEqual({ sendId, expiresAt });
      vi.setSystemTime(new Date("2026-09-20T12:00:00.000Z"));
      expect(
        parse({ ...localWorkflowsEnv, ...selected }).triageReplyDrill,
      ).toEqual({ sendId, expiresAt });
      expect(() =>
        parse({
          ...localWorkflowsEnv,
          ...selected,
          WORKER_DATABASE_URL: hostedWorkflowsEnv.WORKER_DATABASE_URL,
        }),
      ).toThrow("TRIAGE_REPLY_DRILL_SEND_ID/TRIAGE_REPLY_DRILL_EXPIRES_AT");
    });
    it("defaults off; exact staging selection survives expiry without becoming unrestricted", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-19T12:00:00.000Z"));
      expect(parse(hostedWorkflowsEnv)).not.toHaveProperty("triageReplyDrill");
      expect(
        parse({ ...hostedWorkflowsEnv, ...selected }).triageReplyDrill,
      ).toEqual({ sendId, expiresAt });
      vi.setSystemTime(new Date("2026-09-20T12:00:00.000Z"));
      expect(
        parse({ ...hostedWorkflowsEnv, ...selected }).triageReplyDrill,
      ).toEqual({ sendId, expiresAt });
    });
    it.each([
      { APP_ENV: "production" },
      { APP_ENV: "local" },
      { APP_ENV: "test" },
      { TRIAGE_REPLY_DRILL_SEND_ID: "" },
      { TRIAGE_REPLY_DRILL_EXPIRES_AT: "" },
      { TRIAGE_REPLY_DRILL_SEND_ID: "private-invalid-value" },
      { TRIAGE_REPLY_DRILL_EXPIRES_AT: "2026-09-19T12:31:00.000Z" },
      { TRIAGE_REPLY_DRILL_EXPIRES_AT: "not-a-date" },
    ])("rejects invalid selection %j", (change) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-19T12:00:00.000Z"));
      expect(() =>
        parse({ ...hostedWorkflowsEnv, ...selected, ...change }),
      ).toThrow("TRIAGE_REPLY_DRILL_SEND_ID/TRIAGE_REPLY_DRILL_EXPIRES_AT");
    });
  },
);
