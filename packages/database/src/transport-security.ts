import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { ConnectionOptions } from "node:tls";

const transportFailureMessage = "Hosted database transport is invalid.";
const secureSslModes = new Set(["require", "verify-ca", "verify-full"]);
const supabaseDirectHost = /^db[.][a-z0-9]{20}[.]supabase[.]co$/u;
const supabasePoolerHost = /^[a-z0-9-]+[.]pooler[.]supabase[.]com$/u;

const supabaseRoot2021Certificate = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----
`;

export class PostgresTransportSecurityError extends Error {
  constructor() {
    super(transportFailureMessage);
    this.name = "PostgresTransportSecurityError";
  }
}

interface VerifiedPostgresConnection {
  readonly connectionString: string;
  readonly ssl?: Readonly<ConnectionOptions>;
}

function fail(): never {
  throw new PostgresTransportSecurityError();
}

function parsedPostgresUrl(connectionString: string): URL | undefined {
  try {
    const parsed = new URL(connectionString);
    return parsed.protocol === "postgres:" || parsed.protocol === "postgresql:"
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

function isSupabaseDatabaseHost(hostname: string): boolean {
  return supabaseDirectHost.test(hostname) || supabasePoolerHost.test(hostname);
}

function verifiedSupabaseUrl(connectionString: string): URL | undefined {
  const parsed = parsedPostgresUrl(connectionString);
  if (parsed === undefined || !isSupabaseDatabaseHost(parsed.hostname)) {
    return undefined;
  }

  for (const key of parsed.searchParams.keys()) {
    if (key !== "sslmode" && key !== "pgbouncer") fail();
  }
  const sslModes = parsed.searchParams.getAll("sslmode");
  const pgbouncerValues = parsed.searchParams.getAll("pgbouncer");
  if (
    sslModes.length !== 1 ||
    !secureSslModes.has(sslModes[0] ?? "") ||
    pgbouncerValues.length > 1 ||
    (pgbouncerValues.length === 1 && pgbouncerValues[0] !== "true")
  ) {
    fail();
  }
  return parsed;
}

/**
 * Convert a hosted Supabase URL into node-postgres options that trust only the
 * provider root in addition to Node's normal hostname verification.
 */
export function verifiedPostgresConnection(
  connectionString: string,
): Readonly<VerifiedPostgresConnection> {
  const parsed = verifiedSupabaseUrl(connectionString);
  if (parsed === undefined) return Object.freeze({ connectionString });

  parsed.searchParams.delete("sslmode");
  return Object.freeze({
    connectionString: parsed.toString(),
    ssl: Object.freeze({
      ca: supabaseRoot2021Certificate,
      rejectUnauthorized: true,
    }),
  });
}

/** Build the verify-full URL consumed by the pinned Supabase CLI. */
export function verifiedSupabaseCliDatabaseUrl(
  connectionString: string,
  rootCertificatePath: string,
): string {
  const parsed = verifiedSupabaseUrl(connectionString);
  if (
    parsed === undefined ||
    !isAbsolute(rootCertificatePath) ||
    rootCertificatePath.includes("\0")
  ) {
    fail();
  }
  parsed.searchParams.set("sslmode", "verify-full");
  parsed.searchParams.set("sslrootcert", rootCertificatePath);
  return parsed.toString();
}

/** Materialize the public provider root only for the lifetime of one CLI call. */
export function withSupabaseRootCertificateFile<T>(
  operation: (rootCertificatePath: string) => T,
): T {
  const directory = mkdtempSync(join(tmpdir(), "provena-supabase-ca-"));
  const certificatePath = join(directory, "prod-ca-2021.crt");
  try {
    writeFileSync(certificatePath, supabaseRoot2021Certificate, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    return operation(certificatePath);
  } finally {
    unlinkSync(certificatePath);
    rmdirSync(directory);
  }
}
