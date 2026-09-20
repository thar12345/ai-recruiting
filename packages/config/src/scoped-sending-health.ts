/** Dedicated manual staging operator; never imported by an application runtime. */
const environment = {
  INSTANTLY_API_KEY: process.env.INSTANTLY_API_KEY,
  SUPABASE_PROJECT_REF: process.env.SUPABASE_PROJECT_REF,
  SUPABASE_REGION: process.env.SUPABASE_REGION,
  DIRECT_URL: process.env.DIRECT_URL,
  GITHUB_ACTIONS: process.env.GITHUB_ACTIONS,
  GITHUB_EVENT_NAME: process.env.GITHUB_EVENT_NAME,
  GITHUB_REF: process.env.GITHUB_REF,
  GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
  PROVENA_GITHUB_ENVIRONMENT: process.env.PROVENA_GITHUB_ENVIRONMENT,
  INSTANTLY_PROVIDER_EXECUTION_ENABLED:
    process.env.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
  SENDING_RELEASE_ENABLED: process.env.SENDING_RELEASE_ENABLED,
  SND06_INACTIVE_CAMPAIGN_ENABLED: process.env.SND06_INACTIVE_CAMPAIGN_ENABLED,
  TRIAGE_REPLY_SEND_ENABLED: process.env.TRIAGE_REPLY_SEND_ENABLED,
};
export function loadScopedSendingHealthEnvironment() {
  return {
    apiKey: environment.INSTANTLY_API_KEY,
    projectRef: environment.SUPABASE_PROJECT_REF,
    region: environment.SUPABASE_REGION,
    directUrl: environment.DIRECT_URL,
    githubActions: environment.GITHUB_ACTIONS,
    githubEventName: environment.GITHUB_EVENT_NAME,
    githubRef: environment.GITHUB_REF,
    githubRepository: environment.GITHUB_REPOSITORY,
    githubEnvironment: environment.PROVENA_GITHUB_ENVIRONMENT,
    positiveGates: [
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      environment.SENDING_RELEASE_ENABLED,
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
      environment.TRIAGE_REPLY_SEND_ENABLED,
    ],
  };
}
