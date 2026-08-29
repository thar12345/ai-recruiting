import { createHash, X509Certificate } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  PostgresTransportSecurityError,
  verifiedPostgresConnection,
  verifiedSupabaseCliDatabaseUrl,
  withSupabaseRootCertificateFile,
} from "../src/transport-security.js";

const projectRef = "abcdefghijklmnopqrst";
const hostedConnection =
  `postgresql://provena_web_login_blue.${projectRef}:secret` +
  "@aws-0-us-east-1.pooler.supabase.com:6543/postgres" +
  "?pgbouncer=true&sslmode=require";

describe("hosted Postgres transport security", () => {
  it("adds the official Supabase root and preserves hostname verification", () => {
    const connection = verifiedPostgresConnection(hostedConnection);
    const parsed = new URL(connection.connectionString);
    const certificate = new X509Certificate(String(connection.ssl?.ca));

    expect(parsed.searchParams.get("pgbouncer")).toBe("true");
    expect(parsed.searchParams.has("sslmode")).toBe(false);
    expect(connection.ssl?.rejectUnauthorized).toBe(true);
    expect(certificate.subject).toContain("CN=Supabase Root 2021 CA");
    expect(certificate.issuer).toBe(certificate.subject);
    expect(certificate.fingerprint256).toBe(
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
    );
    expect(
      createHash("sha256").update(String(connection.ssl?.ca)).digest("hex"),
    ).toBe("700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7");
    expect(Object.isFrozen(connection)).toBe(true);
    expect(Object.isFrozen(connection.ssl)).toBe(true);
  });

  it("leaves local Postgres connections unchanged", () => {
    const local =
      "postgresql://provena_web_login:secret@127.0.0.1:54322/postgres?sslmode=disable";

    expect(verifiedPostgresConnection(local)).toEqual({
      connectionString: local,
    });
  });

  it("fails closed for a Supabase host without one secure TLS mode", () => {
    for (const query of [
      "",
      "?sslmode=disable",
      "?sslmode=require&sslmode=verify-full",
      "?sslmode=require&ssl=false",
      "?sslmode=require&host=example.invalid",
      "?sslmode=require&pgbouncer=false",
    ]) {
      expect(() =>
        verifiedPostgresConnection(
          `postgresql://postgres.${projectRef}:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres${query}`,
        ),
      ).toThrow(PostgresTransportSecurityError);
    }
  });

  it("gives the Supabase CLI a verify-full URL and short-lived root file", () => {
    let certificatePath = "";
    withSupabaseRootCertificateFile((path) => {
      certificatePath = path;
      const mode = statSync(path).mode & 0o777;
      const certificate = new X509Certificate(readFileSync(path));
      const parsed = new URL(
        verifiedSupabaseCliDatabaseUrl(hostedConnection, path),
      );

      expect(mode).toBe(0o600);
      expect(certificate.fingerprint256).toBe(
        "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
      );
      expect(parsed.searchParams.get("sslmode")).toBe("verify-full");
      expect(parsed.searchParams.get("sslrootcert")).toBe(path);
    });

    expect(existsSync(certificatePath)).toBe(false);
  });
});
