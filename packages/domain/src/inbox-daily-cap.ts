/**
 * PRD V1-OUT-5: the daily cap derives from the provider account type Provena
 * recorded on the inbox, and is configurable downward only. No number appears
 * here: the ceiling arrives from `app.sending_account_types` by way of the
 * inbox row, and an inbox whose account type is unknown has no cap at all
 * rather than a default someone would later mistake for a decision.
 */

export type InboxCapConfiguration = Readonly<{
  /** The ceiling derived from the recorded provider account type. */
  ceiling: number | null;
  /** The operator's downward override, or null when none has been set. */
  configured: number | null;
}>;

export type InboxCapUnknown = Readonly<{
  code: "inbox_account_type_unknown";
  kind: "validation";
}>;

export type InboxCapChangeError =
  | InboxCapUnknown
  | Readonly<{
      code: "inbox_cap_above_ceiling";
      ceiling: number;
      kind: "validation";
    }>
  | Readonly<{ code: "inbox_cap_out_of_range"; kind: "validation" }>
  | Readonly<{
      code: "inbox_cap_raise_forbidden";
      current: number;
      kind: "validation";
    }>;

export type ResolvedInboxCap =
  | Readonly<{ ok: true; value: number }>
  | Readonly<{ error: InboxCapUnknown; ok: false }>;

export type InboxCapChangeResult =
  | Readonly<{ ok: true; value: number }>
  | Readonly<{ error: InboxCapChangeError; ok: false }>;

const inboxAccountTypeUnknown = Object.freeze({
  code: "inbox_account_type_unknown",
  kind: "validation",
} as const satisfies InboxCapUnknown);

function isPositiveInteger(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 1;
}

/**
 * The cap that actually applies: the operator's override when one exists, and
 * otherwise the full ceiling the account type allows.
 */
export function resolveInboxDailyCap(
  configuration: InboxCapConfiguration,
): ResolvedInboxCap {
  if (!isPositiveInteger(configuration.ceiling)) {
    return Object.freeze({ error: inboxAccountTypeUnknown, ok: false });
  }
  const effective = isPositiveInteger(configuration.configured)
    ? Math.min(configuration.configured, configuration.ceiling)
    : configuration.ceiling;
  return Object.freeze({ ok: true, value: effective });
}

/**
 * Decide whether a requested cap may be written. "Downward only" is read
 * strictly: a value above the ceiling is refused because the provider account
 * cannot carry it, and a value above the cap already in force is refused
 * because V1 never raises a cap back up. Re-submitting the current value is
 * accepted as a no-op so a double submit is not an error.
 */
export function evaluateInboxDailyCapChange(
  configuration: InboxCapConfiguration,
  requested: number,
): InboxCapChangeResult {
  const current = resolveInboxDailyCap(configuration);
  if (!current.ok) return Object.freeze({ error: current.error, ok: false });

  if (!isPositiveInteger(requested)) {
    return Object.freeze({
      error: Object.freeze({
        code: "inbox_cap_out_of_range",
        kind: "validation",
      } as const),
      ok: false,
    });
  }

  const ceiling = configuration.ceiling as number;
  if (requested > ceiling) {
    return Object.freeze({
      error: Object.freeze({
        ceiling,
        code: "inbox_cap_above_ceiling",
        kind: "validation",
      } as const),
      ok: false,
    });
  }

  if (requested > current.value) {
    return Object.freeze({
      error: Object.freeze({
        code: "inbox_cap_raise_forbidden",
        current: current.value,
        kind: "validation",
      } as const),
      ok: false,
    });
  }

  return Object.freeze({ ok: true, value: requested });
}
