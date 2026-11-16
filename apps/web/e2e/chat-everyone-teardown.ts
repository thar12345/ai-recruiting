import { setChatRolloutEveryone } from "./chat-rollout-switch";

export default async function globalTeardown(): Promise<void> {
  await setChatRolloutEveryone(false);
}
