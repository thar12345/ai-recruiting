// Server-side schemas and data contracts are exported from this boundary.
export {};
export {
  companyBrainGenerationRequestedEnvelopeSchema,
  isOutboxEventName,
  outboxEventEnvelopeSchema,
  outboxEventNames,
  outboxEventRegistry,
  roleBrainGenerationRequestedEnvelopeSchema,
  validateOutboxEvent,
  type OutboxEventEnvelope,
  type OutboxEventName,
  type OutboxEventRegistryEntry,
  type OutboxEventValidationError,
  type OutboxEventValidationResult,
} from "./outbox-events.ts";
export {
  roleBrainCoverageSchema,
  roleBrainGenerationJsonSchema,
  roleBrainGenerationOutputSchema,
  roleBrainSectionNames,
  type RoleBrainCoverage,
  type RoleBrainGenerationOutput,
  type RoleBrainSectionName,
} from "./role-brain-generation.ts";
