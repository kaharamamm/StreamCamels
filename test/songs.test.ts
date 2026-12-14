import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import { silentLogger } from "../src/logger.js";
import { parseLength, playlistIdFrom, videoIdFrom, YouTube } from "../src/songs/youtube.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();

/** The song safety check: says no to anything with "kötü" in it. */
class SafetyAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  calls = 0;
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    this.calls++;
    const bad = /kötü/i.test(req.input);
    const data = req.purpose === "songs" ? { safe: !bad, reason: bad ? "küfürlü" : null } : { reply: "tamam", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null };
    return { data: req.schema.parse(data), model: "claude-opus-5-5", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}

/** Fake YouTube pages with the same JSON YouTube embeds. */
const VIDEOS: Record<string, { title: string; author: string; seconds: number; embed?: boolean; family?: boolean; live?: boolean; status?: string }> = {
  AAAAAAAAAA1: { title: "Tarkan - Kuzu Kuzu", author: "Tarkan", seconds: 242 },
  BBBBBBBBBB2: { title: "Sezen Aksu - Firuze", author: "Sezen Aksu", seconds: 260 },
  CCCCCCCCCC3: { title: "Uzun Mix", author: "dj", seconds: 3600 },
  DDDDDDDDDD4: { title: "Gömülemez", author: "x", seconds: 200, embed: false },
  EEEEEEEEEE5: { title: "Yaş sınırlı", author: "x", seconds: 200, family: false },
  FFFFFFFFFF6: { title: "Kötü şarkı", author: "x", seconds: 200 },
  GGGGGGGGGG7: { title: "Earrape 10 hours", author: "x", seconds: 200 },
};
const SEARCH: Record<string, string[]> = { "kuzu kuzu": ["AAAAAAAAAA1"], firuze: ["CCCCCCCCCC3", "BBBBBBBBBB2"] };

/** A public playlist page as YouTube sends it in 2026 (lockupViewModel), with a deleted video and a live one left out. */
const LIST_ID = "PLtest0000000000000001";
const lockup = (id: string, title: string, author: string, len: string | null) => ({
  lockupViewModel: {
    contentId: id,
    contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
    contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBottomOverlayViewModel: { badges: len ? [{ thumbnailBadgeViewModel: { text: len } }] : [] } }] } },
    metadata: { lockupMetadataViewModel: { title: { content: title }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: author } }] }] } } } },
  },
});
function playlistPage(): string {
  const items = [
    lockup("AAAAAAAAAA1", "Tarkan - Kuzu Kuzu", "Tarkan", "4:02"),
    lockup("BBBBBBBBBB2", "Sezen Aksu - Firuze", "Sezen Aksu", "4:20"),
    lockup("XXXXXXXXXX0", "[Deleted video]", "", "0:00"),
    lockup("LLLLLLLLLL0", "Canlı yayın", "x", null),
    lockup("HHHHHHHHHH8", "Barış Manço - Gülpembe", "Barış Manço", "3:55"),
  ];
  const data = { metadata: { playlistMetadataRenderer: { title: "Yayın müzikleri" } }, contents: { list: items } };
  return `<html><script>var ytInitialData = ${JSON.stringify(data)};</script></html>`;
}

