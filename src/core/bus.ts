import type { Logger } from "../logger.js";
import type { ChatMessage, KickEventEnvelope } from "../kick/types.js";

/** Internal events. Plugins and features listen here instead of talking to Kick directly. */
export interface BusEvents {
  /** Every verified Kick webhook delivery. */
  "kick.event": KickEventEnvelope;
  /** A validated chat message in the home channel. */
  "kick.chat": ChatMessage;
}

type Handler<T> = (payload: T) => void | Promise<void>;

export class Bus {
  private readonly handlers = new Map<keyof BusEvents, Set<Handler<never>>>();

  constructor(private readonly log: Logger) {}

  on<K extends keyof BusEvents>(event: K, handler: Handler<BusEvents[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as Handler<never>);
    return () => set.delete(handler as Handler<never>);
  }

  /** Runs every handler; one failing handler never stops the others or the caller. Resolves when all settle. */
  async emit<K extends keyof BusEvents>(event: K, payload: BusEvents[K]): Promise<void> {
    const set = this.handlers.get(event);
    if (!set) return;
    await Promise.all(
      [...set].map(async (h) => {
        try {
          await (h as Handler<BusEvents[K]>)(payload);
        } catch (err) {
          this.log.error({ err, event }, "bus handler failed");
        }
      }),
    );
  }
}
