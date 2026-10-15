import { AsyncLocalStorage } from "node:async_hooks";
import {
  reportReadDiagnostic,
  diagnoseReadFailure,
  type ReadDiagnosticReporter,
} from "@provena/application";
import { Pool, type PoolClient } from "pg";

type ConnectCallback = (
  error: Error | undefined,
  client: PoolClient | undefined,
  release: (error?: Error | boolean) => void,
) => void;

interface OperationScope {
  readonly operation: string;
  readonly report: ReadDiagnosticReporter | undefined;
}

/**
 * Measure checkout separately from inclusive query latency; never retain clients.
 *
 * The reporter travels with the query through `withOperation`, so one pool can
 * serve many requests that each report to their own sink. A checkout made
 * outside `withOperation`, or inside it without a reporter, reports nothing.
 */
export class ReadDiagnosticPool extends Pool {
  private readonly scope = new AsyncLocalStorage<OperationScope>();
  withOperation<T>(
    operation: string,
    report: ReadDiagnosticReporter | undefined,
    read: () => Promise<T>,
  ): Promise<T> {
    return this.scope.run({ operation, report }, read);
  }
  private async acquire(): Promise<PoolClient> {
    const scope = this.scope.getStore();
    if (scope?.report === undefined) return super.connect();
    const startedAt = performance.now();
    let client: PoolClient;
    try {
      client = await super.connect();
    } catch (error) {
      throw diagnoseReadFailure(
        error,
        scope.report,
        scope.operation,
        "acquisition",
        startedAt,
      );
    }
    reportReadDiagnostic(scope.report, {
      operation: "database_connection",
      stage: "acquisition",
      outcome: "success",
      elapsedMs: performance.now() - startedAt,
    });
    return client;
  }
  override connect(): Promise<PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    if (callback === undefined) return this.acquire();
    const scope = this.scope.getStore();
    if (scope?.report === undefined) {
      super.connect(callback);
      return;
    }
    const startedAt = performance.now();
    super.connect((error, client, release) => {
      if (error != null) {
        callback(
          diagnoseReadFailure(
            error,
            scope.report,
            scope.operation,
            "acquisition",
            startedAt,
          ),
          client,
          release,
        );
      } else {
        reportReadDiagnostic(scope.report, {
          operation: "database_connection",
          stage: "acquisition",
          outcome: "success",
          elapsedMs: performance.now() - startedAt,
        });
        callback(error, client, release);
      }
    });
  }
}
