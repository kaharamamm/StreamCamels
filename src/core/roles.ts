import type { KickUserRef } from "../kick/types.js";

/** Who is speaking. "patron" is the channel owner: CamelBot obeys and is always professional to them. */
export type Role = "viewer" | "subscriber" | "og" | "vip" | "moderator" | "patron";

const RANK: Record<Role, number> = { viewer: 0, subscriber: 1, og: 2, vip: 3, moderator: 4, patron: 5 };

/** Badge types as Kick sends them in identity.badges[].type. */
const BADGE_ROLE: Record<string, Role> = {
  broadcaster: "patron",
  moderator: "moderator",
  vip: "vip",
  og: "og",
  subscriber: "subscriber",
  founder: "subscriber",
};

export function roleOf(sender: KickUserRef, broadcasterUserId: number): Role {
  if (sender.user_id === broadcasterUserId) return "patron";
  let best: Role = "viewer";
  for (const badge of sender.identity?.badges ?? []) {
    const role = BADGE_ROLE[badge.type];
    if (role && RANK[role] > RANK[best]) best = role;
  }
  return best;
}

export function atLeast(role: Role, minimum: Role): boolean {
  return RANK[role] >= RANK[minimum];
}
