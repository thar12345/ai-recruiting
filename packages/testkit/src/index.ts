// Deterministic test fakes and fixtures are exported from this boundary.
export { TestClock, testUuid } from "./clock.ts";
export { syntheticModelUsage } from "./model-usage.ts";
export {
  FakeAgentModel,
  type FakeAgentCall,
  type FakeAgentStep,
  type FakeAgentToolCall,
} from "./agent-model-fake.ts";
export {
  agentModelScenarios,
  type AgentModelScenarioName,
} from "./agent-model-scenarios.ts";
export {
  agentEvalActivationPresets,
  agentEvalFeedbackPresets,
  agentEvalFindMorePresets,
  agentEvalCompanyLookups,
  agentEvalHistoryLimit,
  agentEvalId,
  agentEvalRuntimeGates,
  agentEvalPackPresets,
  agentEvalRoleStatuses,
  agentEvalSourcingBriefPresets,
  runAgentEvalTurn,
  scoreAgentEvalCase,
  tapAgentModel,
  type AgentEvalBrainItem,
  type AgentEvalCardQuestion,
  type AgentEvalCheck,
  type AgentEvalExpect,
  type AgentEvalFocus,
  type AgentEvalHistoryTurn,
  type AgentEvalIdKey,
  type AgentEvalModelStep,
  type AgentEvalObservation,
  type AgentEvalPromptSegment,
  type AgentEvalQuestionCard,
  type AgentEvalScore,
  type AgentEvalToolCall,
  type AgentEvalWorld,
} from "./agent-chat-eval.ts";
export {
  FakeAgentTurnStore,
  type FakeAgentTurnStoreOptions,
  type FakeStoredMessage,
  type FakeStoredToolCall,
  type FakeStoredTurn,
} from "./agent-turn-store-fake.ts";
export {
  agentSourcingFakeIds,
  agentToolFakeFindMoreRun,
  defaultAgentToolFakeBriefs,
  defaultAgentToolFakeRuns,
  type AgentToolFakeBrief,
  type AgentToolFakeCandidate,
  type AgentToolFakeJudgement,
  type AgentToolFakePosition,
  type AgentToolFakeRequirementStatus,
  type AgentToolFakeRun,
} from "./agent-sourcing-fakes.ts";
export {
  FakeAgentToolPorts,
  FakeJobDescriptionResolver,
  FakeToolCompanyLookup,
  FakeToolProposals,
  RecordingAgentAuditContext,
  agentToolContext,
  fakeLookedUpCompany,
  agentToolFakeCompanies,
  agentToolFakeIds,
  agentToolFakeRoles,
  fakeCandidacyId,
  fakeSnapshotId,
  type AgentToolFakeCompany,
  type AgentToolFakeCompanyBrain,
  type AgentToolFakeJobDescriptionPage,
  type AgentToolFakeMember,
  type AgentToolFakeOptions,
  type AgentToolFakeProposalScenario,
  type AgentToolFakeRole,
  type AgentToolFakeScenario,
  type AgentToolFakeBriefVersion,
  type AgentToolFakeActivation,
  type AgentToolFakeWorkspace,
  type AgentToolPortMethod,
} from "./agent-tool-fakes.ts";
export {
  FakeCampaignCopyDrafter,
  type CampaignCopyFakeScenario,
} from "./campaign-copy-fakes.ts";
export { FakeMcpClientMetadataFetcher } from "./mcp-client-metadata-fake.ts";
export {
  FakeClientContextFollowUpStore,
  type FakeFollowUpBuild,
  type FakeFollowUpRequest,
  type FakeFollowUpScopeInput,
} from "./client-context-follow-up-fake.ts";
export {
  FakeClientContextSync,
  type FakeContextItem,
  type FakeContextRequest,
  type FakeContextRequestInput,
  type FakeSyncConnection,
} from "./client-context-sync-fake.ts";
export {
  FakeMcpConnectionStore,
  type FakeMcpCallRow,
  type FakeMcpConnection,
} from "./mcp-connection-fake.ts";
export {
  FakeExaCompanySearch,
  FakeExaPeopleSearch,
  exaFakePersonEntity,
  type ExaFakeScenario,
} from "./exa-fakes.ts";
export {
  FakeSourcingChatAgent,
  type SourcingChatFakeScenario,
} from "./sourcing-chat-fakes.ts";
export {
  FakeSourcingProfileJudge,
  FakeSourcingRunSearch,
  sourcingRunFakeAcceptedProfiles,
  type SourcingProfileJudgeFakeScenario,
  type SourcingRunSearchFakeScenario,
} from "./sourcing-run-fakes.ts";
export {
  FakeCrustPersonEnrich,
  linkedInEnrichFakeProfile,
  type LinkedInProfileEnrichFakeScenario,
} from "./sourcing-person-enrich-fakes.ts";
export {
  fakeResolvedCompanies,
  FakeSourcingResolve,
} from "./sourcing-resolve-fakes.ts";
export {
  FakeMarketCompanyEnrichment,
  unscriptedMarketCompanyEnrichmentFetch,
  unscriptedMarketCompanyEnrichmentIdentify,
  type MarketCompanyEnrichmentFakeScenario,
} from "./market-company-enrichment-fake.ts";
export {
  FakePersonProfileRefresh,
  unscriptedPersonProfileRefresh,
  type PersonProfileRefreshFakeScenario,
} from "./person-profile-refresh-fake.ts";
export {
  FakeRoleTalentSample,
  unscriptedRoleTalentSample,
  type RoleTalentSampleFakeScenario,
} from "./role-talent-sample-fake.ts";
export {
  FakeMarketHeadcountHistory,
  unscriptedMarketHeadcountFetch,
  unscriptedMarketHeadcountIdentify,
  type MarketHeadcountHistoryFakeScenario,
} from "./market-headcount-history-fake.ts";
export {
  FakeMarketSignalStore,
  type FakeMarketSignalChange,
  type FakeMarketSignalCompanySeed,
} from "./market-signal-fake.ts";
export {
  FakeSourcingPeoplePreview,
  sourcingPeoplePreviewFakeRow,
  type SourcingPeoplePreviewFakeScenario,
} from "./sourcing-people-preview-fakes.ts";
export {
  FakeSourcingExploreValues,
  sourcingExploreValuesFakeFoundingTitles,
  type SourcingExploreValuesFakeScenario,
} from "./sourcing-explore-values-fakes.ts";
export {
  FakeSourcingFindCompanies,
  sourcingFindCompaniesFakeCompanies,
  type SourcingFindCompaniesFakeScenario,
} from "./sourcing-find-companies-fakes.ts";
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
  FakeInterestedReplyAlertStore,
  type FakeInterestedReplyAlertRow,
} from "./interested-reply-alert-fakes.ts";
export {
  FakeCompanyBrainResearch,
  type CompanyBrainFakeScenario,
} from "./company-brain-fakes.ts";
export {
  compositionAnswer,
  extractionAnswer,
  FakeContextBrainBuildStore,
  FakeContextBrainComposer,
  FakeContextBrainBuildRouter,
  FakeContextItemExtractionStore,
  FakeContextItemExtractor,
  roleCorpusBuildInputs,
  type ContextBrainComposerScript,
  type ContextItemExtractorScript,
  type FakeBuildCall,
  type FakeBuildInputs,
  type FakeExtractionCall,
  type FakeExtractionItem,
} from "./context-brain-fakes.ts";
export {
  clientContextSyncCorpus,
  clientContextSyncMarker,
  companyBrainCorpus,
  companyBrainCorpusAnswer,
  injectionContextItem,
  protectedAttributesContextItem,
  roleBrainCorpus,
  roleBrainCorpusAnswer,
  type ClientContextFixture,
  type ClientContextSyncAdversarial,
  type ClientContextSyncConnection,
  type ClientContextSyncFixture,
  type ClientContextSyncIntake,
  type ClientContextSyncProfile,
  type ClientContextSyncRoleKey,
  type CompanyBrainCorpusDocument,
  type CompanyBrainCorpusResearchItem,
  type CorpusComposerInput,
  type RoleBrainCorpusDocument,
  type RoleBrainCorpusRole,
  type RoleBrainCorpusSection,
  type RoleCorpusComposerInput,
} from "./client-context-fixtures.ts";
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
export { FakeMailboxOAuth } from "./mailbox-oauth-fake.ts";