function youtubeRoutes(fake: FakeFetch): FakeFetch {
  return fake
    .on("GET", "https://www.youtube.com/results", (c) => {
      const q = c.url.searchParams.get("search_query") ?? "";
      const items = (SEARCH[q] ?? []).map((id) => {
        const v = VIDEOS[id]!;
        const len = `${Math.floor(v.seconds / 60)}:${String(v.seconds % 60).padStart(2, "0")}`;
        return { videoRenderer: { videoId: id, title: { runs: [{ text: v.title }] }, ownerText: { runs: [{ text: v.author }] }, lengthText: { simpleText: len } } };
      });
      return new Response(`<html><script>var ytInitialData = ${JSON.stringify({ contents: { list: items } })};</script></html>`);
    })
    .on("GET", "https://www.youtube.com/playlist", (c) => (c.url.searchParams.get("list") === LIST_ID ? new Response(playlistPage()) : new Response("<html></html>")))
    .on("GET", "https://www.youtube.com/watch", (c) => {
      const id = c.url.searchParams.get("v") ?? "";
      const v = VIDEOS[id];
      const p = v
        ? {
            videoDetails: { videoId: id, title: v.title, author: v.author, lengthSeconds: String(v.seconds), isLiveContent: Boolean(v.live) },
            playabilityStatus: { status: v.status ?? "OK", playableInEmbed: v.embed ?? true },
            microformat: { playerMicroformatRenderer: { isFamilySafe: v.family ?? true } },
          }
        : { playabilityStatus: { status: "ERROR" } };
      return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(p)};var meta = 1;</script>`);
    });
}

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

function harness() {
  const ai = new SafetyAi();
  const fake = youtubeRoutes(
    new FakeFetch()
      .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
      .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `m-${Math.random()}` } }))
      .on("GET", `${API}/users`, () => json({ data: [] }))
      .on("GET", `${API}/channels`, () => json({ data: [] })),
  );
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  const viewer = (content: string, id: string, senderId = 2002, senderName = "ali", badges: string[] = []) => bot.handleChat(chatMessage({ content, message_id: id, senderId, senderName, badges }));
  return { bot, ai, fake, posts, viewer };
}

describe("YouTube links and lengths", () => {
  it("reads video ids from every kind of link, and lengths", () => {
    expect(videoIdFrom("https://www.youtube.com/watch?v=NAHRpEqgcL4&t=10")).toBe("NAHRpEqgcL4");
    expect(videoIdFrom("youtu.be/NAHRpEqgcL4")).toBe("NAHRpEqgcL4");
    expect(videoIdFrom("https://youtube.com/shorts/NAHRpEqgcL4")).toBe("NAHRpEqgcL4");
    expect(videoIdFrom("https://music.youtube.com/watch?v=NAHRpEqgcL4&list=x")).toBe("NAHRpEqgcL4");
    expect(videoIdFrom("tarkan kuzu kuzu")).toBeNull();
    expect(parseLength("4:02")).toBe(242);
    expect(parseLength("1:02:03")).toBe(3723);
    expect(playlistIdFrom(`https://www.youtube.com/playlist?list=${LIST_ID}`)).toBe(LIST_ID);
    expect(playlistIdFrom(`https://www.youtube.com/watch?v=AAAAAAAAAA1&list=${LIST_ID}&index=2`)).toBe(LIST_ID);
    expect(playlistIdFrom(LIST_ID)).toBe(LIST_ID);
    expect(playlistIdFrom("https://www.youtube.com/watch?v=AAAAAAAAAA1")).toBeNull();
  });

  it("reads a playlist page, leaving out deleted and live videos", async () => {
    const yt = new YouTube(youtubeRoutes(new FakeFetch()).fetch, silentLogger());
    const page = await yt.playlist(LIST_ID);
    expect(page?.title).toBe("Yayın müzikleri");
    expect(page?.videos.map((v) => `${v.id}:${v.author}:${v.seconds}`)).toEqual(["AAAAAAAAAA1:Tarkan:242", "BBBBBBBBBB2:Sezen Aksu:260", "HHHHHHHHHH8:Barış Manço:235"]);
    expect(await yt.playlist("PLnothing00000000000")).toBeNull();
  });

  it("parses YouTube's search and video pages", async () => {
    const yt = new YouTube(youtubeRoutes(new FakeFetch()).fetch, silentLogger());
    expect(await yt.search("kuzu kuzu")).toEqual([{ id: "AAAAAAAAAA1", title: "Tarkan - Kuzu Kuzu", author: "Tarkan", seconds: 242, live: false }]);
    expect(await yt.info("DDDDDDDDDD4")).toMatchObject({ title: "Gömülemez", embeddable: false, familySafe: true, playable: true });
    expect(await yt.info("ZZZZZZZZZZ0")).toBeNull();
  });
});

