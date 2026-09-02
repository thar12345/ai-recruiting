import {
  describeSendingInfrastructureCall,
  type BackgroundJobLookup,
  type BackgroundJobState,
  type DomainAvailability,
  type DomainLookup,
  type DomainOrderRequest,
  type MailboxConfiguration,
  type MailboxObservation,
  type MailboxSelection,
  type OrderedAccount,
  type OrderedDomain,
  type OrderPlacement,
  type OrderSimulation,
  type ProviderCallContext,
  type SendingInfrastructureCallDescription,
  type SendingInfrastructureCallFailure,
  type SendingInfrastructureCallInputs,
  type SendingInfrastructureCallOutcome,
  type SendingInfrastructureHealth,
  type SendingInfrastructureMethod,
  type SendingInfrastructurePort,
  type WarmupAnalytics,
  type WarmupEnablement,
} from "@provena/application";

/**
 * The accepted value each port method produces, keyed the same way as the
 * inputs so a script and a call can be typed against one method name.
 */
export type SendingInfrastructureCallResults = Readonly<{
  checkDomainAvailability: DomainAvailability;
  configureMailbox: null;
  enableWarmup: WarmupEnablement;
  listOrderedAccounts: readonly OrderedAccount[];
  listOrderedDomains: readonly OrderedDomain[];
  placeDomainOrder: OrderPlacement;
  probe: SendingInfrastructureHealth;
  readBackgroundJob: BackgroundJobState;
  readMailboxes: readonly MailboxObservation[];
  readWarmupAnalytics: readonly WarmupAnalytics[];
  simulateDomainOrder: OrderSimulation;
  suggestSimilarDomains: readonly string[];
}>;

export type SendingInfrastructureLedgerEntry = Readonly<{
  context: ProviderCallContext;
  /** What telemetry would see. Never the input itself. */
  description: SendingInfrastructureCallDescription;
  method: SendingInfrastructureMethod;
}>;

type ScriptQueues = {
  [M in SendingInfrastructureMethod]: SendingInfrastructureCallOutcome<
    SendingInfrastructureCallResults[M]
  >[];
};

type Defaults = {
  [M in SendingInfrastructureMethod]: (
    input: SendingInfrastructureCallInputs[M],
  ) => SendingInfrastructureCallResults[M];
};

function accepted<T>(value: T): SendingInfrastructureCallOutcome<T> {
  return Object.freeze({ outcome: "accepted" as const, value });
}

/**
 * A sending-infrastructure provider whose every answer is scripted. Each
 * method has its own queue, replayed in order; an empty queue answers with the
 * happy path derived from the input, so a test scripts only the behavior it is
 * about. The ledger records what crossed the port in the form telemetry is
 * allowed to see, which is how a test proves the redaction rather than the
 * absence of a leak it happened to look for.
 */
export class FakeSendingInfrastructureProvider implements SendingInfrastructurePort {
  readonly provider = "instantly" as const;
  readonly calls: SendingInfrastructureLedgerEntry[] = [];

  #failNext: SendingInfrastructureCallFailure | null = null;

