// Server-side schemas and data contracts are exported from this boundary.
export {};
export {
  isOutboxEventName,
  outboxEventEnvelopeSchema,
  outboxEventNames,
  outboxEventRegistry,
  validateOutboxEvent,
  type OutboxEventEnvelope,
  type OutboxEventName,
  type OutboxEventRegistryEntry,
  type OutboxEventValidationError,
  type OutboxEventValidationResult,
} from "./outbox-events.ts";
