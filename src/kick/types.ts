import { z } from "zod";

/** Kick accounts CamelBot can hold tokens for: the channel owner, and an optional separate bot account. */
export type KickAccount = "streamer" | "bot";

const badgeSchema = z.object({
  text: z.string(),
  type: z.string(),
  count: z.number().optional(),
});

export const userRefSchema = z.object({
  user_id: z.number(),
  username: z.string(),
  is_anonymous: z.boolean().optional(),
  is_verified: z.boolean().optional(),
  profile_picture: z.string().optional(),
  channel_slug: z.string().optional(),
  identity: z
    .object({
      username_color: z.string().optional(),
      badges: z.array(badgeSchema).default([]),
    })
    .nullish(),
});

export type KickBadge = z.infer<typeof badgeSchema>;
export type KickUserRef = z.infer<typeof userRefSchema>;

/** Payload of the `chat.message.sent` webhook (v1). Unknown fields are dropped. */
export const chatMessageSchema = z.object({
  message_id: z.string(),
  broadcaster: userRefSchema,
  sender: userRefSchema,
  content: z.string(),
  emotes: z.array(z.unknown()).nullish(),
  replies_to: z
    .object({
      message_id: z.string(),
      content: z.string(),
      sender: userRefSchema,
    })
    .nullish(),
  created_at: z.string().optional(),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;

/**
 * Every verified webhook delivery, before per-type handling.
 * Typed payloads for follows, subs, gifts, KICKs and rewards are added in Phase 2 from the docs.
 */
export interface KickEventEnvelope {
  messageId: string;
  subscriptionId: string | undefined;
  type: string;
  version: string;
  timestamp: string;
  payload: unknown;
}

/** Events CamelBot subscribes to (names exactly as in docs.kick.com/events/event-types). */
export const WANTED_EVENTS: ReadonlyArray<{ name: string; version: number }> = [
  { name: "chat.message.sent", version: 1 },
  { name: "channel.followed", version: 1 },
  { name: "channel.subscription.new", version: 1 },
  { name: "channel.subscription.renewal", version: 1 },
  { name: "channel.subscription.gifts", version: 1 },
  { name: "kicks.gifted", version: 1 },
  { name: "channel.reward.redemption.updated", version: 1 },
  { name: "livestream.status.updated", version: 1 },
  { name: "livestream.metadata.updated", version: 1 },
  { name: "moderation.banned", version: 1 },
];

export interface KickUser {
  user_id: number;
  name: string;
  email?: string;
  profile_picture?: string;
}

export interface KickChannel {
  broadcaster_user_id: number;
  slug: string;
  stream_title: string;
  channel_description?: string;
  category?: { id: number; name: string; thumbnail?: string };
  active_subscribers_count?: number;
  active_gifted_subscribers_count?: number;
  canceled_subscribers_count?: number;
  /** Kick also sends the stream key and ingest URL for the owner's own channel; CamelBot never keeps or shows them. */
  stream?: { is_live?: boolean; viewer_count?: number; start_time?: string; language?: string; is_mature?: boolean; custom_tags?: string[] };
}

export interface KicksLeaderboardEntry {
  user_id: number;
  username: string;
  gifted_amount: number;
  rank: number;
}

export interface KickReward {
  id: string;
  title: string;
  cost: number;
  description?: string;
  background_color?: string;
  is_enabled?: boolean;
  is_paused?: boolean;
  is_user_input_required?: boolean;
}

export interface KickSubscription {
  id: string;
  app_id: string;
  broadcaster_user_id: number;
  event: string;
  version: number;
  method: string;
  created_at: string;
  updated_at: string;
}