export { FakeHeyReachCampaigns } from "./heyreach-campaign-fake.ts";
export { FakeHeyReachInbox } from "./heyreach-inbox-fake.ts";
export { FakeHeyReachReplySender } from "./heyreach-reply-fake.ts";
export { FakeHeyReachDelivery } from "./heyreach-delivery-fake.ts";
export {
  FakeAutonomousSourcingLearningAgent,
  FakeAutonomousSourcingPersonaAgent,
  FakeAutonomousSourcingProfileJudge,
  FakeAutonomousTargetCompanyAgent,
  FakeCompanyGrowth,
  syntheticPersonaAgentOutput,
  syntheticTargetCompanyAgentOutput,
  type AutonomousSourcingLearningAgentFakeScenario,
  type AutonomousSourcingPersonaAgentFakeScenario,
  type AutonomousSourcingProfileJudgeFakeScenario,
  type AutonomousTargetCompanyAgentFakeScenario,
  type CompanyGrowthFakeScenario,
} from "./autonomous-sourcing-fakes.ts";
export {
  FakeMarketNewsResearch,
  fakeMarketNewsAnswer,
  type MarketNewsResearchFakeAnswer,
  type MarketNewsResearchFakeScenario,
} from "./market-signals-fakes.ts";
export {
  ScriptedAutonomousSourcingFitJudge,
  ScriptedAutonomousSourcingMoveReader,
  runAutonomousSourcingFitEvalCase,
  runAutonomousSourcingMoveEvalCase,
  type AutonomousSourcingFitEvalCase,
  type AutonomousSourcingFitEvalObservation,
  type AutonomousSourcingFitEvalReading,
  type AutonomousSourcingJudgeEvalPrompt,
  type AutonomousSourcingMoveEvalCase,
  type AutonomousSourcingMoveEvalObservation,
  type RecordedModelUsage,
} from "./autonomous-sourcing-judge-evals.ts";
export {
  createFakeBookingSecretCipher,
  FakeBookingProviderAdapter,
  type FakeBookingOperation,
  type FakeBookingSubscription,
} from "./booking-sync-fakes.ts";
export {
  FakeCalendlyApi,
  type FakeCalendlyEndpoint,
  type FakeCalendlyRequest,
} from "./calendly-fakes.ts";
export { FakeLinkedInRemoteControlStore } from "./linkedin-remote-control-store-fake.ts";
export { FakeLinkedInDeliveryStore } from "./linkedin-delivery-store-fake.ts";
export { FakeLinkedInInboundReducer } from "./linkedin-inbound-reducer-fake.ts";

export { FakeCompensationEstimator } from "./compensation-fakes.ts";
export {
  FakeGoogleCalendarApi,
  googleCalendarEventFixtures,
  googleCalendarFixtureEmails,
  type GoogleCalendarFakeCall,
  type GoogleCalendarFakeEndpoint,
  type GoogleCalendarFakeEventsPage,
  type GoogleCalendarFakeResponse,
} from "./google-calendar-fakes.ts";
