import { setChatRolloutEveryone } from "./chat-rollout-switch";

export default async function globalSetup(): Promise<void> {
  await setChatRolloutEveryone(true);
}
