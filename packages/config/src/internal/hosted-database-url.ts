import { parseAbsoluteUrl } from "./base.ts";
import { configIssue, type ConfigIssue } from "./errors.ts";

export interface HostedDatabaseLogin {
  /** The environment name reported when the URL is refused. */
  readonly path: string;
  /** The PostgreSQL login the URL must authenticate as. */
  readonly login: string;
  /** The issue message for a URL that is not that login's TLS connection. */
  readonly requirement: string;
}

export function decodedUrlComponent(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function tlsModeIsRequired(parsed: URL): boolean {
  const values = parsed.searchParams.getAll("sslmode");
  return values.length === 1 && values[0] === "require";
}

/**
 * Accepts only the named login on the target project's direct endpoint or its
 * session pooler, with a real password and `sslmode=require`, so a local,
 * placeholder or other-project URL never reaches a provisioning or export
 * command.
 */
export function validateHostedDatabaseLoginUrl(
  value: string,
  projectRef: string,
  identity: HostedDatabaseLogin,
): ConfigIssue | undefined {
  const parsed = parseAbsoluteUrl(value);
  if (
    parsed === undefined ||
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:")
  ) {
    return configIssue(identity.path, "must be a PostgreSQL URL");
  }

  const username = decodedUrlComponent(parsed.username);
  const password = decodedUrlComponent(parsed.password);
  const database = decodedUrlComponent(parsed.pathname.slice(1));
  const directEndpoint =
    username === identity.login &&
    parsed.hostname === `db.${projectRef}.supabase.co` &&
    parsed.port === "5432";
  const sessionPooler =
    username === `${identity.login}.${projectRef}` &&
    /^[a-z0-9-]+[.]pooler[.]supabase[.]com$/u.test(parsed.hostname) &&
    parsed.port === "5432";

  if (
    password === undefined ||
    password === "" ||
    password === "fake-local-only" ||
    database !== "postgres" ||
    parsed.hash !== "" ||
    parsed.searchParams.size !== 1 ||
    !tlsModeIsRequired(parsed) ||
    (!directEndpoint && !sessionPooler)
  ) {
    return configIssue(identity.path, identity.requirement);
  }

  return undefined;
}

export function validateHostedOwnerUrl(
  value: string,
  projectRef: string,
): ConfigIssue | undefined {
  return validateHostedDatabaseLoginUrl(value, projectRef, {
    path: "DIRECT_URL",
    login: "postgres",
    requirement: "must use the target Supabase owner connection with TLS",
  });
}

/** The decoded URL password, or undefined when it cannot be decoded. */
export function hostedDatabaseUrlPassword(value: string): string | undefined {
  const parsed = parseAbsoluteUrl(value);
  return parsed === undefined
    ? undefined
    : decodedUrlComponent(parsed.password);
}