describe("song requests", () => {
  it("queues requests from chat with every check, and answers in chat", async () => {
    const { bot, posts, viewer } = harness();
    await viewer("!sr kuzu kuzu", "s1");
    expect(posts().at(-1)).toBe("“Tarkan - Kuzu Kuzu” sıraya girdi: #1.");
    // A too-long first search result is passed over for the next one that fits.
    await viewer("!sr firuze", "s2", 3003, "veli");
    expect(posts().at(-1)).toBe("“Sezen Aksu - Firuze” sıraya girdi: #2, yaklaşık 4 dk sonra.");
    const tries: Array<[string, string]> = [
      ["!sr https://youtu.be/AAAAAAAAAA1", "o şarkı zaten sırada."],
      ["!sr https://youtu.be/CCCCCCCCCC3", "çok uzun. En fazla 8 dakika."],
      ["!sr https://youtu.be/DDDDDDDDDD4", "sahibi o videonun YouTube dışında çalınmasına izin vermiyor. Başka bir sürümünü dene."],
      ["!sr https://youtu.be/EEEEEEEEEE5", "o video yaş sınırlı, yayında çalamam."],
      ["!sr https://youtu.be/FFFFFFFFFF6", "o şarkı bu yayına uygun değil (küfürlü)."],
      ["!sr https://youtu.be/GGGGGGGGGG7", "o şarkı bu yayına uygun değil."],
      ["!sr böyle bir şarkı yok", "o şarkıyı YouTube'da bulamadım."],
      ["!sr", "hangi şarkı? Örnek: !sr Tarkan Kuzu Kuzu"],
    ];
    let n = 0;
    for (const [cmd, answer] of tries) {
      await viewer(cmd, `t${n}`, 4000 + n++, `kisi${n}`);
      expect(posts().at(-1)).toBe(answer);
    }
    // Two songs each at most; the queue is not cleared by refusals.
    expect(bot.songs.queue().map((s) => s.title)).toEqual(["Tarkan - Kuzu Kuzu", "Sezen Aksu - Firuze"]);
    // (Straight to the queue: the same person in chat would still be in the 10-second !sr cooldown.)
    bot.settings.update("songs", { perUser: 1 });
    expect(await bot.songs.request({ query: "https://youtu.be/BBBBBBBBBB2", userId: 2002, username: "ali", role: "viewer", source: "chat" })).toEqual({ ok: false, code: "perUser" });
    bot.settings.update("songs", { enabled: false });
    await viewer("!sr kuzu kuzu", "s10", 5005, "yeni");
    expect(posts().at(-1)).toBe("şarkı istekleri şu an kapalı.");
  });

  it("plays through the player in OBS: starts when it is open, moves on when a song ends or fails", async () => {
    const { bot, viewer } = harness();
    await viewer("!sr kuzu kuzu", "s1");
    await viewer("!sr https://youtu.be/BBBBBBBBBB2", "s2", 3003, "veli");
    // Nothing plays until the player page in OBS says it is there.
    expect(bot.songs.current()).toBeNull();
    bot.songs.playerEvent({ event: "ready" });
    expect(bot.songs.current()?.title).toBe("Tarkan - Kuzu Kuzu");
    expect(bot.songs.state()).toMatchObject({ current: { videoId: "AAAAAAAAAA1", username: "ali" }, paused: false, volume: 40, showCard: true });
    bot.songs.playerEvent({ event: "progress", songId: bot.songs.current()!.id, at: 120 });
    expect(bot.songs.position()).toBe(120);
    bot.songs.playerEvent({ event: "ended", songId: bot.songs.current()!.id });
    expect(bot.songs.current()?.title).toBe("Sezen Aksu - Firuze");
    bot.songs.playerEvent({ event: "error", songId: bot.songs.current()!.id, code: 150 });
    expect(bot.songs.current()).toBeNull();
    expect(bot.songs.history().map((s) => `${s.title}:${s.status}`)).toEqual(["Sezen Aksu - Firuze:failed", "Tarkan - Kuzu Kuzu:played"]);
  });

  it("waits while a scene screen's music is on air and goes on after, from where it was", async () => {
    const { bot, viewer } = harness();
    bot.songs.playerEvent({ event: "ready" });
    await viewer("!sr kuzu kuzu", "s1");
    const playing = bot.songs.current()!.id;
    const local = { "x-camelbot": "panel" };
    const music = (kind: string, on: boolean) => bot.privateServer.inject({ method: "POST", url: "/api/overlay/scene-music", headers: local, payload: { kind, on } });
    expect((await music("brb", true)).json()).toMatchObject({ held: true });
    expect(bot.songs.state()).toMatchObject({ paused: true, current: { id: playing } });
    // A song asked for meanwhile waits in the queue; nothing new starts.
    await viewer("!sr https://youtu.be/BBBBBBBBBB2", "s2", 3003, "veli");
    bot.songs.playerEvent({ event: "ended", songId: playing });
    expect(bot.songs.current()).toBeNull();
    expect(bot.songs.queue()).toHaveLength(1);
    // Off air: after a moment (another screen may come on air first) the queue moves again.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await music("brb", false);
      expect(bot.songs.current()).toBeNull();
      vi.advanceTimersByTime(1600);
    } finally {
      vi.useRealTimers();
    }
    expect(bot.songs.current()?.title).toBe("Sezen Aksu - Firuze");
    expect(bot.songs.state().paused).toBe(false);
    // The song the music paused goes on; one the streamer paused stays paused.
    await music("ending", true);
    expect(bot.songs.state().paused).toBe(true);
    bot.songs.hold(false);
    expect(bot.songs.state().paused).toBe(false);
    bot.songs.pause();
    bot.songs.hold(true);
    bot.songs.hold(false);
    expect(bot.songs.state().paused).toBe(true);
    expect((await music("game", true)).statusCode).toBe(400);
  });

  it("lets mods and the King control it: skip, pause, volume, remove, move, play now, clear", async () => {
    const { bot, posts, viewer } = harness();
    bot.songs.playerEvent({ event: "ready" });
    await viewer("!sr kuzu kuzu", "s1");
    await viewer("!sr https://youtu.be/BBBBBBBBBB2", "s2", 3003, "veli");
    await viewer("!sr https://youtu.be/AAAAAAAAAA1", "s3", 3004, "ayse");
    expect(posts().at(-1)).toBe("o şarkı zaten sırada.");
    await viewer("!çalan", "c1", 6006, "can");
    expect(posts().at(-1)).toBe("Şu an: “Tarkan - Kuzu Kuzu”, ali istedi (0:00 / 4:02) youtu.be/AAAAAAAAAA1");
    await viewer("!atla", "a1");
    expect(posts().at(-1)).not.toContain("atlandı");
    await viewer("!atla", "a2", 7007, "modali", ["moderator"]);
    expect(posts().at(-1)).toBe("“Tarkan - Kuzu Kuzu” atlandı.");
    await viewer("!duraklat", "p1", 7007, "modali", ["moderator"]);
    expect(bot.songs.state().paused).toBe(true);
    await viewer("!devam", "p2", 7007, "modali", ["moderator"]);
    expect(bot.songs.state().paused).toBe(false);
    await viewer("!ses 70", "v1", 7007, "modali", ["moderator"]);
    expect(bot.settings.get().songs.volume).toBe(70);
    await viewer("!sr https://youtu.be/AAAAAAAAAA1", "s4", 8008, "son");
    await viewer("!sıra", "q1", 6006, "can");
    expect(posts().at(-1)).toBe("Sırada 1 şarkı (4:02): 1) Tarkan - Kuzu Kuzu (son)");
    await viewer("!şarkımısil", "r1", 8008, "son");
    expect(posts().at(-1)).toBe("“Tarkan - Kuzu Kuzu” sıradan çıktı.");
    await bot.songs.request({ query: "https://youtu.be/AAAAAAAAAA1", userId: null, username: "you", role: "patron", source: "panel" });
    await bot.songs.request({ query: "https://youtu.be/CCCCCCCCCC3", userId: null, username: "you", role: "patron", source: "panel" });
    const long = bot.songs.queue().find((s) => s.videoId === "CCCCCCCCCC3")!;
    expect(bot.songs.move(long.id, 0)).toBe(true);
    expect(bot.songs.queue()[0]?.videoId).toBe("CCCCCCCCCC3");
    expect(bot.songs.playNow(bot.songs.queue()[1]!.id)).toBe(true);
    expect(bot.songs.current()?.videoId).toBe("AAAAAAAAAA1");
    expect(bot.songs.clear()).toBe(1);
    expect(bot.songs.queue()).toEqual([]);
  });

  it("does the King's song orders", async () => {
    const { bot, posts } = harness();
    bot.songs.playerEvent({ event: "ready" });
    const order = (actions: unknown) => bot.executor.run(actions as never);
    expect(await order([{ type: "song", target: "request", text: "kuzu kuzu", minutes: null, options: null }])).toEqual(["Kralım, “Tarkan - Kuzu Kuzu” çalıyor."]);
    expect(await order([{ type: "song", target: "volume", text: null, minutes: 25, options: null }])).toEqual([]);
    expect(bot.settings.get().songs.volume).toBe(25);
    expect(await order([{ type: "song", target: "skip", text: null, minutes: null, options: null }])).toEqual([]);
    expect(await order([{ type: "song", target: "skip", text: null, minutes: null, options: null }])).toEqual(["Kralım, şu an şarkı çalmıyor."]);
    expect(posts()).toEqual([]);
  });
});

