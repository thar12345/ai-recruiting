import * as Sentry from "@sentry/nextjs";
import { Middleware } from "inngest";

import { runWithObservabilityContext } from "@provena/observability";

import { workflowsLogger } from "../observability";

function runMetadata(
  ctx: Middleware.OnRunStartArgs["ctx"],
  fn: Middleware.OnRunStartArgs["fn"],
) {
  return {
    attempt: ctx.attempt,
    function_id: fn.id(),
    function_name: fn.name,
    ...(ctx.maxAttempts === undefined ? {} : { max_attempts: ctx.maxAttempts }),
    ...(ctx.requestId === undefined ? {} : { request_id: ctx.requestId }),
    run_id: ctx.runId,
  };
}

export class WorkflowObservabilityMiddleware extends Middleware.BaseMiddleware {
  readonly id = "workflow-observability";

  override onRunStart({ ctx, fn }: Middleware.OnRunStartArgs): void {
    workflowsLogger.info(runMetadata(ctx, fn), "workflow_started");
  }

  override onRunComplete({ ctx, fn }: Middleware.OnRunCompleteArgs): void {
    workflowsLogger.info(runMetadata(ctx, fn), "workflow_completed");
  }

  override onRunError({
    ctx,
    error,
    fn,
    isFinalAttempt,
  }: Middleware.OnRunErrorArgs): void {
    const metadata = {
      ...runMetadata(ctx, fn),
      final_attempt: isFinalAttempt,
    };

    if (!isFinalAttempt) {
      workflowsLogger.warn(metadata, "workflow_retrying");
      return;
    }

    workflowsLogger.error(metadata, "workflow_failed");
    Sentry.withScope((scope) => {
      scope.setContext("inngest", metadata);
      Sentry.captureException(error);
    });
  }

  override wrapFunctionHandler({
    ctx,
    next,
  }: Middleware.WrapFunctionHandlerArgs): Promise<unknown> {
    return runWithObservabilityContext(
      {
        correlation_id: ctx.runId,
        inngest_run_id: ctx.runId,
        request_id: ctx.requestId ?? ctx.runId,
      },
      next,
    );
  }
}
