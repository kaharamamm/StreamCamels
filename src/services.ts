import type { BudgetGuard } from "./ai/budget.js";
import type { AiRouter } from "./ai/router.js";
import type { MemoryStore } from "./brain/memory.js";
import type { Config } from "./config.js";
import type { LiveState } from "./core/liveState.js";
import type { RecentChat } from "./core/recentChat.js";
import type { ViewerDirectory } from "./core/viewers.js";
import type { Database } from "./db/database.js";
import type { Logger } from "./logger.js";
import type { KickApi } from "./kick/api.js";
import type { TokenStore } from "./kick/tokens.js";

/** Everything features need, handed to each plugin factory. */
export interface Services {
  config: Config;
  log: Logger;
  db: Database;
  api: KickApi;
  tokens: TokenStore;
  live: LiveState;
  recent: RecentChat;
  memory: MemoryStore;
  viewers: ViewerDirectory;
  ai: AiRouter;
  budget: BudgetGuard;
  fetchImpl: typeof fetch;
  now: () => number;
  /** The streamer's user id (= the channel), once logged in. */
  homeId(): number | undefined;
  /** CamelBot's own Kick account id, if a separate account is logged in. */
  botUserId(): number | undefined;
  /** Post to chat (optionally as a reply) and remember it in the recent chat. */
  say(text: string, replyToMessageId?: string): Promise<void>;
}