describe("background music and replays", () => {
  async function withPlaylist() {
    const h = harness();
    await expect(h.bot.playlists.add("https://www.youtube.com/watch?v=x")).rejects.toThrow(/not a YouTube playlist link/);
    await expect(h.bot.playlists.add("https://www.youtube.com/playlist?list=PLnothing00000000000")).rejects.toThrow(/no songs/);
    const list = await h.bot.playlists.add(`https://www.youtube.com/playlist?list=${LIST_ID}`);
    expect(list).toMatchObject({ name: "Yayın müzikleri", count: 3, seconds: 242 + 260 + 235 });
    // Saving the same list again reads it again instead of making a second one.
    await h.bot.playlists.add(LIST_ID);
    expect(h.bot.playlists.list()).toHaveLength(1);
    return { ...h, list };
  }

  it("plays a playlist when nobody asked for a song, and a request cuts in right away", async () => {
    const { bot, list, viewer } = await withPlaylist();
    expect(bot.playlists.start(list.id, false)).toBe(true);
    bot.songs.backgroundChanged();
    // Nothing plays without the player open in OBS.
    expect(bot.songs.current()).toBeNull();
    bot.songs.playerEvent({ event: "ready" });
    expect(bot.songs.state().current).toMatchObject({ videoId: "AAAAAAAAAA1", username: "Yayın müzikleri", source: "playlist" });
    bot.songs.playerEvent({ event: "ended", songId: bot.songs.current()!.id });
    expect(bot.songs.current()?.videoId).toBe("BBBBBBBBBB2");
    // A background song holds nobody up, and the same song may still be requested.
    expect(bot.songs.waitSeconds()).toBe(0);
    await viewer("!sr https://youtu.be/BBBBBBBBBB2", "s1");
    expect(bot.songs.current()).toMatchObject({ videoId: "BBBBBBBBBB2", username: "ali", source: "chat" });
    bot.songs.playerEvent({ event: "ended", songId: bot.songs.current()!.id });
    // The playlist goes on where it was; Played lists the request only.
    expect(bot.songs.current()).toMatchObject({ videoId: "HHHHHHHHHH8", source: "playlist" });
    expect(bot.songs.history().map((s) => s.username)).toEqual(["ali"]);
    bot.songs.playerEvent({ event: "ended", songId: bot.songs.current()!.id });
    expect(bot.songs.current()?.videoId).toBe("AAAAAAAAAA1"); // loops
    // Stopping it ends the playlist song at once.
    bot.playlists.stop();
    bot.songs.backgroundChanged();
    expect(bot.songs.current()).toBeNull();
    expect(bot.songs.history()).toHaveLength(1);
  });

  it("skips songs that will not play, stops at the end of the stream, and removes lists", async () => {
    const { bot, list } = await withPlaylist();
    bot.playlists.start(list.id, true);
    expect(bot.playlists.background()).toEqual({ playlistId: list.id, name: "Yayın müzikleri", shuffle: true });
    bot.songs.playerEvent({ event: "ready" });
    const first = bot.songs.current()!;
    bot.songs.playerEvent({ event: "error", songId: first.id, code: 150 });
    // Two full rounds: the failed song never comes back.
    const played: string[] = [];
    for (let i = 0; i < 4; i++) {
      const c = bot.songs.current()!;
      played.push(c.videoId);
      bot.songs.playerEvent({ event: "ended", songId: c.id });
    }
    expect(played).not.toContain(first.videoId);
    expect(bot.songs.history()).toEqual([]);
    // The stream ending stops the background music.
    const event = (type: string, payload: unknown) => bot.bus.emit("kick.event", { messageId: `${type}-${Math.random()}`, subscriptionId: undefined, type, version: "1", timestamp: "", payload });
    event("livestream.status.updated", { is_live: false });
    expect(bot.playlists.background()).toBeNull();
    expect(bot.songs.current()).toBeNull();
    bot.playlists.start(list.id, false);
    expect(bot.playlists.remove(list.id)).toBe(true);
    expect(bot.playlists.background()).toBeNull();
    expect(bot.playlists.list()).toEqual([]);
  });

  it("plays a played song again as the King's request, and an idle player does not keep reloading the panel", async () => {
    const { bot, viewer } = harness();
    let changes = 0;
    const before = bot.songs.onChange;
    bot.songs.onChange = () => {
      changes++;
      before?.();
    };
    bot.songs.playerEvent({ event: "ready" });
    bot.songs.playerEvent({ event: "ready" });
    bot.songs.playerEvent({ event: "ready" });
    expect(changes).toBe(1);
    await viewer("!sr https://youtu.be/CCCCCCCCCC3", "s0"); // too long for a viewer
    await bot.songs.request({ query: "https://youtu.be/CCCCCCCCCC3", userId: null, username: "you", role: "patron", source: "panel" });
    const long = bot.songs.current()!;
    bot.songs.playerEvent({ event: "ended", songId: long.id });
    const r = await bot.songs.replay(long.id, { userId: null, username: "you" });
    expect(r.ok).toBe(true);
    expect(bot.songs.current()).toMatchObject({ videoId: "CCCCCCCCCC3", username: "you", source: "panel" });
    expect((await bot.songs.replay(9999, { userId: null, username: "you" })).ok).toBe(false);
  });
});