  readonly #queues: ScriptQueues = {
    checkDomainAvailability: [],
    configureMailbox: [],
    enableWarmup: [],
    listOrderedAccounts: [],
    listOrderedDomains: [],
    placeDomainOrder: [],
    probe: [],
    readBackgroundJob: [],
    readMailboxes: [],
    readWarmupAnalytics: [],
    simulateDomainOrder: [],
    suggestSimilarDomains: [],
  };

  readonly #defaults: Defaults = {
    checkDomainAvailability: ({ domainName }) =>
      Object.freeze({ available: true, domainName }),
    configureMailbox: () => null,
    enableWarmup: () => Object.freeze({ jobId: "fake-warmup-job" }),
    listOrderedAccounts: () => Object.freeze([]),
    listOrderedDomains: () => Object.freeze([]),
    placeDomainOrder: ({ mailboxes }) =>
      Object.freeze({
        accountsOrdered: mailboxes.length,
        domainsOrdered: 1,
        placed: true,
      }),
    probe: () =>
      Object.freeze({
        capabilities: Object.freeze(["order", "read_mailboxes", "warmup"]),
        observedAt: new Date(0),
        planCode: null,
        reachable: true,
      }),
    readBackgroundJob: ({ jobId }) =>
      Object.freeze({ jobId, progress: 100, status: "succeeded" }),
    readMailboxes: () => Object.freeze([]),
    readWarmupAnalytics: () => Object.freeze([]),
    simulateDomainOrder: ({ mailboxes }) =>
      Object.freeze({
        accountsOrdered: mailboxes.length,
        domainsOrdered: 1,
        valid: true,
      }),
    suggestSimilarDomains: () => Object.freeze([]),
  };

  /** Queue the next outcome for one method. Call again to script a sequence. */
  script<M extends SendingInfrastructureMethod>(
    method: M,
    outcome: SendingInfrastructureCallOutcome<
      SendingInfrastructureCallResults[M]
    >,
  ): void {
    this.#queues[method].push(outcome);
  }

  behaveOnSimulate(
    outcome: SendingInfrastructureCallOutcome<OrderSimulation>,
  ): void {
    this.script("simulateDomainOrder", outcome);
  }

  behaveOnPlaceOrder(
    outcome: SendingInfrastructureCallOutcome<OrderPlacement>,
  ): void {
    this.script("placeDomainOrder", outcome);
  }

  behaveOnReadMailboxes(
    outcome: SendingInfrastructureCallOutcome<readonly MailboxObservation[]>,
  ): void {
    this.script("readMailboxes", outcome);
  }

  /**
   * Fail the next call, whichever method it is, then resume the scripts. This
   * is how a test reproduces a deadline or a rate limit landing on a step
   * without knowing which call that step makes first.
   */
  failNextWith(outcome: SendingInfrastructureCallFailure): void {
    this.#failNext = outcome;
  }

  async #answer<M extends SendingInfrastructureMethod>(
    method: M,
    input: SendingInfrastructureCallInputs[M],
    context: ProviderCallContext,
  ): Promise<
    SendingInfrastructureCallOutcome<SendingInfrastructureCallResults[M]>
  > {
    this.calls.push(
      Object.freeze({
        context,
        description: describeSendingInfrastructureCall(method, input),
        method,
      }),
    );

    if (this.#failNext !== null) {
      const failure = this.#failNext;
      this.#failNext = null;
      return failure;
    }

    return (
      this.#queues[method].shift() ?? accepted(this.#defaults[method](input))
    );
  }

  probe = (context: ProviderCallContext) =>
    this.#answer("probe", null, context);

  checkDomainAvailability = (
    input: DomainLookup,
    context: ProviderCallContext,
  ) => this.#answer("checkDomainAvailability", input, context);

  suggestSimilarDomains = (input: DomainLookup, context: ProviderCallContext) =>
    this.#answer("suggestSimilarDomains", input, context);

  simulateDomainOrder = (
    input: DomainOrderRequest,
    context: ProviderCallContext,
  ) => this.#answer("simulateDomainOrder", input, context);

  placeDomainOrder = (
    input: DomainOrderRequest,
    context: ProviderCallContext,
  ) => this.#answer("placeDomainOrder", input, context);

  listOrderedDomains = (context: ProviderCallContext) =>
    this.#answer("listOrderedDomains", null, context);

  listOrderedAccounts = (input: DomainLookup, context: ProviderCallContext) =>
    this.#answer("listOrderedAccounts", input, context);

  readMailboxes = (input: MailboxSelection, context: ProviderCallContext) =>
    this.#answer("readMailboxes", input, context);

  readWarmupAnalytics = (
    input: MailboxSelection,
    context: ProviderCallContext,
  ) => this.#answer("readWarmupAnalytics", input, context);

  configureMailbox = (
    input: MailboxConfiguration,
    context: ProviderCallContext,
  ) => this.#answer("configureMailbox", input, context);

  enableWarmup = (input: MailboxSelection, context: ProviderCallContext) =>
    this.#answer("enableWarmup", input, context);

  readBackgroundJob = (
    input: BackgroundJobLookup,
    context: ProviderCallContext,
  ) => this.#answer("readBackgroundJob", input, context);
}
