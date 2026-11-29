# Client connect

A Member invites one client contact to connect Provena to Claude through a seven-day private link. The invite names an existing Company or a proposed new company. This page covers the invite table, its three doors and its states. Sign-in, consent and the Company creation that follows are not part of it.

## Flow

1. A Member creates an invite for a contact email, an optional contact name, and either an existing Company or a proposed company name with an explicit data-use choice. The application command is `packages/application/src/client-connect-invitation.ts`. The Member-side door is `private.create_client_connect_invitation`.
2. The command normalizes the input, refuses anything malformed before the database is called, and passes a SHA-256 hash of a 32-byte token. The raw token is never stored. The repository is `packages/database/src/client-connect-invitation-repository.ts`.
3. The Member copies the link and sends it. Provena never emails it.
4. The client opens the link with no Member session. `private.open_client_connect_invitation` is keyed by the token hash alone. The first open of a live link records `opened_at` and moves the row from `pending` to `opened`. A later open changes nothing.
5. A Member can revoke a live invite with `private.revoke_client_connect_invitation`. Creating a new invite for the same contact and company key revokes the earlier one.

## Data

| Table                            | Purpose                                                                                      | Status                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `app.client_connect_invitations` | One private link for one contact. Holds the contact email and name, which are personal data. | `pending`, `opened`, `accepted`, `needs_review`, `revoked`, `expired` |

The migration is `supabase/migrations/20261129040557_client_connect_invitations.sql`. The table is classified `exported` in `infrastructure/backups/production-classification.json`. No runtime role holds a table privilege. `provena_backup` reads it through the `backup_select` policy.

## Doors

| Door                                       | Caller        | Outcomes                                                                                                |
| ------------------------------------------ | ------------- | ------------------------------------------------------------------------------------------------------- |
| `private.create_client_connect_invitation` | Active Member | `accepted`, `actor_forbidden`, `invalid_request`, `not_found`, `company_exists`, `idempotency_conflict` |
| `private.revoke_client_connect_invitation` | Active Member | `accepted`, `actor_forbidden`, `invalid_request`, `not_found`, `already_closed`                         |
| `private.open_client_connect_invitation`   | Token holder  | `loaded`, `unavailable`                                                                                 |

Only `provena_web` can execute them. The Member doors check the active `(member id, auth user id)` pair first. The create door locks the active Company or checks a proposed name against active Companies by `private.inline_company_name_identity`, takes an advisory lock on the contact and company key, and replays an idempotent request from `app.idempotency_records`. It never reads connections, so another contact's live link or an existing connection never blocks an invite.

## States

- `pending` becomes `opened` on the first open.
- `pending` and `opened` become `revoked` through the revoke door or when a new invite supersedes them.
- `pending` and `opened` become `expired` when the create or revoke door touches a row past `expires_at`. The open door writes nothing for an expired row.
- `accepted` and `needs_review` are allowed by `client_connect_invitations_status_check` and written by no door.

## Invariants

- Exactly one of `company_id` and `proposed_company_name` is set, and `proposed_training_use` is set if and only if a proposed name is set. A missing data-use choice is never consent.
- At most one live invite exists per contact email and company key. The partial unique index `client_connect_invitations_live_key` enforces it.
- `token_hash` is a unique 64-character lowercase hex string. `expires_at` is `created_at` plus seven days.
- An unknown, malformed, expired or revoked link, or one whose Company is not active, returns exactly `{"outcome":"unavailable"}` and writes nothing.
- The open door returns no token hash, contact email or Company id.
- Audit rows `client_connect.invitation_created`, `client_connect.invitation_revoked` and `client_connect.invitation_opened` hold identifiers only. No door writes an outbox event.

## Known gaps

- No Member screen calls the create and revoke doors.
- Nothing writes `accepted` or `needs_review`. A proposed company is created by no code yet.
