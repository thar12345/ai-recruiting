import { AsyncLocalStorage } from "node:async_hooks";
import {
  reportReadDiagnostic,
  diagnoseReadFailure,
  type ReadDiagnosticReporter,
} from "@provena/application";
import { Pool, type PoolClient, type PoolConfig } from "pg";

type ConnectCallback = (
  error: Error | undefined,
  client: PoolClient | undefined,
  release: (error?: Error | boolean) => void,
) => void;

/** Measure checkout separately from inclusive query latency; never retain clients. */
export class ReadDiagnosticPool extends Pool {
  private readonly operation = new AsyncLocalStorage<string>();
  withOperation<T>(operation: string, read: () => Promise<T>): Promise<T> {
    return this.operation.run(operation, read);
  }
  constructor(
    config: PoolConfig,
    private readonly report: ReadDiagnosticReporter,
  ) {
    super(config);
  }
  private async acquire(): Promise<PoolClient> {
    const startedAt = performance.now();
    let client: PoolClient;
    try {
      client = await super.connect();
    } catch (error) {
      throw diagnoseReadFailure(
        error,
        this.report,
        this.operation.getStore() ?? "database_connection",
        "acquisition",
        startedAt,
      );
    }
    reportReadDiagnostic(this.report, {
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
    const startedAt = performance.now();
    super.connect((error, client, release) => {
      if (error != null) {
        callback(
          diagnoseReadFailure(
            error,
            this.report,
            this.operation.getStore() ?? "database_connection",
            "acquisition",
            startedAt,
          ),
          client,
          release,
        );
      } else {
        reportReadDiagnostic(this.report, {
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
