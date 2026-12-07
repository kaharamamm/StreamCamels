import type { Database } from "../db/database.js";
import { foldTr } from "../core/text.js";

export interface Profile {
  userId: number;
  nickname: string | null;
  facts: string[];
  aiReplies: number;
  hostility: number;
  /** The viewer asked CamelBot to forget them: nothing is stored. */
  forget: boolean;
}

interface ProfileRow {
  user_id: number;
  nickname: string | null;
  facts: string;
  ai_replies: number;
  hostility: number;
  forget: number;
}

export const MAX_FACTS = 15;
const MAX_FACT_LENGTH = 140;

/** What CamelBot remembers about each person (facts, nickname, how often they fight with it). */
export class MemoryStore {
  /** Called after any change (an open person card in the panel reloads). */
  onChange: (() => void) | undefined;

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  get(userId: number): Profile {
    const row = this.db.prepare("SELECT * FROM viewer_profiles WHERE user_id = ?").get(userId) as ProfileRow | undefined;
    if (!row) return { userId, nickname: null, facts: [], aiReplies: 0, hostility: 0, forget: false };
    let facts: string[] = [];
    try {
      facts = JSON.parse(row.facts) as string[];
    } catch {
      facts = [];
    }
    return { userId, nickname: row.nickname, facts, aiReplies: row.ai_replies, hostility: row.hostility, forget: row.forget === 1 };
  }

  private save(p: Profile): void {
    this.db
      .prepare(
        `INSERT INTO viewer_profiles (user_id, nickname, facts, ai_replies, hostility, forget, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET nickname = excluded.nickname, facts = excluded.facts,
           ai_replies = excluded.ai_replies, hostility = excluded.hostility, forget = excluded.forget, updated_at = excluded.updated_at`,
      )
      .run(p.userId, p.nickname, JSON.stringify(p.facts), p.aiReplies, p.hostility, p.forget ? 1 : 0, this.now());
    this.onChange?.();
  }

  /** After CamelBot answered someone: count it and store what it learned (unless they asked to be forgotten). */
  afterReply(userId: number, update: { facts?: string[]; nickname?: string | null; hostile?: boolean }): Profile {
    const p = this.get(userId);
    p.aiReplies += 1;
    if (!p.forget) {
      for (const fact of update.facts ?? []) addFact(p, fact);
      if (update.nickname && update.nickname.trim()) p.nickname = update.nickname.trim().slice(0, 40);
      if (update.hostile) p.hostility += 1;
    }
    this.save(p);
    return p;
  }

  /** A note the patron asked CamelBot to remember about someone. Overrides an earlier "forget me". */
  addNote(userId: number, fact: string): void {
    const p = this.get(userId);
    p.forget = false;
    addFact(p, fact);
    this.save(p);
  }

  /** Deletes everything about the person and stops remembering them. */
  forget(userId: number): void {
    this.save({ userId, nickname: null, facts: [], aiReplies: 0, hostility: 0, forget: true });
  }

  /** The patron edits what CamelBot knows (panel People page). Editing means they want the person remembered. */
  setProfile(userId: number, patch: { nickname?: string | null; facts?: string[] }): Profile {
    const p = this.get(userId);
    p.forget = false;
    if (patch.nickname !== undefined) p.nickname = patch.nickname && patch.nickname.trim() ? patch.nickname.trim().slice(0, 40) : null;
    if (patch.facts !== undefined) {
      p.facts = [];
      for (const fact of patch.facts) addFact(p, fact);
    }
    this.save(p);
    return p;
  }

  /** Lets CamelBot remember the person again (they asked, or the patron did). */
  remember(userId: number): void {
    const p = this.get(userId);
    p.forget = false;
    this.save(p);
  }
}

function addFact(p: Profile, raw: string): void {
  const fact = raw.replace(/\s+/g, " ").trim().slice(0, MAX_FACT_LENGTH);
  if (fact.length < 3) return;
  const key = foldTr(fact);
  p.facts = p.facts.filter((f) => foldTr(f) !== key);
  p.facts.push(fact);
  if (p.facts.length > MAX_FACTS) p.facts = p.facts.slice(-MAX_FACTS);
}
