import { useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import { Header, HelpExamples } from "../components";
import { chatCommand } from "../format";
import { COMMAND_EXAMPLES, entryInChat, FIELD_HELP, forPc, inChat, ORDERS, PANEL_HELP, SCREEN_HELP, SECTION_HELP, TROUBLE, type HelpEntry } from "../help";
import { useChatLines } from "../lines";
import { AboutPart } from "./About";
import { useLive } from "../store";
import { GuideIndex, guidesMatch } from "../guides";

interface BuiltIn {
  name: string;
  /** Its name in the chat language (the other one is among the aliases). */
  shown: string;
  aliases: string[];
  description: string;
  minRole: string;
  enabled: boolean;
}

const WHO: Record<string, string> = {
  viewer: "everyone",
  subscriber: "subs and up",
  og: "OGs and up",
  vip: "VIPs and up",
  moderator: "mods and you",
  patron: "only you",
};

const PARTS: Array<[string, string]> = [
  ["guides", "Setup guides"],
  ["start", "Start here"],
  ["orders", "Your orders"],
  ["commands", "Chat commands"],
  ["dota", "Dota"],
  ["screens", "Screens"],
  ["settings", "Settings"],
  ["problems", "Problems"],
  ["about", "About"],
];

/** Everything CamelBot does, with examples, searchable. The same texts as the "?" buttons (help.ts). */
export function Help() {
  const { settings, system } = useLive();
  const [q, setQ] = useState("");
  const [builtIn, setBuiltIn] = useState<BuiltIn[] | null>(null);
  useEffect(() => {
    api<{ builtIn: BuiltIn[] }>("/api/commands")
      .then((d) => setBuiltIn(d.builtIn))
      .catch(() => setBuiltIn([]));
  }, []);

  const needle = q.trim().toLocaleLowerCase("tr-TR");
  const hit = (...texts: Array<string | undefined>) => !needle || texts.filter(Boolean).join(" ").toLocaleLowerCase("tr-TR").includes(needle);
  const entryHit = (e: HelpEntry) => hit(e.title, ...e.body, ...(e.examples ?? []).flat());

  // Examples and command names follow the chat language: Turkish in a Turkish chat, else English.
  const lang = settings?.bot.language ?? "en";
  const { word } = useChatLines();
  const yes = word("king.word.yes") || "yes";
  const no = word("king.word.no") || "cancel";
  const name = settings?.bot.name ?? "CamelBot";
  const call = name.toLocaleLowerCase();
  const address = settings?.bot.ownerAddress.trim() || word(settings?.bot.pronoun === "she" ? "owner.addressShe" : "owner.address") || "boss";
  const words = settings?.talk.wakeWords ?? [];
  const pick = (e: readonly [string, string, string]) => (lang === "tr" ? e[0] : e[1]);
  const own = (text: string) => text.replace(/^camelbot\b/, call);
  const filled = (text: string) => text.replaceAll("{yes}", yes).replaceAll("{no}", no);
  const loc = (e: HelpEntry) => entryInChat(e, lang, system);
  const start: HelpEntry = {
    title: `How people talk to ${name}`,
    body: [
      `A message is for ${name} when it contains one of its names: ${[...new Set([call, call.replace(/bot$/, " bot")]), ...words.map((w) => w.word)].map((w) => `“${w}”`).join(", ")} (change them in Settings → Talking), when it replies to one of ${name}'s messages, or when the same person writes again shortly after ${name} answered them.`,
      `Viewers get answers while you are live (Settings → Talking), in their own language. You always get one, as “${address}”. Viewers can say “${lang === "tr" ? "beni unut" : "forget me"}” or ${chatCommand(lang, "unut", "forget")} to be forgotten.`,
      `Your orders: write them in chat with ${name}'s name, or privately in Chat → Talk to ${name}. Bans, long timeouts and removing things wait for your “${yes}” (60 seconds; “${no}” cancels).`,
    ],
    examples: [
      [lang === "tr" ? `${call} en iyi carry kim?` : `${call} who is the best carry?`, `A viewer asks; ${name} answers in character.`],
      [lang === "tr" ? `${call} ali'ye 10 dakika timeout at` : `${call} timeout ali for 10 minutes`, "You order; it happens."],
      [yes, "Confirms a ban or another order that asked for it."],
    ],
  };

  const commands = (builtIn ?? [])
    .map((c) => ({ ...c, examples: (COMMAND_EXAMPLES[c.name] ?? []).map((e) => [pick(e), e[2]] as [string, string]) }))
    .filter((c) => hit(c.shown, ...c.aliases, c.description, ...c.examples.flat()));
  const dotaNames = new Set(["rank", "wl", "sonmaç", "parti", "hesap"]);
  const orders = ORDERS.map((g) => ({ group: g.group, items: g.items.map((e) => [own(pick(e)), filled(e[2])] as [string, string]).filter(([a, b]) => hit(g.group, a, b)) })).filter((g) => g.items.length);
  const screens = Object.values(SCREEN_HELP).map(loc).filter(entryHit);
  const sections = Object.entries(SECTION_HELP).map(([id, e]) => [id, loc(e)] as const).filter(([, e]) => entryHit(e));
  const fields = Object.values(FIELD_HELP).map(loc).filter(entryHit);
  const panels = Object.values(PANEL_HELP).map(loc).filter(entryHit);
  const problems = TROUBLE.map(([a, b]) => [inChat(forPc(a, system), lang), inChat(forPc(b, system), lang)] as [string, string]).filter(([a, b]) => hit(a, b));
  const dota = [SECTION_HELP.dota!, FIELD_HELP["React to the game in chat"]!, FIELD_HELP.Friends!].map(loc).filter(entryHit);
  const aboutHit = hit("about", "StreamCamels", "licence", "license", "credits", "version", "MCVC Games", "Ahmet Kadir Zengin");
  const guides = guidesMatch(hit);
  const nothing = needle && !aboutHit && !guides && !entryHit(start) && !commands.length && !orders.length && !screens.length && !sections.length && !fields.length && !panels.length && !problems.length && !dota.length;

  return (
    <main className="main">
      <Header title="Help" />
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <label className="search grow" style={{ maxWidth: 420 }}>
          <span className="sr-only">Search the help</span>
          <input type="search" placeholder="Search: timeout, gamba, !rank, slow mode…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <nav className="row" aria-label="Parts" style={{ flexWrap: "wrap", gap: 6 }}>
          {PARTS.map(([id, label]) => (
            <a
              key={id}
              className="chip"
              href="#/help"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(`h-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              {label}
            </a>
          ))}
        </nav>
      </div>

      {nothing ? <section className="panel panel-pad faint">Nothing matches “{q}”. Try another word.</section> : null}

      {guides ? (
        <Part id="guides" title="Setup guides" note="Step by step, with pictures of each site.">
          <GuideIndex hit={hit} />
        </Part>
      ) : null}

      {entryHit(start) ? (
        <Part id="start" title="Start here">
          <Entry e={start} />
        </Part>
      ) : null}

      {orders.length ? (
        <Part id="orders" title="Your orders" note={`Say them in your own words${lang === "tr" || lang === "en" ? "" : ", in any language"}; these are examples. In chat start with “${call}”, or use Chat → Talk to ${name}.`}>
          {orders.map((g) => (
            <div key={g.group} className="stack" style={{ gap: 4 }}>
              <h3 className="help-group">{g.group}</h3>
              <HelpExamples items={g.items} />
            </div>
          ))}
        </Part>
      ) : null}

      {commands.length ? (
        <Part id="commands" title="Chat commands" note="Anyone in chat can type these (some only mods or you). Switch them on or off, or change who may use them, on the Commands screen.">
          <div className="help-cmds">
            {commands.map((c) => (
              <div key={c.name} className="help-cmd" style={{ opacity: c.enabled ? 1 : 0.6 }}>
                <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <span className="mono" style={{ fontWeight: 600 }}>
                    !{c.shown}
                  </span>
                  {c.aliases.length ? <span className="mono faint">{c.aliases.map((a) => `!${a}`).join(" ")}</span> : null}
                  <span className="spacer" />
                  <span className="faint">{c.enabled ? WHO[c.minRole] ?? c.minRole : "switched off"}</span>
                </span>
                <span className="muted">{c.description}</span>
                {c.examples.length ? <HelpExamples items={c.examples} /> : null}
              </div>
            ))}
          </div>
        </Part>
      ) : null}

      {dota.length || commands.some((c) => dotaNames.has(c.name)) ? (
        <Part id="dota" title="Dota">
          {dota.map((e) => (
            <Entry key={e.title} e={e} />
          ))}
        </Part>
      ) : null}

      {screens.length || panels.length ? (
        <Part id="screens" title="Screens">
          {screens.map((e) => (
            <Entry key={e.title} e={e} />
          ))}
          {panels.length ? <h3 className="help-group">Parts of the screens</h3> : null}
          {panels.map((e) => (
            <Entry key={e.title} e={e} />
          ))}
        </Part>
      ) : null}

      {sections.length || fields.length ? (
        <Part id="settings" title="Settings" note="Every setting also has its own ? on the Settings screen.">
          {sections.map(([id, e]) => (
            <Entry key={id} e={e} />
          ))}
          {fields.length ? <h3 className="help-group">Each setting</h3> : null}
          {fields.map((e) => (
            <Entry key={e.title} e={e} />
          ))}
        </Part>
      ) : null}

      {problems.length ? (
        <Part id="problems" title="When something does not work">
          <HelpExamples items={problems} />
        </Part>
      ) : null}

      {aboutHit ? <AboutPart /> : null}
    </main>
  );
}

function Part({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section id={`h-${id}`} className="panel panel-pad stack help-part" aria-label={title}>
      <div className="stack" style={{ gap: 2 }}>
        <h2 className="section-title" style={{ fontSize: 15 }}>
          {title}
        </h2>
        {note ? <span className="faint">{note}</span> : null}
      </div>
      {children}
    </section>
  );
}

function Entry({ e }: { e: HelpEntry }) {
  return (
    <div className="help-entry">
      <strong>{e.title}</strong>
      {e.body.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      {e.examples?.length ? <HelpExamples items={e.examples} /> : null}
    </div>
  );
}