describe("songs with other sounds, edge cases (QA 14 Dec 2026)", () => {
  it("starts no song over a shared video or scene music, and keeps a pause made during them", async () => {
    const { bot } = harness();
    bot.songs.playerEvent({ event: "ready" });
    bot.songs.hold(true, "video");
    expect((await bot.songs.request({ query: "https://youtu.be/AAAAAAAAAA1", userId: 2002, username: "ali", role: "viewer", source: "chat" })).ok).toBe(true);
    expect(bot.songs.current()).toBeNull();
    bot.songs.hold(true, "scene");
    bot.songs.hold(false, "video");
    expect(bot.songs.current()).toBeNull();
    bot.songs.hold(false, "scene");
    expect(bot.songs.current()?.title).toBe("Tarkan - Kuzu Kuzu");
    bot.songs.hold(true);
    expect(bot.songs.pause()).toBe(true);
    bot.songs.hold(false);
    expect(bot.songs.state().paused).toBe(true);
  });

  it("refuses the second of two quick requests for the same song", async () => {
    const { bot } = harness();
    const [a, b] = await Promise.all([
      bot.songs.request({ query: "https://youtu.be/AAAAAAAAAA1", userId: 2002, username: "ali", role: "viewer", source: "chat" }),
      bot.songs.request({ query: "kuzu kuzu", userId: 3003, username: "veli", role: "viewer", source: "chat" }),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(bot.songs.queue()).toHaveLength(1);
  });
});
