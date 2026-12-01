import { z } from "zod";

import {
  maximumMcpUrlLength,
  mcpOAuthLifetimeSeconds,
  mcpOAuthScopes,
  mcpScopeContextWrite,
} from "@provena/domain";

/**
 * The public contract of the connector's OAuth sign-in: the two discovery
 * documents (RFC 9728 and RFC 8414), the registration and metadata-document
 * bodies, and the token response. Every URL is built from the one configured
 * origin, so the issuer, the resource and the `iss` response parameter can
 * never disagree.
 */

export const mcpResourcePath = "/mcp" as const;
export const maximumMcpClientNameLength = 100;
export const maximumMcpRedirectUris = 10;

const bareOriginPattern = /^https?:\/\/[^/?#@\s]+$/u;

function checkedOrigin(origin: string): string {
  if (!bareOriginPattern.test(origin)) {
    throw new TypeError("The connector origin must be a bare origin.");
  }
  return origin;
}

/** The authorization server identifier, also sent as `iss` on a redirect. */
export function mcpIssuer(origin: string): string {
  return checkedOrigin(origin);
}

/** The connector address, which a token is bound to exactly. */
export function mcpResourceUrl(origin: string): string {
  return `${checkedOrigin(origin)}${mcpResourcePath}`;
}

/**
 * What a sign-in sends back to the client's redirect URI: a code, or an error,
 * with the client's `state` echoed and the issuer as `iss` (RFC 9207). The
 * client's own redirect URI is kept as it is, query included; only these
 * parameters are set on it, replacing any of the same name.
 */
export type McpAuthorizationResponse = Readonly<{
  issuer: string;
  state: string | null;
}> &
  (Readonly<{ code: string }> | Readonly<{ error: McpOAuthErrorCode }>);

export function mcpAuthorizationResponseUrl(
  redirectUri: string,
  response: McpAuthorizationResponse,
): string {
  const url = new URL(redirectUri);
  if ("code" in response) url.searchParams.set("code", response.code);
  else url.searchParams.set("error", response.error);
  if (response.state !== null) url.searchParams.set("state", response.state);
  url.searchParams.set("iss", response.issuer);
  return url.toString();
}

export function mcpProtectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [mcpIssuer(origin)],
    scopes_supported: [mcpScopeContextWrite],
    bearer_methods_supported: ["header"],
    resource_name: "Provena",
  } as const;
}

export function mcpAuthorizationServerMetadata(origin: string) {
  const issuer = mcpIssuer(origin);
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    scopes_supported: [...mcpOAuthScopes],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  } as const;
}

export const mcpOAuthErrorCodes = Object.freeze([
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unauthorized_client",
  "unsupported_grant_type",
  "unsupported_response_type",
  "invalid_scope",
  "invalid_target",
  "access_denied",
  "server_error",
  "temporarily_unavailable",
  "invalid_redirect_uri",
  "invalid_client_metadata",
] as const);
export type McpOAuthErrorCode = (typeof mcpOAuthErrorCodes)[number];

const grantTypeSchema = z.enum(["authorization_code", "refresh_token"]);
const clientNameSchema = z
  .string()
  .transform((name) => name.trim())
  .pipe(
    z
      .string()
      .min(1)
      .max(maximumMcpClientNameLength)
      .refine((name) => !/\p{Cc}/u.test(name)),
  );

/**
 * What a public client may declare, from a registration request or from its
 * metadata document. Both are public clients with no secret. Keys outside this
 * list are dropped, never stored.
 */
const clientMetadataShape = {
  redirect_uris: z
    .array(z.string().min(1).max(maximumMcpUrlLength))
    .min(1)
    .max(maximumMcpRedirectUris),
  client_name: clientNameSchema.optional(),
  token_endpoint_auth_method: z.literal("none").optional(),
  grant_types: z.array(grantTypeSchema).min(1).max(2).optional(),
  response_types: z.array(z.literal("code")).min(1).max(1).optional(),
};

export const mcpClientRegistrationRequestSchema = z.object(clientMetadataShape);
export type McpClientRegistrationRequest = z.infer<
  typeof mcpClientRegistrationRequestSchema
>;

export const mcpClientMetadataDocumentSchema = z.object({
  client_id: z.string().min(1).max(maximumMcpUrlLength),
  ...clientMetadataShape,
});
export type McpClientMetadataDocument = z.infer<
  typeof mcpClientMetadataDocumentSchema
>;

export const mcpClientRegistrationResponseSchema = z.strictObject({
  client_id: z.string().min(1),
  client_id_issued_at: z.number().int().nonnegative(),
  client_name: z.string().optional(),
  redirect_uris: z.array(z.string()).min(1),
  grant_types: z.tuple([
    z.literal("authorization_code"),
    z.literal("refresh_token"),
  ]),
  response_types: z.tuple([z.literal("code")]),
  token_endpoint_auth_method: z.literal("none"),
});
export type McpClientRegistrationResponse = z.infer<
  typeof mcpClientRegistrationResponseSchema
>;

export const mcpTokenResponseSchema = z.strictObject({
  access_token: z.string().min(1),
  token_type: z.literal("Bearer"),
  expires_in: z.literal(mcpOAuthLifetimeSeconds.accessToken),
  refresh_token: z.string().min(1),
  scope: z.string().min(1),
});
export type McpTokenResponse = z.infer<typeof mcpTokenResponseSchema>;
