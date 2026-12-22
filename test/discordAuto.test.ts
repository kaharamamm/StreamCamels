import { ChannelType, PermissionFlagsBits } from "discord.js";
import { describe, expect, it } from "vitest";
import { ActivityLog } from "../src/core/activity.js";
import { openDatabase } from "../src/db/database.js";
import { Feeds, shortNotes, takeNews } from "../src/discord/feeds.js";
import { mayAnswer, Testers } from "../src/discord/testers.js";
import { builtinLines, t, tIn, useLines } from "../src/i18n/i18n.js";
import { silentLogger } from "../src/logger.js";
import { SettingsStore } from "../src/settings/settings.js";

describe("Lines in the server's own language", () => {
  it("uses the chosen language, the chat language when none is chosen, and English for others", () => {
    useLines(builtinLines("tr"));
    expect(tIn("", "discord.tester.button")).toBe(t("discord.tester.button"));
    expect(tIn("", "discord.tester.button")).toBe("Test edici ol");
    expect(tIn("en", "discord.tester.button")).toBe("Become a tester");
    expect(tIn("de", "discord.tester.button")).toBe("Become a tester");
    expect(tIn("en", "discord.thanks.gift", { who: "FALCON", count: 3 })).toBe("FALCON gifted 3 subs on Kick. Thank you!");
    useLines(builtinLines("en"));
  });
});

describe("Who may answer tester requests", () => {
  const member = (id: string, rights: bigint[]) => ({ id, permissions: { has: (p: bigint) => rights.includes(p) } });
  it("lets the King, admins and moderators answer, nobody else", () => {
    expect(mayAnswer(member("1", []), "1")).toBe(true);
    expect(mayAnswer(member("2", [PermissionFlagsBits.Administrator]), "1")).toBe(true);
    expect(mayAnswer(member("3", [PermissionFlagsBits.ModerateMembers]), "1")).toBe(true);
    expect(mayAnswer(member("4", [PermissionFlagsBits.SendMessages]), "1")).toBe(false);
  });
});

describe("Release notes and what is new", () => {
  it("cuts long notes at a line end and keeps short ones whole", () => {
    expect(shortNotes("short", 100)).toEqual({ text: "short", cut: false });
    const long = Array.from({ length: 50 }, (_, i) => `- change ${i}`).join("\n");
    const out = shortNotes(long, 100);
    expect(out.cut).toBe(true);
    expect(out.text.length).toBeLessThanOrEqual(102);
    expect(out.text.endsWith("…")).toBe(true);
    expect(out.text).not.toMatch(/- chan\n/);
    expect(shortNotes("<!-- hidden -->\r\nshown", 100).text).toBe("shown");
  });

  it("reports nothing on the first look, then only new items", () => {
    const list = [{ id: 3, at: null }, { id: 2, at: null }, { id: 1, at: null }];
    const known = (seen: number[]) => takeNews(list, { seen, waiting: [], pre: [] }).waiting;
    expect(takeNews(list, null).waiting).toEqual([]);
    expect(known([1])).toEqual([2, 3]);
    expect(known([1, 2, 3])).toEqual([]);
  });
});

