// Deterministic test fakes and fixtures are exported from this boundary.
export { TestClock, testUuid } from "./clock.ts";
export {
  FakeCampaignCopyDrafter,
  type CampaignCopyFakeScenario,
} from "./campaign-copy-fakes.ts";
export {
  FakeMessageDrafter,
  FakeReplyClassifier,
  FakeSendingReplyPort,
  messageDrafterContentScenarioTexts,
  type MessageDrafterContentScenario,
  type MessageDrafterFakeScenario,
  type ReplyClassifierFakeScenario,
  type SendingReplyFakeScenario,
} from "./triage-fakes.ts";
export {
  FakeCompanyBrainResearch,
  type CompanyBrainFakeScenario,
} from "./company-brain-fakes.ts";
export {
  InMemoryOutbox,
  RecordingEventPublisher,
  RecordingOperatorAlerts,
  StubOutboxHealth,
  type AppendOutboxRow,
  type OutboxRow,
  type PublisherBehavior,
} from "./outbox-fakes.ts";
export {
  assertNoPersonalData,
  findPersonalDataLeaks,
  syntheticPersonalData,
  syntheticPersonalDataValues,
  type PersonalDataLeak,
} from "./personal-data-canary.ts";
export {
  providerEffectConformanceScope,
  runProviderEffectConformance,
  type ProviderEffectConformanceBackend,
  type ProviderEffectConformanceOptions,
  type ProviderEffectConformanceResult,
} from "./provider-effect-conformance.ts";
export {
  FakeOutreachSendProvider,
  FakeReplySyncProvider,
  InMemoryProviderIdempotency,
  type IdempotencyAmbiguity,
  type ReconcileBehavior,
  type SendBehavior,
} from "./provider-fakes.ts";
export {
  InMemoryProvisioningStore,
  InMemoryProvisioningStoreError,
  type InMemoryProvisioningStoreOptions,
  type ProvisioningDomainRow,
  type ProvisioningDomainSeed,
  type ProvisioningInboxRow,
  type ProvisioningInboxSeed,
  type ProvisioningMappingRow,
  type ProvisioningRefusal,
  type ProvisioningStoreErrorCode,
} from "./provisioning-fakes.ts";
export {
  FakeSendingInfrastructureProvider,
  type SendingInfrastructureCallResults,
  type SendingInfrastructureLedgerEntry,
} from "./sending-infrastructure-fakes.ts";
export {
  sendingSyncCasePolicy,
  sendingSyncObservationCases,
  sendingSyncRejectedWrites,
  type SendingSyncFixtureMailbox,
  type SendingSyncObservationCase,
  type SendingSyncRejectedWrite,
} from "./sending-sync-cases.ts";
export {
  InMemorySendingSyncStore,
  InMemorySendingSyncStoreError,
  type InMemorySendingSyncStoreOptions,
  type ProviderConnectionRow,
  type ProviderMappingRow,
  type SendingDomainRow,
  type SendingDomainSeed,
  type SendingInboxRow,
  type SendingInboxSeed,
  type SendingSyncRefusal,
  type SendingSyncStoreErrorCode,
} from "./sending-sync-fakes.ts";
export {
  createStrategyAgentFake,
  createSyntheticStrategyAgentInput,
  createStrategyGeneratorFake,
  strategyAgentFakeScenarios,
  syntheticStrategyAgentOutcomes,
  syntheticStrategyContent,
  syntheticStrategyGenerationOutput,
  syntheticStrategyGrounding,
  type StrategyGeneratorFake,
  type StrategyGeneratorFakeOptions,
  type StrategyAgentFake,
  type StrategyAgentFakeOptions,
  type StrategyAgentFakeScenario,
} from "./strategy-fakes.ts";
export {
  buildRoutedStrategyGenerationInput,
  createStrategyGenerationRefinementStoreFake,
  createStrategyPoolProbeProviderFake,
  routedStrategyGenerationIds,
  routedStrategyGenerationOutput,
  type StrategyPoolProbeProviderFake,
} from "./strategy-refinement-fakes.ts";
export {
  sourcingCrustSearchCompilerInputFixture,
  sourcingCrustSearchRequestFixture,
  sourcingEngineerProfileV2Fixture,
  sourcingImportResolutionFixtures,
  sourcingProfessionalProfileFixtures,
  sourcingReceiptConformanceFixtures,
  sourcingScoringArithmeticFixtures,
  sourcingScoringBoundaryFixtures,
  sourcingProfessionalProfileV2Fixtures,
  sourcingScoringPolicyV2ArithmeticFixtures,
  sourcingStringAiCriterionEvidenceFixture,
} from "./sourcing-fixtures.ts";
export {
  FakeWebhookRouter,
  InMemoryWebhookInbox,
  type RoutedObservation,
  type WebhookRow,
} from "./webhook-fakes.ts";
export {
  FakeContactEnrichmentProvider,
  type FakeCrustContactResponse,
} from "./contact-enrichment-fake.ts";

export { FakeContactEnrichmentDiscovery } from "./contact-enrichment-discovery-fake.ts";
