// @vitest-environment node

import type { Middleware } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { currentObservabilityContext } from "@provena/observability";

const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
  scope: { setContext: vi.fn() },
}));

const logger = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: sentry.captureException,
  withScope: vi.fn((operation: (scope: typeof sentry.scope) => void) =>
    operation(sentry.scope),
  ),
}));

vi.mock("../observability", () => ({
  workflowsLogger: logger,
}));

import { WorkflowObservabilityMiddleware } from "./observability-middleware";

const ctx = {
  attempt: 1,
  maxAttempts: 3,
  requestId: "request-456",
  runId: "run-123",
} as unknown as Middleware.OnRunErrorArgs["ctx"];

const fn = {
  id: () => "provena-workflows-infrastructure-canary",
  name: "Infrastructure canary",
} as unknown as Middleware.OnRunErrorArgs["fn"];

const metadata = {
  attempt: 1,
  function_id: "provena-workflows-infrastructure-canary",
  function_name: "Infrastructure canary",
  max_attempts: 3,
  request_id: "request-456",
  run_id: "run-123",
};

function middleware(): WorkflowObservabilityMiddleware {
  return new WorkflowObservabilityMiddleware({
    client: {} as never,
  });
}

describe("workflow observability middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("adds run correlation while the function handler executes", async () => {
    const activeContext = await middleware().wrapFunctionHandler({
      ctx,
      fn,
      next: async () => currentObservabilityContext(),
    });

    expect(activeContext).toEqual({
      correlation_id: "run-123",
      inngest_run_id: "run-123",
      request_id: "request-456",
    });
  });

  it("logs start and completion without event or output payloads", () => {
    const observer = middleware();

    observer.onRunStart({ ctx, fn });
    observer.onRunComplete({ ctx, fn, output: { private: "not logged" } });

    expect(logger.info).toHaveBeenNthCalledWith(
      1,
      metadata,
      "workflow_started",
    );
    expect(logger.info).toHaveBeenNthCalledWith(
      2,
      metadata,
      "workflow_completed",
    );
  });

  it("logs a retry without capturing the exception", () => {
    const error = new Error("retry-safe test failure");

    middleware().onRunError({
      ctx,
      error,
      fn,
      isFinalAttempt: false,
    });

    expect(logger.warn).toHaveBeenCalledWith(
      { ...metadata, final_attempt: false },
      "workflow_retrying",
    );
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("captures only a final-attempt exception with safe run metadata", () => {
    const error = new Error("final test failure");
    const finalMetadata = { ...metadata, final_attempt: true };

    middleware().onRunError({
      ctx,
      error,
      fn,
      isFinalAttempt: true,
    });

    expect(logger.error).toHaveBeenCalledWith(finalMetadata, "workflow_failed");
    expect(sentry.scope.setContext).toHaveBeenCalledWith(
      "inngest",
      finalMetadata,
    );
    expect(sentry.captureException).toHaveBeenCalledWith(error);
  });
});