/** A server with one text channel and forums, enough for the feeds. */
function setup() {
  const db = openDatabase(":memory:");
  const settings = new SettingsStore(db);
  const sent: Array<{ channel: string; body: { content?: string; embeds?: Array<{ title?: string; description?: string }> } }> = [];
  const threads: Array<{ forum: string; name: string; content: string; tags?: string[] }> = [];
  const text = (id: string, name: string) => ({ id, name, type: ChannelType.GuildText, isSendable: () => true, send: async (body: never) => (sent.push({ channel: name, body }), { crosspost: async () => undefined }) });
  const forum = (id: string, name: string, tags: string[] = []) => ({
    id,
    name,
    type: ChannelType.GuildForum,
    isSendable: () => false,
    client: { user: { id: "bot" } },
    availableTags: tags.map((n, i) => ({ id: `${id}-${i}`, name: n })),
    async setAvailableTags(list: Array<{ name: string }>) {
      this.availableTags = list.map((x, i) => ({ id: `${id}-${i}`, name: x.name }));
    },
    threads: {
      fetchActive: async () => ({ threads: new Map(threads.filter((t) => t.forum === name).map((t, i) => [String(i), { name: t.name, parentId: id, ownerId: "bot", fetchStarterMessage: async () => ({ content: t.content, edit: async (b: { content: string }) => (t.content = b.content) }) }])) }),
      fetchArchived: async () => ({ threads: new Map() }),
      create: async (o: { name: string; message: { content: string }; appliedTags?: string[] }) => threads.push({ forum: name, name: o.name, content: o.message.content, tags: o.appliedTags }),
    },
  });
  const chans = [text("10", "devlog"), text("11", "clips"), forum("20", "games"), forum("21", "apps"), forum("22", "test-builds", ["Fixed"]), forum("23", "tester-bugs")];
  const guild = { channels: { cache: { get: (id: string) => chans.find((c) => c.id === id) } } };
  let fetched: string[] = [];
  let releases: unknown[] = [];
  let clips: unknown[] = [];
  const fetchFake = (async (url: string) => {
    fetched.push(url);
    const body = url.includes("github.com") ? releases : url.includes("/info") ? { id: 668 } : { data: { clips } };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  const feeds = new Feeds({ db, settings, activity: new ActivityLog(db), log: silentLogger(), now: () => 1, guild: () => guild as never, kickLink: () => "https://kick.com/MCVCKaharamamm", fetch: fetchFake });
  return {
    settings,
    feeds,
    sent,
    threads,
    chans,
    get fetched() {
      return fetched;
    },
    setReleases: (r: unknown[]) => ((releases = r), (fetched = [])),
    setClips: (c: unknown[]) => (clips = c),
  };
}

const release = (id: number, tag: string, pre = false) => ({ id, tag_name: tag, name: null, body: `Notes for ${tag}`, html_url: `https://github.com/x/y/releases/tag/${tag}`, draft: false, prerelease: pre });

describe("The studio's products on the server", () => {
  it("makes each product's forum post once, brings its text up to date and adds its tag to the tag forums", async () => {
    const h = setup();
    h.settings.update("discord", {
      studio: {
        ...h.settings.get().discord.studio,
        products: [
          { name: "Arcanomaly", kind: "game", text: "A card game.", link: "https://mcvcgames.com/", repo: "" },
          { name: "StreamCamels", kind: "app", text: "For streamers.", link: "", repo: "kaharamamm/StreamCamels" },
        ],
        gamesForumId: "20",
        appsForumId: "21",
        tagForumIds: ["22", "23"],
      },
    });
    const done = await h.feeds.syncProducts();
    expect(h.threads.map((t) => `${t.forum}:${t.name}`)).toEqual(["games:Arcanomaly", "apps:StreamCamels"]);
    expect(h.threads[0]!.content).toBe("A card game.\n\nhttps://mcvcgames.com/");
    expect(done.join(" ")).toContain("tags Arcanomaly, StreamCamels added");
    const tags = (h.chans[4] as { availableTags: Array<{ name: string }> }).availableTags.map((x) => x.name);
    expect(tags).toEqual(["Fixed", "Arcanomaly", "StreamCamels"]);

    // Again: nothing new is made; a changed text is edited in place.
    h.settings.update("discord", { studio: { ...h.settings.get().discord.studio, products: h.settings.get().discord.studio.products.map((p) => (p.name === "Arcanomaly" ? { ...p, text: "A deckbuilder." } : p)) } });
    const again = await h.feeds.syncProducts();
    expect(h.threads).toHaveLength(2);
    expect(h.threads[0]!.content).toBe("A deckbuilder.\n\nhttps://mcvcgames.com/");
    expect(again).toContain("Arcanomaly: post text updated");
  });

  it("posts only releases newer than the first look; a pre-release goes to the test builds forum with its tag", async () => {
    const h = setup();
    h.settings.update("discord", {
      studio: {
        ...h.settings.get().discord.studio,
        products: [{ name: "StreamCamels", kind: "app", text: "", link: "", repo: "kaharamamm/StreamCamels" }],
        releases: true,
        releasesChannelId: "10",
        gamesMention: "66",
        appsMention: "77",
        testBuildsForumId: "22",
      },
    });
    (h.chans[4] as { availableTags: Array<{ id: string; name: string }> }).availableTags.push({ id: "t-sc", name: "StreamCamels" });
    h.setReleases([release(2, "v0.3.13"), release(1, "v0.3.12")]);
    expect(await h.feeds.checkReleases()).toBe(0);
    expect(h.fetched[0]).toBe("https://api.github.com/repos/kaharamamm/StreamCamels/releases?per_page=10");

    h.setReleases([release(4, "v0.4.0-beta.1", true), release(3, "v0.3.14"), release(2, "v0.3.13"), release(1, "v0.3.12")]);
    expect(await h.feeds.checkReleases()).toBe(2);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.channel).toBe("devlog");
    expect(h.sent[0]!.body.content).toBe("<@&77> **StreamCamels v0.3.14** is out!");
    expect(h.sent[0]!.body.embeds?.[0]?.description).toBe("Notes for v0.3.14");
    expect(h.threads).toEqual([{ forum: "test-builds", name: "StreamCamels v0.4.0-beta.1", content: expect.stringContaining("New test build: **StreamCamels v0.4.0-beta.1**"), tags: ["t-sc"] }]);

    expect(await h.feeds.checkReleases()).toBe(0);
  });

  it("tries a release again on the next look when its post failed, and posts the others once", async () => {
    const h = setup();
    const products = [{ name: "Lore-Forge", kind: "app" as const, text: "", link: "", repo: "kaharamamm/Lore-Forge" }];
    h.settings.update("discord", { language: "en", studio: { ...h.settings.get().discord.studio, products, releases: true, releasesChannelId: "10" } });
    h.setReleases([release(1, "v1.3.0")]);
    expect(await h.feeds.checkReleases()).toBe(0);

    const devlog = h.chans[0] as { send: (body: never) => Promise<unknown> };
    const send = devlog.send;
    devlog.send = async (body: never) => {
      if (JSON.stringify(body).includes("v1.3.1")) throw new Error("Discord is down");
      return send(body);
    };
    h.setReleases([release(3, "v1.3.2"), release(2, "v1.3.1"), release(1, "v1.3.0")]);
    expect(await h.feeds.checkReleases()).toBe(1);
    expect(await h.feeds.checkReleases()).toBe(0);
    expect(h.sent.map((s) => s.body.content)).toEqual(["**Lore-Forge v1.3.2** is out!"]);

    devlog.send = send;
    expect(await h.feeds.checkReleases()).toBe(1);
    expect(await h.feeds.checkReleases()).toBe(0);
    expect(h.sent.map((s) => s.body.content)).toEqual(["**Lore-Forge v1.3.2** is out!", "**Lore-Forge v1.3.1** is out!"]);
  });

  it("does nothing while release posts are off", async () => {
    const h = setup();
    h.settings.update("discord", { studio: { ...h.settings.get().discord.studio, products: [{ name: "X", kind: "app", text: "", link: "", repo: "a/b" }], releasesChannelId: "10" } });
    expect(await h.feeds.checkReleases()).toBe(0);
    expect(h.fetched).toEqual([]);
  });
});

describe("Kick clips on the server", () => {
  it("posts clips made after the first look, oldest first, with their kick.com link", async () => {
    const h = setup();
    h.settings.update("discord", { clips: { enabled: true, channelId: "11" } });
    h.setClips([{ id: "clip_A", title: "Old one", creator: { username: "FALCON" } }]);
    expect(await h.feeds.checkClips()).toBe(0);
    h.setClips([
      { id: "clip_C", title: "Rampage", creator: { username: "FALCON" } },
      { id: "clip_B", title: "Throw", creator: { username: "Barış" } },
      { id: "clip_A", title: "Old one", creator: { username: "FALCON" } },
    ]);
    expect(await h.feeds.checkClips()).toBe(2);
    expect(h.sent.map((s) => s.body.content)).toEqual([
      "New clip: **Throw** (clipped by Barış) https://kick.com/mcvckaharamamm/clips/clip_B",
      "New clip: **Rampage** (clipped by FALCON) https://kick.com/mcvckaharamamm/clips/clip_C",
    ]);
    expect(h.fetched.filter((u) => u.includes("kick.com"))).toContain("https://web.kick.com/api/v1/channels/668/clips");
  });
});

describe("Tester requests", () => {
  function server() {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    settings.update("discord", { language: "en", testers: { enabled: true, roleId: "900", requestsChannelId: "50", welcomeChannelId: "51" } });
    const studio = settings.get().discord.studio;
    const product = (name: string, kind: "game" | "app") => ({ name, kind, text: "", link: "", repo: "" });
    settings.update("discord", { studio: { ...studio, products: [product("Arcanomaly", "game"), product("StreamCamels", "app")] } });
    const posts: Array<{ channel: string; body: { content?: string; embeds?: Array<{ title?: string; fields?: Array<{ name: string; value: string }> }>; components?: unknown[] } }> = [];
    const dms: string[] = [];
    const person = (id: string, name: string, rights: bigint[] = []) => {
      const roles = new Set<string>();
      return {
        id,
        displayName: name,
        roles: { cache: { has: (r: string) => roles.has(r) }, add: async (r: string) => void roles.add(r) },
        permissions: { has: (p: bigint) => rights.includes(p) },
        user: { createdTimestamp: 1_600_000_000_000 },
        joinedTimestamp: 1_700_000_000_000,
        displayAvatarURL: () => "https://cdn.example/a.png",
        send: async (text: string) => void dms.push(`${name}: ${text}`),
        has: (r: string) => roles.has(r),
      };
    };
    const people = new Map([
      ["1", person("1", "King")],
      ["2", person("2", "FALCON")],
      ["3", person("3", "Mod", [PermissionFlagsBits.ModerateMembers])],
      ["4", person("4", "Viewer")],
    ]);
    const chan = (id: string, name: string) => ({ id, name, isSendable: () => true, send: async (body: never) => void posts.push({ channel: name, body }) });
    const chans = new Map([
      ["50", chan("50", "tester-requests")],
      ["51", chan("51", "tester-chat")],
    ]);
    const guild = { name: "MCVC Games", members: { cache: people, fetch: async (id: string) => people.get(id) ?? null }, channels: { cache: chans } };
    const testers = new Testers({ db, settings, activity: new ActivityLog(db), log: silentLogger(), now: () => 1000, guild: () => guild as never, kingId: () => "1", kickOf: (id) => (id === "2" ? "falcon_kick" : null) });
    const replies: string[] = [];
    const base = (user: string) => ({ user: { id: user }, guild, isButton: () => false, isModalSubmit: () => false, reply: async (r: { content: string }) => void replies.push(r.content) });
    const button = (user: string, customId: string, extra: object = {}) => ({ ...base(user), isButton: () => true, customId, showModal: async () => void replies.push("form opened"), ...extra });
    // The answers as Discord sends them: the picked options' values and the note's text.
    const picks: Record<string, string[]> = { what: ["0", "1"], devices: ["android", "ios", "windows"] };
    const form = (user: string, note = "Pixel 8 and an old iPad") => ({
      ...base(user),
      isModalSubmit: () => true,
      customId: "tester:form",
      fields: {
        getStringSelectValues: (k: string) => picks[k] ?? [],
        getTextInputValue: (k: string) => {
          if (k !== "note") throw new Error("no such field");
          return note;
        },
      },
    });
    return { testers, posts, dms, replies, people, button, form, settings };
  }

  it("asks with lists: the studio's games and apps, the devices, and an optional note", () => {
    const h = server();
    const form = h.testers.form().toJSON() as unknown as { components: Array<{ label: string; component: { type: number; custom_id: string; max_values?: number; required?: boolean; options?: Array<{ label: string; value: string; description?: string }> } }> };
    const [what, devices, note] = form.components;
    expect(what?.label).toBe("What would you like to test?");
    expect(what?.component.options).toEqual([
      { label: "Arcanomaly", value: "0", description: "Game" },
      { label: "StreamCamels", value: "1", description: "App" },
    ]);
    expect(what?.component.max_values).toBe(2);
    expect(devices?.component.options?.map((o) => o.label)).toEqual(["Android", "iPhone or iPad", "Windows PC", "Mac", "Linux"]);
    expect(note?.component.custom_id).toBe("note");
    expect(note?.component.required).toBe(false);
    // Without a products list, what to test is written by hand.
    h.settings.update("discord", { studio: { ...h.settings.get().discord.studio, products: [] } });
    expect((h.testers.form().toJSON() as unknown as typeof form).components[0]?.component.custom_id).toBe("what");
    expect((h.testers.form().toJSON() as unknown as typeof form).components[0]?.component.type).toBe(4);
  });

  it("sends the form's answers to staff; a moderator's Approve gives the role and welcomes the tester", async () => {
    const h = server();
    expect(await h.testers.handle(h.button("2", "tester:apply") as never)).toBe(true);
    expect(h.replies).toEqual(["form opened"]);
    await h.testers.handle(h.form("2") as never);
    expect(h.replies.at(-1)).toBe("Thanks! Your request went to the team. You will hear back here on Discord.");
    const req = h.posts[0]!;
    expect(req.channel).toBe("tester-requests");
    expect(req.body.embeds?.[0]?.title).toBe("Tester request: FALCON");
    expect(req.body.embeds?.[0]?.fields?.map((f) => f.value)).toEqual(["Arcanomaly, StreamCamels", "Android, iPhone or iPad, Windows PC", "Pixel 8 and an old iPad", "<t:1600000000:D>", "<t:1700000000:D>", "falcon_kick"]);

    // Asking again while it waits, and a viewer pressing Approve, are both refused.
    await h.testers.handle(h.button("2", "tester:apply") as never);
    expect(h.replies.at(-1)).toBe("Your request is already with the team.");
    await h.testers.handle(h.button("4", "tester:yes:2") as never);
    expect(h.replies.at(-1)).toBe("Only the team and moderators can answer tester requests.");
    expect(h.people.get("2")!.has("900")).toBe(false);

    let updated: { embeds: Array<{ footer?: { text: string } }>; components: unknown[] } | null = null;
    const message = { content: "<@2>", embeds: [{ toJSON: () => ({ title: "Tester request: FALCON" }) }] };
    await h.testers.handle(h.button("3", "tester:yes:2", { message, deferUpdate: async () => undefined, editReply: async (u: never) => void (updated = u), followUp: async () => undefined }) as never);
    expect(h.people.get("2")!.has("900")).toBe(true);
    expect(updated!.embeds[0]!.footer?.text).toBe("Approved by Mod");
    expect(updated!.components).toEqual([]);
    expect(h.posts.at(-1)).toEqual({ channel: "tester-chat", body: expect.objectContaining({ content: "Welcome to the testers, <@2>! Start with the pinned post in the testing channels." }) });

    // Now a tester: the button says so.
    await h.testers.handle(h.button("2", "tester:apply") as never);
    expect(h.replies.at(-1)).toBe("You are already a tester. See you in the testing channels!");
  });

  it("Decline sends a kind direct message and gives no role; closed requests say so", async () => {
    const h = server();
    await h.testers.handle(h.form("4") as never);
    const message = { content: "<@4>", embeds: [] };
    await h.testers.handle(h.button("1", "tester:no:4", { message, deferUpdate: async () => undefined, editReply: async () => undefined, followUp: async () => undefined }) as never);
    expect(h.people.get("4")!.has("900")).toBe(false);
    expect(h.dms).toEqual(["Viewer: Thanks for offering to test for MCVC Games. The team said not this time; you can ask again later."]);

    h.settings.update("discord", { testers: { ...h.settings.get().discord.testers, enabled: false } });
    await h.testers.handle(h.button("4", "tester:apply") as never);
    expect(h.replies.at(-1)).toBe("Tester requests are closed right now.");
  });
});
