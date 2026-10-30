import { RequiredError, type Instantly } from "@instantlyai/sdk";
import type {
  DomainOrderRequest,
  OrderedAccount,
  OrderedDomain,
  OrderPlacement,
  OrderRejected,
  OrderSimulation,
  SendingInfrastructurePort,
} from "@provena/application";
import {
  isSendingForwardingDomainSelfReference,
  normalizeSendingDomainName,
  normalizeSendingForwardingDomain,
} from "@provena/domain";

import { ProviderCallError } from "../execution.ts";
import { parseResponse, type InstantlyCallRunner } from "./client.ts";
import {
  localPartOf,
  mailboxProductCodes,
  mapDomainAvailability,
  mapMailboxProduct,
  mapMailboxRejectionReason,
  mapOrderError,
  sameDomain,
} from "./mapping.ts";
import {
  dfyOrderResponseSchema,
  domainCheckSchema,
  orderedAccountsPageSchema,
  orderedDomainsPageSchema,
  similarDomainsSchema,
  type DfyOrderResponse,
  type OrderedAccountRow,
  type OrderedDomainRow,
} from "./schemas.ts";
import type { UnknownEnumTally } from "./telemetry.ts";

const listPageSize = 100;

/**
 * Provena owns a handful of domains per workspace; a listing that keeps
 * paginating past this is a cursor loop, not an estate, and is refused as a
 * definite rejection rather than read forever under one deadline.
 */
const maxListPages = 20;

type OrderOperations = Pick<
  SendingInfrastructurePort,
  | "checkDomainAvailability"
  | "listOrderedAccounts"
  | "listOrderedDomains"
  | "placeDomainOrder"
  | "simulateDomainOrder"
  | "suggestSimilarDomains"
>;

function toOrderBody(input: DomainOrderRequest, simulation: boolean) {
  let forwardingDomain: string | undefined;
  if (input.orderType === "dfy") {
    const normalized =
      typeof input.forwardingDomain === "string"
        ? normalizeSendingForwardingDomain(input.forwardingDomain)
        : null;
    const sendingDomain = normalizeSendingDomainName(input.domainName);
    if (
      normalized === null ||
      !sendingDomain.ok ||
      isSendingForwardingDomainSelfReference(normalized, sendingDomain.value)
    ) {
      throw new RequiredError("forwardingDomain", "provider_request_invalid");
    }
    forwardingDomain = normalized;
  }
  return {
    items: [
      {
        accounts: input.mailboxes.map((mailbox) => ({
          email_address_prefix: mailbox.localPart,
          first_name: mailbox.firstName,
          last_name: mailbox.lastName,
        })),
        domain: input.domainName,
        email_provider: mailboxProductCodes[input.product],
        ...(forwardingDomain === undefined
          ? {}
          : { forwarding_domain: forwardingDomain }),
      },
    ],
    order_type: input.orderType,
    simulation,
  };
}

/**
 * Why the order did not go through. `checkout_required` means the workspace
 * has no default payment method and Instantly wants a browser checkout,
 * which Provena cannot complete; it is a payment failure from here.
 */
function toOrderRejected(
  response: DfyOrderResponse,
  tally: UnknownEnumTally,
): OrderRejected {
  const orderError = response.order_error ?? null;
  let reason: OrderRejected["reason"];
  if (orderError !== null) {
    reason = mapOrderError(orderError, tally);
  } else if (response.checkout_required === true) {
    reason = "payment_failed";
  } else {
    tally.noteUnknown();
    reason = "unsupported";
  }

  return Object.freeze({
    mailboxReasons: Object.freeze(
      response.invalid_accounts.map((account) =>
        Object.freeze({
          localPart: localPartOf(account.email),
          reason: mapMailboxRejectionReason(account.reason),
        }),
      ),
    ),
    reason,
  });
}

function toOrderSimulation(
  response: DfyOrderResponse,
  tally: UnknownEnumTally,
): OrderSimulation {
  if (response.order_is_valid && response.checkout_required !== true) {
    return Object.freeze({
      accountsOrdered: response.number_of_accounts_ordered,
      domainsOrdered: response.number_of_domains_ordered,
      valid: true as const,
    });
  }
  return Object.freeze({
    ...toOrderRejected(response, tally),
    valid: false as const,
  });
}

function toOrderPlacement(
  response: DfyOrderResponse,
  tally: UnknownEnumTally,
): OrderPlacement {
  if (response.order_placed) {
    return Object.freeze({
      accountsOrdered: response.number_of_accounts_ordered,
      domainsOrdered: response.number_of_domains_ordered,
      placed: true as const,
    });
  }
  return Object.freeze({
    ...toOrderRejected(response, tally),
    placed: false as const,
  });
}

