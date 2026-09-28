# Architecture decision records

Accepted architectural decisions are immutable historical records. Supersede an ADR with a new numbered ADR instead of rewriting its outcome.

| ADR                                               | Decision                                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [0001](./0001-supabase-sql-migrations.md)         | Supabase SQL is the sole migration authority; Prisma is query-only                                |
| [0002](./0002-vercel-deployment-topology.md)      | Web and workflow handlers are separate Vercel projects                                            |
| [0003](./0003-provider-credential-storage.md)     | Supabase Vault holds dynamic provider credentials                                                 |
| [0004](./0004-slack-connect-topology.md)          | One Provena-workspace app serves Slack Connect over HTTPS                                         |
| [0005](./0005-transactional-outbox-dispatch.md)   | Outbox dispatch uses an immediate best-effort wake and one-minute sweep                           |
| [0006](./0006-precreated-v1-schema-baseline.md)   | The dormant V1 relational catalog is precreated before feature activation                         |
| [0007](./0007-bounded-web-document-extraction.md) | Web may synchronously execute one bounded, credentialless JD read adapter                         |
| [0009](./0009-chat-driven-sourcing.md)            | Chat-driven Sourcing: the model proposes meaning, code owns the wire format, diff and every blend |
| [0010](./0010-checklist-sourcing-engine.md)       | Checklist Sourcing: facts are checked in code, and AI is spent only on survivors                  |

## Decisions under review

- [0008: Scoped Sending acceptance](./0008-scoped-sending-acceptance.md): a separate bounded permission policy; integrated verification and activation remain open.
