/**
 * S0 observation probe for the Instantly V2 API.
 *
 * Read-only against the workspace except for ONE simulated done-for-you order
 * (`simulation: true`), which quotes without charging. Every response is
 * reduced to its shape before it is printed: no payment-method digits, no
 * card names, no real addresses. The API key is read once from
 * INSTANTLY_API_KEY and never echoed.
 *
 * Run: INSTANTLY_API_KEY=... pnpm exec tsx scripts/providers/instantly-observe.ts [domain] [--blank-last-name]
 * Output: a redacted JSON report on stdout suitable for pasting into the
 * readiness dossier as `Observed` evidence.
 */

const baseUrl = "https://api.instantly.ai";
const apiKey = process.env.INSTANTLY_API_KEY;

if (!apiKey || apiKey.trim() === "") {
  process.exitCode = 2;
  throw new Error("INSTANTLY_API_KEY is not set in this shell.");
}

const candidateDomain = process.argv[2] ?? "provenacareers-probe.com";
// `--blank-last-name` reproduces the observed `invalid_accounts` rejection so
// the answer stays reproducible; the default asks for a valid quote.
const blankLastName = process.argv.includes("--blank-last-name");

type Json = Record<string, unknown>;

const redactedKeys = new Set([
  "payment_method_last_4_digits",
  "payment_method_brand",
  "payment_method_name_on_card",
  "checkout_url",
  "cart_order_id",
  "key",
  "password",
  "organization_name",
  "email",
  "first_name",
  "last_name",
  "name_on_card",
]);

function shape(value: unknown, depth = 0): unknown {
  if (depth > 6) return "…";
  if (Array.isArray(value)) {
    return value.length === 0
      ? []
      : [
          shape(value[0], depth + 1),
          ...(value.length > 1 ? [`… ${value.length - 1} more`] : []),
        ];
  }
  if (value && typeof value === "object") {
    const out: Json = {};
    for (const [k, v] of Object.entries(value as Json)) {
      out[k] = redactedKeys.has(k)
        ? `<redacted ${typeof v}>`
        : shape(v, depth + 1);
    }
    return out;
  }
  if (typeof value === "string" && value.includes("@"))
    return "<redacted email>";
  return value;
}

async function call(method: "GET" | "POST", path: string, body?: Json) {
  const started = Date.now();
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = `<non-json ${text.length} bytes>`;
  }
  const headers: Json = {};
  response.headers.forEach((v, k) => {
    if (/rate|limit|retry|request-id|x-/i.test(k)) headers[k] = v;
  });
  return {
    request: `${method} ${path}`,
    status: response.status,
    elapsedMs: Date.now() - started,
    headers,
    body: shape(parsed),
  };
}

async function main() {
  const report: Json = {
    observedAt: new Date().toISOString(),
    candidateDomain,
  };

  report.planDetails = await call(
    "GET",
    "/api/v2/workspace-billing/plan-details",
  );
  report.apiKeys = await call("GET", "/api/v2/api-keys");
  report.accounts = await call("GET", "/api/v2/accounts?limit=5");
  report.dfyOrders = await call(
    "GET",
    "/api/v2/dfy-email-account-orders?limit=5",
  );
  report.dfyAccounts = await call(
    "GET",
    "/api/v2/dfy-email-account-orders/accounts?limit=5",
  );
  report.domainCheck = await call(
    "POST",
    "/api/v2/dfy-email-account-orders/domains/check",
    {
      domains: [candidateDomain],
    },
  );
  report.simulatedOrder = await call(
    "POST",
    "/api/v2/dfy-email-account-orders",
    {
      order_type: "dfy",
      simulation: true,
      items: [
        {
          domain: candidateDomain,
          email_provider: 1,
          accounts: [
            {
              email_address_prefix: "sarah",
              first_name: "Sarah",
              last_name: "Probe",
            },
            {
              email_address_prefix: "mike.chen",
              first_name: "Mike",
              last_name: "Probe",
            },
            {
              email_address_prefix: "priya",
              first_name: "Priya",
              last_name: blankLastName ? "" : "Probe",
            },
          ],
        },
      ],
    },
  );
  report.warmupAnalyticsEmpty = await call(
    "POST",
    "/api/v2/accounts/warmup-analytics",
    {
      emails: [`nobody@${candidateDomain}`],
    },
  );
  report.webhookEventTypes = await call("GET", "/api/v2/webhooks/event-types");

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "probe failed");
  process.exitCode = 1;
});