function toOrderedDomain(row: OrderedDomainRow): OrderedDomain {
  return Object.freeze({
    cancelledAt:
      row.timestamp_cancelled === null
        ? null
        : new Date(row.timestamp_cancelled),
    createdAt: new Date(row.timestamp_created),
    domainName: row.domain,
    forwardingDomain: row.forwarding_domain ?? null,
    preWarmedUp: row.is_pre_warmed_up ?? false,
  });
}

function toOrderedAccount(
  row: OrderedAccountRow,
  tally: UnknownEnumTally,
): OrderedAccount {
  return Object.freeze({
    cancelledAt:
      row.timestamp_cancelled === null
        ? null
        : new Date(row.timestamp_cancelled),
    createdAt: new Date(row.timestamp_created),
    domainName: row.domain,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    preWarmedUp: row.is_pre_warmed_up,
    product: mapMailboxProduct(row.email_provider, tally),
  });
}

type Page<Row> = Readonly<{
  items: readonly Row[];
  next_starting_after?: string | null | undefined;
}>;

async function readAllPages<Row>(
  fetchPage: (startingAfter: string | undefined) => Promise<Page<Row>>,
): Promise<readonly Row[]> {
  const rows: Row[] = [];
  let cursor: string | undefined;
  for (let pageNumber = 0; pageNumber < maxListPages; pageNumber += 1) {
    const page = await fetchPage(cursor);
    rows.push(...page.items);
    const next = page.next_starting_after ?? "";
    if (next === "") {
      return Object.freeze(rows);
    }
    cursor = next;
  }
  throw new ProviderCallError("provider_list_exceeded_page_limit", {
    kind: "invalid_request",
    retryAfterMs: null,
    retryable: false,
    status: null,
  });
}

export function createOrderOperations(
  client: Instantly,
  execute: InstantlyCallRunner,
): OrderOperations {
  return {
    checkDomainAvailability: (input, context) =>
      execute("checkDomainAvailability", context, async (signal, tally) => {
        const response = parseResponse(
          domainCheckSchema,
          await client.dfyEmailAccountOrders.checkDomainsAvailability(
            {
              CheckDomainsAvailabilityRequest: { domains: [input.domainName] },
            },
            { signal },
          ),
        );
        const result = response.results.find((candidate) =>
          sameDomain(candidate.domain, input.domainName),
        );
        if (result === undefined) {
          throw new ProviderCallError("provider_response_malformed", {
            kind: "invalid_request",
            retryAfterMs: null,
            retryable: false,
            status: null,
          });
        }
        return mapDomainAvailability(input.domainName, result, tally);
      }),

    suggestSimilarDomains: (input, context) =>
      execute("suggestSimilarDomains", context, async (signal) => {
        const response = parseResponse(
          similarDomainsSchema,
          await client.dfyEmailAccountOrders.generateSimilarDomains(
            { GenerateSimilarDomainsRequest: { domain: input.domainName } },
            { signal },
          ),
        );
        return Object.freeze([...response.domains]);
      }),

    simulateDomainOrder: (input, context) =>
      execute("simulateDomainOrder", context, async (signal, tally) =>
        toOrderSimulation(
          parseResponse(
            dfyOrderResponseSchema,
            await client.dfyEmailAccountOrders.create(
              toOrderBody(input, true),
              {
                signal,
              },
            ),
          ),
          tally,
        ),
      ),

    placeDomainOrder: (input, context) =>
      execute("placeDomainOrder", context, async (signal, tally) =>
        toOrderPlacement(
          parseResponse(
            dfyOrderResponseSchema,
            await client.dfyEmailAccountOrders.create(
              toOrderBody(input, false),
              {
                signal,
              },
            ),
          ),
          tally,
        ),
      ),

    listOrderedDomains: (context) =>
      execute("listOrderedDomains", context, async (signal) => {
        const rows = await readAllPages((startingAfter) =>
          client.dfyEmailAccountOrders
            .list(
              startingAfter === undefined
                ? { limit: listPageSize }
                : { limit: listPageSize, starting_after: startingAfter },
              { signal },
            )
            .then((body) => parseResponse(orderedDomainsPageSchema, body)),
        );
        return Object.freeze(rows.map(toOrderedDomain));
      }),

    listOrderedAccounts: (input, context) =>
      execute("listOrderedAccounts", context, async (signal, tally) => {
        const rows = await readAllPages((startingAfter) =>
          client.dfyEmailAccountOrders
            .listAccounts(
              startingAfter === undefined
                ? { limit: listPageSize, with_passwords: false }
                : {
                    limit: listPageSize,
                    starting_after: startingAfter,
                    with_passwords: false,
                  },
              { signal },
            )
            .then((body) => parseResponse(orderedAccountsPageSchema, body)),
        );
        return Object.freeze(
          rows
            .filter((row) => sameDomain(row.domain, input.domainName))
            .map((row) => toOrderedAccount(row, tally)),
        );
      }),
  };
}
