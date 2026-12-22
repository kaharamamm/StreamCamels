# Decisions

One dated entry per decision. Newest last. Rejected options stay listed with the reason.

## 2026-12-02: Rebuild in a new repository

Start `CamelBot-v2` with fresh git history instead of continuing `kickCamelBot`. The old repository's history
contains `.env` and token files (five commits before they were untracked), and its structure (JSON files rewritten
whole, a 96 KB single-file dashboard, no tests) does not carry the planned feature count. The old repository stays
as a reference for behaviour that worked (Turkish slang handling, order interpretation, Discord voice).

## 2026-12-02: Kick's official API only

Chat arrives through the `chat.message.sent` webhook, not Kick's unofficial Pusher socket the old bot used.
Kick's developer terms forbid undocumented access (dev.kick.com/terms-of-service). Consequence: features the
public API does not offer (for example slow/follower/sub-only chat modes, which the old bot did with a browser
cookie) are left out unless Kick adds them.

## 2026-12-02: Two local servers

Public server (port 3001) serves only `/webhooks/kick` and `/health` and is the only port exposed through
Tailscale Funnel. Private server (port 3000) serves login and status on 127.0.0.1. Reason: Funnel traffic reaches
the app from localhost, so an IP check cannot protect the login page; a separate port can. Anyone reaching
`/login` could otherwise connect their own Kick account to the bot.

## 2026-12-02: Storage

SQLite through Node 24's built-in `node:sqlite` (no native module to build). Append-only migrations. Kick tokens are
encrypted with AES-256-GCM using a key derived from `APP_SECRET`.

## 2026-12-02: Public webhook address

Tailscale Funnel: free and permanent (`https://<pc>.<tailnet>.ts.net`). Rejected: Cloudflare quick tunnel (the old
setup; the URL changes on every restart and must be pasted into Kick again); a Cloudflare named tunnel on a
subdomain of ahmetkadirzengin.com (its DNS is on Vercel, so the whole domain's DNS would have to move to Cloudflare,
risking the website).

## 2026-12-02: AI provider

Claude through the owner's Ultra plan monthly API credits ($200 per billing cycle, claimed by linking a Claude
Console organization; no card; requests stop when the credits run out, nothing is charged). Free Gemini is the
automatic fallback. Not used: the Claude subscription login itself (for example `claude -p` signed in with the plan),
because Anthropic's terms forbid routing other people's requests through Pro/Max/Ultra credentials
(code.claude.com/docs/en/legal-and-compliance). The owner does not want to pay for AI.

## 2026-12-02: Platforms

Kick and Discord (text and voice, including calling CamelBot into Discord from Kick chat and back). WhatsApp is
dropped: the old integration used an unofficial client against Meta's terms (ban risk).

## 2026-12-02: Character and language

Turkish (the language part is superseded by "Chat in any language", 6 Dec 2026). Name stays CamelBot. Professional, obedient assistant to the patron; snake-tongued, cocky but always
informative and always does the job toward everyone else; within Kick's rules.

## 2026-12-02: Behaviour rules (owner's answers)

- **CamelBot's own language:** clean but sharp by default. If a viewer swears hard at it, it swears back, but only
  personally: never about family, religion, politics, ethnicity or other protected traits. Always professional with
  the patron.
- **Viewers swearing:** allowed. Only slurs, hate and threats are deleted, with a timeout.
- **Links:** only moderators, VIPs and subscribers may post links; anyone else's link is deleted with a short warning.
- **KickBot (kickbot.com):** nothing to carry over; the owner removes it.

## 2026-12-02: What the public Kick API allows in Phase 1

Available: timeouts (1 minute to 7 days), bans, unbans, deleting messages, title/category changes, channel rewards.
Not available: polls, announcements, pinned messages, slow/followers-only/subscribers-only/emote-only modes. CamelBot
runs polls itself in chat; chat modes are left out (see "Kick's official API only").

## 2026-12-02: AI model and spending

The owner asked for the cheapest and fastest model: `claude-haiku-5-5` ($0.10 / $0.50 per million tokens) is the
default, switchable with `AI_MODEL`. All three current models (Haiku 5.5, Sonnet 5.5, Opus 5.5) fit inside the Ultra
plan's $200 monthly credits at this channel's volume; a side-by-side test on real situations decides whether to
move up (pending). Effort: `low` for chat, `medium` for the patron's orders. Daily cap `AI_DAILY_BUDGET_USD`
(default $3); above it, or when Claude fails, declines or runs out of credits, the free Gemini backup answers.
Haiku 5.5 has no server-side refusal fallback, so refusals fall back to Gemini on our side; Sonnet/Opus also get
Anthropic's server-side fallback.

## 2026-12-02: Opus 5.5, no daily cap, 1-hour prompt cache (supersedes the Haiku default above)

Side-by-side test of the same six chat situations with the real character (`npm run try-character <model>`):
Haiku 5.5 copied example lines, gave a partly wrong Invoker build and stored a passing fact; Sonnet 5.5 was good;
Opus 5.5 was the sharpest and closest to the owner's description (memory callbacks, swearing back within the rules,
dry Jarvis humour, correct orders). Speed was similar (about 1.5–3.5 s). The owner chose **Opus 5.5**
(`AI_MODEL=claude-opus-5-5`, now the default). Cost about $0.004 per reply, roughly $25–30 a month at 6,000 replies,
inside the Ultra plan's $200 monthly credits (shared with the owner's other projects).

The owner wants **no daily spending limit**: `AI_DAILY_BUDGET_USD` empty or unset means unlimited; the credits
themselves are the ceiling (no card, no auto-reload, so nothing can be charged). Gemini still answers if Claude is
out of credits or fails. The prompt cache uses the **1-hour TTL** (write 2x input price, read 0.05x), because a quiet
chat would otherwise rebuild the ~2,800-token character every 5 minutes.

## 2026-12-02: No reply limits; repeat questions get warning → timeout → ban

The owner removed every reply limit (it was one reply per person every 8 s, 8 per 10 minutes, 15 a minute in total,
one welcome every 30 s). Instead, asking CamelBot the same thing again and again is stopped: the third time within
15 minutes (character-trigram similarity ≥ 0.8 after removing CamelBot's name, mentions, emotes, punctuation and
stretched letters) CamelBot warns in character, the next time it gives a 10-minute timeout, and after that a ban.
Strikes count for 24 hours; moderators and the patron are never checked. The lines are written by the AI in
character, with fixed Turkish lines when the AI is down. Fast copy-paste spam (3 identical in 30 s) and floods stay
with the chat moderation rule (delete, warning, 1 / 10 / 60 minutes), which runs first.
Welcomes are no longer skipped: newcomers who arrive while a welcome is being written share the next line (up to 8
names), so a raid gives a few lines instead of one per person. The only pacing left is about a second between
CamelBot's own messages, so Kick does not reject them.
Rejected: a similarity check by the AI itself (catches paraphrases, but a model's judgment leading to a ban is less
predictable than a fixed rule); a permanent ban without a warning and timeout first.

## 2026-12-02: Always up; viewers answered only while live

The owner wants CamelBot always running, answering him any time, but talking to chat only while the stream is
live. So AI replies, welcomes and repeat warnings for anyone but the patron wait for a live stream (Kick's
`livestream.status.updated` event, plus a refresh every 10 minutes). Moderation and the `!` commands stay on while
offline: they cost nothing, and offline chat still needs slurs and links removed (my call; easy to switch off).
"Beni unut" is honoured offline too.
Always up = a Windows startup task (`scripts/install-autostart.ps1`), like v1's: runs as SYSTEM at boot without a
login, hidden, through `scripts/start-camelbot.cmd`, which starts the bot again 5 seconds after any stop and writes
`data/camelbot.log`. `npm run restart` asks the bot to restart through a private route that needs an
`x-camelbot: restart` header (a web page cannot send it to localhost without a CORS preflight). The PC never sleeps
on mains power, and Tailscale Funnel runs as its own service. Rejected: paid cloud hosting (the owner does not want
to pay; CamelBot matters most while streaming from this PC).

## 2026-12-02: Control panel brought forward (was Phase 6)

The owner wants a panel now, like v1's but better: see everything, user friendly, clean, with AI token usage and
the model in use. Owner's answers: this PC only (the private server on 127.0.0.1:3000, no password needed), English,
a fresh design (v1's look was the old bot's own choice, never approved). Design canvas for approval:
https://claude.ai/artifact/HQKmjdYUgenmFZ3GDuoFvR (round 1: three looks on the same Overview screen).
v1 pages kept as ideas: status, commands and timers, mod log, memory, AI, talking to the bot privately, live
activity log. Not carried over: WhatsApp (dropped), multiple channels, emote moods; recap and Dota come with Phase 2.

## 2026-12-02: Panel design approved: Control Room, nine screens, everything configurable

Round 1 offered three looks on the same Overview (A Desert Night, B Daylight Desk, C Control Room); the owner chose
**C**: dark graphite, Kick green for live/on/go, amber for CamelBot's voice, orange warns, red punishes, Inter +
JetBrains Mono. Screens, in menu order: Overview, Stream, Chat, AI & usage, Moderation, People, Commands, Activity,
Settings (canvas linked in the panel entry above). The owner approved them ("looks good") and added:
- **Stream and OBS in the panel** (moved up from Phase 4): stream health on Overview and a Stream screen with viewers,
  stream time, bitrate, dropped frames, OBS FPS/CPU, scene switching, showing/hiding sources, audio volume and mute,
  record and end stream (with a confirm). Through OBS's built-in WebSocket server (needs it turned on with a
  password). "Change voices" read as the audio sources; to confirm when building.
- **Configure anything:** every switch, number and step of each rule (when CamelBot talks, repeat questions, chat
  moderation, commands and who may use them, AI model and effort, keys, name, time zone, extra character notes) is
  edited in the panel and applies at once. Stored in the database; keys encrypted, shown only as set / not set.
  `.env` keeps only what is needed to start (APP_SECRET, Kick app).
- **Window:** the panel installs from the browser as its own app window (PWA) first. If the owner does not like it,
  the same panel goes into Electron (tray icon, always-on-top, installer). Rejected for now: Electron straight away
  (about 150 MB, a build and release pipeline, unsigned-installer warnings) for features a PWA window mostly covers.
- **Long-term goal:** an app other streamers can install and set up for their own channel, keys, models, character
  and commands. So nothing channel-specific is hard-coded from now on; the setup wizard, installer and generic
  character come later, after it works well for the owner.

## 2026-12-02: How the panel is built

- **Frontend:** React 19 + Vite 8 + TypeScript in `panel/`, plain CSS with the design tokens, Inter and JetBrains
  Mono bundled with Fontsource (no font CDN: works offline, no outside requests). Built into `panel-dist/` and served
  by the private server at "/"; the old login page moved to `/accounts`. Hash routes, so no server routing.
- **Live updates:** server-sent events (`/api/events`): chat lines, activity, stream state, OBS snapshot (every 2 s),
  settings. JSON API for everything else. Rejected: WebSockets (two-way not needed; SSE is simpler).
- **Safety without a password** (this PC only): the API answers only when the Host name is localhost / 127.0.0.1 /
  [::1] (stops DNS rebinding), and every change needs an `x-camelbot: panel` header (a web page elsewhere cannot send
  it to localhost without a CORS preflight, which never succeeds). If the panel is ever opened to other devices,
  add a login first.
- **Data:** migration 3 adds `settings` (one JSON row per group, validated with zod, seeded from .env on first run),
  `secrets` (AES-GCM with APP_SECRET; the panel only sees "set in panel / from .env / not set"), `activity` (30 days),
  `chat_log` (60 days, with CamelBot's lines, why it spoke, cost and moderation marks), `stream_events`, and
  `who`/`ms` on `ai_usage`.
- **OBS:** `obs-websocket-js` 5 (JSON) to OBS's built-in WebSocket server; reconnects with back-off, polls
  GetStats/GetStreamStatus/GetRecordStatus every 2 s, works out bitrate from bytes sent, subscribes to scene, source,
  audio and meter events. The stream key is never read into the panel.
- **App window:** web manifest + icons + a service worker that caches nothing. The browser pane inside the Claude
  app refuses service workers; Edge/Chrome install it.

## 2026-12-02: OBS from the panel, OBS opening by itself, overlays and alerts

- **OBS:** the owner wants to never open OBS. The panel now covers everything OBS's WebSocket API offers that a
  streamer uses: outputs (stream, record/pause, replay buffer, virtual camera), studio mode and transitions, scenes
  (create/rename/delete), sources (show/hide, lock, order, remove, add new or existing, transform presets, each
  kind's own settings, filters, raw settings), the full audio mixer, profiles, scene collections and video. Left in
  OBS on purpose: free dragging/resizing on the canvas (one-click Fit/Stretch/Center instead; a canvas editor is a
  large job for something set once) and, in Advanced output mode, encoder and bitrate (not exposed by OBS remotely).
  The stream key is never read into the panel. Program preview = OBS screenshots twice a second (no extra load on
  the bot; a smoother preview through the virtual camera is possible later).
- **OBS opens by itself:** CamelBot runs as SYSTEM in the background, where a program window cannot open, and a web
  page cannot start programs. So `scripts/install-obs-starter.ps1` registers a task "CamelBot OBS" under the
  owner's account (interactive only, no admin) that runs `obs64.exe --minimize-to-tray --disable-shutdown-check`;
  when a panel window opens and OBS is not running, the panel asks CamelBot, which runs the task (switch in settings:
  `obs.autoStart`). Installed 2 Dec 2026.
- **Alerts:** follows, subs (new and renewed), gifted subs, KICKs (with message), channel-point rewards, and raids.
  Kick's public API has no raid or host event (docs.kick.com/events/event-types lists 10 types, checked 2 Dec 2026),
  so the raid alert is played from the panel. Sounds: placeholders for now; the owner makes the real ones with
  ElevenLabs. Two overlay looks (Control Room, Sand Banner) are on the design canvas's Overlays page for the
  owner's pick before building.
- **AI settings live:** Claude and Gemini read their key and model from the panel's settings on every call, so a
  model switch applies to the next reply. The patron's own timeouts, bans and unbans through CamelBot are now
  written to the mod log ("by you").

## 2026-12-02: Last four screens and the overlays (owner: "do it all, report at the end")

The owner asked for everything to be built without more questions and checked at the end. Choices made on the way,
all changeable in the panel or in a short code change:
- **Overlays:** both looks from the canvas are built; Control Room is the default, Sand Banner one click away on
  Stream → Overlays. On-stream text is Turkish. Sounds are generated chimes per alert type until a file is uploaded
  (the ElevenLabs sounds later). "Add to OBS" creates browser sources "CamelBot alerts" (1920×1080, whole canvas) and
  "CamelBot chat" (480×820, bottom-left) in the current scene. The panel previews are the same pages, scaled.
- **People:** a "regular" is someone with 20+ messages first seen more than a week ago. The list shows strikes from
  the last 30 days; the rules themselves still count only recent ones (links and spam an hour, slurs a day, repeat
  questions by their own setting). Editing someone's memory lifts an earlier "forget me". The streamer always shows
  as "You".
- **Commands:** CamelBot's own commands can be switched off or given another minimum role ("OG" added as a role
  level between subs and VIPs). Renaming a custom command keeps its use count. Timed messages can be paused; they
  stay live-only (no offline switch, since nobody reads them offline). Polls can be started and ended from the panel.
- **Settings:** each part saves with its own Save button instead of on every keystroke (numbers would otherwise save
  half-typed). Keys and the OBS password are write-only: the panel shows only where they come from. Restart uses the
  same `/admin/restart` as `npm run restart`. The bot log view reads the end of `data/camelbot.log`.
- Rejected: a separate Overlays screen in the menu (it belongs with the stream and OBS controls), and editing alert
  texts in the panel for now (fixed Turkish lines in character; can be added if wanted).

## 2026-12-02: Dota (Phase 2, Dota part first)

The owner picked Phase 2 before Discord and asked whether CamelBot can tell which of several accounts he is on.
- **Which account:** from Dota's Game State Integration, which includes the logged-in player's Steam id. The old bot
  could not: it showed a fixed account per channel. Accounts are a list in the panel (not hard-coded), starting with
  MAIN and SMURF; a friend's account was dropped as an own account (the new bot runs one channel) and added as a
  friend instead.
- **Data:** OpenDota for rank and finished games (free, no key). No service exposes exact MMR any more, so `!mmr`
  shows the medal. Rejected: STRATZ (needs a token, nothing extra needed here).
- **Party:** the owner wants it live, not after the game. Dota's live data only describes the player (other players
  only when spectating), OpenDota/Dotabuff see games after they end, and the old local `server_log.txt` with the
  lobby players no longer exists (checked in the owner's Dota folder). So: friends with nicknames in the panel; the
  patron tells CamelBot ("camelbot falconla oynuyorum", new action `set_party`) or picks in the panel; and with the
  owner's Steam Web API key (copied from the old bot's .env with his OK) CamelBot polls Steam every minute for which
  friends are in Dota and, through `IDOTA2MatchStats_570/GetRealtimeStats`, who is on his team. That Steam call is
  not officially documented; the panel shows whether it works, to be confirmed in a real game.
- **Reactions:** owner chose "mix": Claude writes big moments (rampage, ultra kill, Roshan for us, 7/10 streaks, 4
  deaths in a row, win/loss; purpose "dota" in AI usage), free written Turkish lines for small ones (death, spree,
  triple kill, enemy Roshan) at most once a minute; one line per game update; only while live by default. About
  $0.10 per stream. The account name is shown in chat answers (owner: yes).
- **Fixed on the way:** `!saat` and `!hava` now use the panel's time zone and weather city (they read .env before).
- Not done yet in Phase 2: KICKs leaderboard, channel-point rewards run by the bot, song requests, stream recap.

## 2026-12-02: Wake words in the panel, no plain "camel"

The bot answered only to its name ("camelbot" / "camel bot", from the name in Settings) and the panel did not show
that. Now Settings → Talking lists the name's words (always on) and extra words the owner can add, each for anyone or
only the patron, anywhere or only at the start of the message, matched as whole words. The owner decided not to add
"camel": viewers say "camel" about him (camelamamm, the King of Camels), so it stays "camelbot".

## 2026-12-02: The King, the royal roast, off-limits topics, order speed, Dota knowledge

- **Address:** the owner is the King: "Kralım" to his face, "Kral" to others (settings `bot.ownerAddress` /
  `bot.ownerTitle`, so other streamers can choose their own). "Patron" is gone from every chat line; the code keeps
  the internal role name `patron`, and the AI sees ROLE "king".
- **Royal roast (owner's idea):** when viewers bring him up, CamelBot may lightly roast him behind his back, and game
  reactions tease deaths and losses (owner chose "roast in reactions too"); praise for wins and big plays. When the
  King asks, it plays innocent and blames Grok / ChatGPT / Gemini. Limits kept: no swearing at or about him, nothing
  personal, never other streamers.
- **Off-limits topics:** religion, politics/government/president, Atatürk, military, terror and wars, ethnic and
  national conflicts, refugees, gender/LGBT and other culture-war debates, betting, crypto tips, drugs, cheats,
  boosting and account trading, piracy, adult content, personal data, medical/legal/financial advice: deflect with a
  joke, take no side. Chosen without asking (owner: "anything that gets us in trouble").
- **Order speed (measured, 8 real orders each):** Opus medium 8/8, 2.0 s average; Opus low 7/8, 1.9 s; Sonnet low
  7/8, 1.9 s. Both low settings dropped the ban (said "awaiting your OK" without queueing it). The prompt now says to
  always include destructive actions (the system asks for "evet"); then Opus low was 8/8 but 2.05 s. Kept Opus
  medium: low is not faster. The rest of the felt delay is Kick delivering the message and the reply.
- **Dota knowledge:** the owner wants CamelBot to know all of Dota (heroes, abilities, items, stats, map, timings,
  the current and previous patch, tournaments and teams) without searching every time. Built as a local knowledge
  base from OpenDota (game data, win rates, teams), Valve's patch notes (official, current: 7.42a) and Liquipedia
  (mechanics and tournaments; requests carry "CamelBot/0.1 (kick.com/mcvckaharamamm)" as the owner chose, spaced
  2.5 s / 31 s as Liquipedia asks). Long Liquipedia pages are condensed into fact sheets: mechanics by Claude Sonnet
  (exact numbers; once per patch, measured ≈ $0.026 a page, ≈ $0.45 a rebuild), tournament pages by Haiku and only
  when the page changed (Sonnet there would have cost much more on frequent updates). Only matching parts go into an answer. Rejected:
  putting everything in the prompt (cost), and web search for every question (measured $0.11 and 11.6 s, and it
  still missed the ongoing tournament).
- **Updates:** only when the owner says so (his rule): the panel's "Update now" / "Rebuild everything" or the chat
  order `update_dota` ("camelbot dota bilgini güncelle"). Rejected: automatic patch checks, daily win rates and
  twice-daily tournaments (the first version did this). Known effect: tournament results and win rates are as fresh
  as the last update.
- **Web search:** on for everyone with no cap (owner: "the bot will do its auto research"), only when its knowledge
  lacks the answer; found facts are saved (`dota_notes`) and reused. Anthropic's web search tool works together with
  the structured reply (checked live). Each search costs $0.01 plus the pages read; logged in AI usage.

## 2026-12-02: kick.com login for mod tools (supersedes part of "Kick's official API only")

The owner wants CamelBot to do everything a moderator can, including emote-only / slow / followers-only /
subs-only, clear chat and Kick predictions ("gamba"), which Kick's official bot API does not offer (its moderation API
is bans and message deletes only). Offered: CamelBot enforcing modes itself through the official delete API, or the
website route. The owner chose the real modes through a browser logged in as the CamelBot account ("I want the real
stuff"), knowing Kick's developer terms forbid automating the website (risk to the CamelBot account, and breakage when
Kick changes its site). How:
- Playwright Chromium (owner approved the ~150 MB install) in `data/playwright`. `npm run kick-login` opens a normal
  window; the owner logs in himself (no password, 2FA or bot check is automated). The session (cookies) is saved
  encrypted (`kickSiteSession` secret), because a browser profile's saved login is encrypted per Windows user and
  the bot runs as SYSTEM.
- The bot opens kick.com/<channel> headless only when needed (closes after 10 idle minutes) and sends, from inside
  that page, the requests Kick's own scripts use (read from kick.com's JavaScript on 2 Dec 2026):
  `PUT /api/internal/v1/channels/{slug}/chatroom/settings` (modes, see the correction below),
  `POST /api/v2/channels/{slug}/chat-commands` `{command:"clear"}`, `POST /api/v2/channels/{slug}/predictions`
  `{title, outcomes:[a,b], duration seconds}`, `PATCH /api/v2/channels/{slug}/predictions/{id}` (`RESOLVED` +
  `winning_outcome_id`, `CANCELLED`, `LOCKED`; `/predictions/latest` answers `{data:{prediction:{…}}}`).
  Refreshed cookies are saved back.
- Google refuses sign-in in a controlled browser, and the CamelBot account uses Google. So besides
  `npm run kick-login` (email + password accounts), Settings → System accepts a pasted `session_token` cookie from
  the owner's normal browser; it is checked with Kick before it is kept. Getting around Google's check was ruled out.
- Kept on the official API: everything it can do (bans, timeouts, deletes, title, category, chat, rewards).

## 2026-12-03: Voice menu, BynoGame donations, read-aloud words

- **Voices (owner):** CamelBot gets its own designed voice plus a menu viewers switch it to with channel points,
  KICKs, BynoGame donations or a sub (one `!sesdeğiştir` within a few minutes); the voice stays until someone or the
  King changes it. Owner chose: a menu we design (not voices viewers describe live: credits each time, voice slots,
  offensive or impersonating voices), a 5-minute hold with paid switches waiting their turn (KICKs and donations
  cannot be refunded), back to the default at stream end, each change said aloud (≈ 50 credits). Not the owner's own
  voice (viewers could make it say anything; clips). Dota heroes: original voices from their personalities with our
  own names, never copies of the voice actors (ElevenLabs rules, Valve's rights). Starting menu ideas: Afet (sultry
  female, never explicit), Spiker (esports caster), Büyücü (Invoker-like personality), Hırsız Büyücü (Rubick-like),
  Kazıcı (Meepo-like).
- **Samples (owner):** every try makes 3 English and 3 Turkish samples (two design calls with one random seed, so
  the sets are as alike as ElevenLabs allows; they can be different voices), only one plays at a time, and each try
  is kept on this PC (data/voice-samples + the database, last 5 tries) until it is discarded, so a refresh or
  another screen no longer loses samples that cost credits. Keeping one leaves the other five in place, marks the
  kept one ("Use this one instead" for the rest) and keeps its audio with the voice to play on the Voice screen;
  "Try a line" lets the King hear a saved voice say anything (panel only, credits per character).
- **Sample lines (owner, 3 Dec):** the King writes what each set says (an English and a Turkish box, 100–1000
  characters each, ElevenLabs' limits, checked before anything is spent); every idea fills in its own lines in its
  character, since one fixed line for every voice made them all sound alike. Without lines the old default line
  is used.
- **Two sides per voice (owner, 3 Dec):** every voice, CamelBot's own and each menu voice, is one name with a
  Turkish side and an English side, never "CamelBot-TR" and "CamelBot-EN": the King keeps the best English sample
  and the best Turkish one (one seed still gives different voices per language). Each line CamelBot says is read
  with the side for its language: Turkish letters and common Turkish words against common English words, Turkish
  when unclear (src/voice/language.ts). A voice with one side reads both languages with it. Stored as voiceId
  (Turkish, or the only side) and enVoiceId; costs two ElevenLabs voice slots per voice, reading costs the same.
  Keeping a sample saved before reuses that voice (ElevenLabs keeps the sample's id as the voice id), so changing
  a side back adds no voice. The old checkbox became a choice ("CamelBot's own voice" / "A menu voice viewers
  switch to"), as tries made with the box ticked silently replaced CamelBot's voice instead of filling the menu.
- **CamelBot's voice (owner, 3 Dec):** in his twenties, a cool voice-actor sound: deep, confident, relaxed, medium
  pace, clear Istanbul Turkish (replaces the older theatrical royal-herald idea).
- **Designing:** ElevenLabs Voice Design in the panel (POST /v1/text-to-voice/design → 3 samples; POST
  /v1/text-to-voice saves one, using a voice slot). Owner's rule: no sound is made before he describes it, so he
  makes the samples himself on the Voice screen. CamelBot's key may design, save and speak, but lacks "user_read", so
  the panel cannot show credits or voice slots (elevenlabs.io → Subscription shows them).
- **Costs:** reading aloud costs the same per character with any of his own voices (Multilingual v2 ≈ 1 credit per
  character, Flash ≈ 0.5); designing costs credits for the sample text once per try.
- **Read-aloud check (owner):** a separate word list (kind "tts", seeded with Turkish and English swearing and sexual
  words, editable on the Mod page and with `!yasak okuma`) instead of a Claude check; chat swearing stays allowed.
  The King stops a clip with `!stop tts` (King only) or Skip on the Voice screen; the next one plays.
- **BynoGame:** the owner's donation service. Its alert page (OBS source "Donate") uses socket.io to
  stream.bynogame.net with a "login" carrying the alert key and gets a "donate" event per donation (sender, message,
  amount in ₺), read from alertbox.client.js on 3 Dec 2026. CamelBot listens the same way (key read from OBS, stored
  encrypted), never sends anything but the login. Connected live; a real donation is still to be seen.
- **Restart hang:** an OBS overlay reconnecting its live feed while CamelBot was closing kept the old process alive
  (twice); the private server now closes open connections on shutdown (`forceCloseConnections`).

## 2026-12-02: Sync with kick.com, live panel, help, rest of Phase 2

- **Bans made on kick.com:** Kick's `moderation.banned` event (subscribed since Phase 0, never handled) now goes into
  the mod log with who did it; CamelBot's own bans come back as the same event a moment later and are not logged
  twice. Kick sends no event for unbans, so opening Moderation (or a person card) compares the log with kick.com's
  ban list (`GET /api/v2/channels/{slug}/bans`, CamelBot's login) at most once a minute and records lifted bans and
  bans made while CamelBot was off. Checked live: a timeout made on kick.com was logged "by CamelBot", lifting it on
  kick.com was found as "lifted on kick.com".
- **Live panel:** a "changed" signal per kind of data (commands, people, moderation, songs, rewards) over the panel's
  event stream; open screens reload on it. A person card keeps fields the King is editing.
- **UI pass (owner: narrow windows break, looks inconsistent, find them yourself):** below 600 px the content dropped
  under the menu (a 520 px minimum); fixed. Tables have a wide and a narrow column set (`cols()`), settings stack
  below 760 px, the menu becomes a top bar below 640 px, half-full tile rows end in plain surface, field heights are
  34 / 30 px only (were 30–40), "×" buttons and small links have a 28 px hit area, "Show chat" no longer covers the
  Overview buttons.
- **Help (owner: hidden until asked, but really helpful, with examples):** a "?" next to every screen title,
  settings section, setting and main section, and a searchable Help page; all texts in `panel/src/help.ts`.
- **Thanks and recap:** default "mix" like the Dota reactions (owner's earlier choice there): Claude for subs, gifts
  and KICKs, free lines for follows; bursts grouped. Recap posted at stream end, kept in `stream_recaps`.
- **Song requests (owner: plays in OBS, plus a page with the queue, who asked, volume, controls):** YouTube without
  an API key (none was available): the public search page (`ytInitialData`) and watch page (`ytInitialPlayerResponse`:
  length, embeddable, live, age limit), read 2 Dec 2026; a YouTube Data API key can replace it if YouTube changes the
  pages. The player is an OBS browser source using YouTube's IFrame player; it reports progress, end and errors, and
  CamelBot only starts songs while a player is open. Defaults: everyone may request, only while live, 8 minutes, 2 per
  person, 30 in the queue, Claude safety check on, volume 40. `!sr` YouTube links are exempt from the link rule while
  requests are on (the tests caught them being punished).
- **Rewards:** Kick's API (docs.kick.com/apis/channel-rewards) lets only the app that made a reward change it, so
  CamelBot creates its own four (ask, hero vote, song, read aloud), all off until the King switches them on. Song
  redemptions stay pending until the song plays (accepted) or is dropped (rejected = refund). Checked live: create,
  update and delete of a disabled test reward. Redemptions themselves are untested live (need a viewer).
- **Read aloud:** ElevenLabs (owner's existing key, copied encrypted from his Windows user variable; the service runs
  as SYSTEM and cannot read it). Owner's rule: no voice or sound is made before he says how CamelBot should sound, so
  the reward stays off until a voice is picked in Settings.

## 2026-12-02: Every moderator command, tested live

The owner asked for everything a moderator can do, tested on his channel (bans and timeouts on the KickBot account,
everything reverted). Added orders: Kick's own polls, pin / unpin, delete someone's latest messages (CamelBot's own
too), the 18+ label. Endpoints read from kick.com's scripts and tried live (offline channel):
- **Chat modes, correction:** the first version sent `{emotes_only_mode:{enabled}}`-style bodies (that shape belongs
  to Kick's newer `web.kick.com/api/v1/channels/{id}/chat/settings`, which a page on kick.com cannot call). The
  internal PUT answered 200 but changed nothing, so "emote-only works" in the entry above was wrong. It takes flat
  fields: `{emotes_mode}`, `{subscribers_mode}`, `{followers_mode, following_min_duration}` (minutes, at most 600),
  `{slow_mode, message_interval}` (seconds, at most 300); larger values get a 422. Its answer carries the chatroom
  settings, and CamelBot now checks them, so a silent no-op is reported as a failure. CamelBot caps the values and
  tells the King when it did.
- **Polls:** `POST /api/v2/channels/{slug}/polls` `{title (2-64), options (2-6, ≤64 chars), duration, result_display_duration}`;
  durations only 30/60/120/180/240/300 s (results 15-300 s). `GET` shows the open poll, `DELETE` ends it. Orders for
  up to 5 minutes use Kick's poll; longer ones keep CamelBot's chat poll (vote by number), so there is one "anket"
  order, not two.
- **Pin:** `POST /api/v2/channels/{slug}/pinned-message` `{message: <the chat message: id, chatroom_id, content, type,
  created_at, sender>, duration: seconds}` (Kick's button uses 1200), `DELETE` unpins. The message comes from
  `GET /api/v2/channels/{channel_id}/users/{user_id}/messages` (what a moderator's user card shows; kick.com's channel
  id 533623 is not the streamer's user id). Kick refuses messages from hours ago or from before a clear ("Message not
  found").
- **Delete messages:** official API by message id, ids from CamelBot's chat log (kick.com's list as a fallback).
- **18+ label:** `PATCH /api/v2/channels/{slug}/stream-info {is_mature}`; offline Kick answers 403 even for a
  moderator, and its own page only offers the switch during a stream, so it is untested until the next stream.
- **Names first:** orders about someone who cannot be found (or the King, or CamelBot for bans), and removing a
  command or timer that does not exist, are refused before CamelBot answers; it used to say "banning X, say evet"
  first. Timeouts are capped at Kick's 7 days. Names in orders are taken literally ("kickbot" is another account).
- **Other channels:** "Falcon_Doto" also tries "falcondoto". kick.com's own search (`/api/search?searched_word=`) only
  matches name starts and returns many channels, so it is not used (it could post in the wrong channel); a typo still
  finds only names CamelBot has seen.
- Not possible for a moderator: raid/host and giving roles (VIP, OG, moderator) are the broadcaster's.

## 2026-12-02: Other channels, channel knowledge, emotes, model speed

- **Say in another channel:** new action `say_in_channel`. Kick's official API has no channel search, so the closest
  channel is found by trying spelling variants and names CamelBot knows (people seen in chat, Dota friends) in one
  `GET /channels?slug=…` call; posted with the CamelBot account (never as the King). Owner: post in the closest match
  without asking.
- **Channel knowledge:** a CHANNEL block (Kick channel data without the stream key, KICKs leaderboard, rewards,
  CamelBot's own records) is added only to messages about the channel; Kick data refreshes every 10 minutes (API
  calls, no AI cost).
- **Emotes:** the old bot's 130-emote catalog by mood; the model picks one name (`emote` field), code adds the real
  `[emote:ID:NAME]`, so ids are never invented. Emote codes become plain names in titles, categories and notes (the
  King's "KEKW atan adam" title had been set as "[emote:37226:KEKW] atan adam").
- **Fastest model?** Measured on 10 real messages with the knowledge and web search on: Haiku 5.5 2.8 s average
  (wrong "strongest carry", misused emote names), Sonnet 5.5 2.6 s, Opus 5.5 2.4 s (best answers); all 5/5 orders.
  Kept Opus: the fastest model on paper was not faster here. Live, messages reach the bot at once; one 22.7 s reply
  was a web search for the follower count, which the channel knowledge now answers.

## 2026-12-02: Stay local until the end, then replace the old bot

The owner decided CamelBot-v2 stays local (no GitHub repository, no push) while it is being built. Only when it
works well does it replace the old bot, at the very end of the rebuild (including the old repository on GitHub).
Until then the old bot is left as it is. Done 8 Dec 2026: StreamCamels replaced it, and the owner deleted the old
repository on GitHub (with the private `StreamCamels-old` and `StreamCamels-releases`).

## 2026-12-02: Channel points vs bot currency

Rewards use Kick's native channel points (redemptions arrive by webhook). Games and predictions would need a bot
currency, because the Kick API cannot add or remove viewers' channel points. Proposed name "Hurma". Pending the
owner's decision before Phase 5.

## 2026-12-06: Background music, Play again, Now playing on Overview

- **Background music (owner):** the King saves YouTube playlists on the Songs screen; one plays whenever nobody has
  requested a song, in order or shuffled (a new order every round), and loops. Stored in `playlists` /
  `playlist_songs` (migration 8); which one plays, and where it is, in kv `songs_background`. A playlist song is a
  `songs` row with source `playlist` only while it plays (deleted when it ends), so Played lists requests only.
- **Requests cut in (owner):** a request stops the playlist song at once and plays; the playlist goes on with its
  next song when the queue is empty. A playlist song does not add to the waiting time and does not block the same
  song being requested.
- **YouTube only (owner):** Spotify left out. Rejected for now: Spotify's public embed page lists a playlist's tracks
  without a key, but each track would still have to be found on YouTube to play.
- **First 100 songs:** the public playlist page carries the first 100 videos; more need YouTube's internal "load more"
  call, which CamelBot does not use. If longer lists are needed, the YouTube Data API with a free key is the way.
  Deleted, private and live videos are left out; a video that will not play in OBS is skipped for the session.
- **Stream end:** the background music stops with the stream (requests already queued still play).
- **Play again:** a played song goes back to the end of the queue as the King's request (no length or per-person
  limits).
- **Player in OBS:** "Add to OBS" shows only while the player is not open. The panel now notices the player closing
  (no report for 20 s, checked every 5 s), and the player's idle "ready" reports (every 4 s) no longer reload the
  panel unless something changed.
- **Overview:** a Now playing card with the song, who asked or which playlist, progress, Pause/Play, Skip, Stop
  playlist, the volume, and a quick shuffled start of a saved playlist when nothing plays.

## 2026-12-06: OBS setup from the panel, live bitrate, moving sources, Overview

- **Every stream setting in the panel (owner):** Stream → OBS setup reads and changes the open OBS profile: where it
  streams (server; the key is pasted, never shown), output mode, encoder and all its settings, video (with scaling),
  audio, network (reconnect, delay, OBS's dynamic bitrate) and recording (folder, format). Plain profile values go
  through obs-websocket's Get/SetProfileParameter; the Advanced-mode encoder settings only exist in the profile's
  `streamEncoder.json`, which OBS reads again at each stream start, so CamelBot edits that file (with a .bak). The bot
  runs as SYSTEM, so OBS's folder is found by scanning `C:\Users\*\AppData\Roaming\obs-studio\basic\profiles\*` for
  the profile's `[General] Name`. Only H.264 encoders are offered (Kick takes nothing else). An encoder type or output
  mode change needs OBS to rebuild its outputs, done by switching to another profile and back.
- **Set up OBS for Kick (owner: new "CamelBot" profile):** checks the graphics cards (Windows, virtual screens such as
  Parsec ignored), processor and memory, and the upload speed (Cloudflare's public speed test, 1/4/8 MB of random
  data). Bitrate = 75% of the upload minus audio, at most Kick's 8000; picture steps 1080p60 ≥ 6000, 936p60 ≥ 4500,
  720p60 ≥ 3500, 720p30 ≥ 2500, else 480p30. NVENC P6 / quality tune / two-pass quarter size / High / 2 B-frames
  (what the owner already streamed with; Kick's own table says P6 / ultra-low-latency / single pass / Main, rejected as
  softer at the same bitrate). CBR, keyframes 2 s, 160 kbps 48 kHz stereo, Lanczos. The CamelBot profile starts as a
  copy of the open one (server and key, recording, hotkeys) without its Twitch/YouTube sign-in sections. Measured here:
  13.2 Mbit/s up, RTX 4060 Ti → 1080p60, 8000 kbps, floor 4750. OBS was left on the owner's "İsimsiz" profile.
- **OBS 33 crash (6 Dec 2026):** obs-websocket's GetStats crashes OBS when it arrives while OBS rebuilds its video
  (`obs_get_video` in a profile switch; crash report 11:07:14). OBS also answers profile requests before it has
  switched. So CamelBot waits for OBS to report the new profile, and pauses its stats and screenshot requests during
  its own switches and video changes (`ObsBridge.hold`) and when OBS announces a switch (CurrentProfileChanging).
  Creating a profile through obs-websocket also set OBS's "show the auto-configuration wizard for new profiles" option
  to off (user.ini `ConfigOnNewProfile`); left as OBS set it.
- **Bitrate while live (owner: both by hand and automatic, never blurry):** OBS offers no outside control for this, so
  `obs/camelbot-bitrate.lua` (copied to `data/obs`, loaded once by the owner in OBS → Tools → Scripts) hands the stream
  encoder the bitrate CamelBot writes to `camelbot-bitrate.json` and reports back once a second. CamelBot lowers by 15%
  when more than 0.5% of frames drop on the way to Kick or the send buffer backs up (at most every 6 s, never under
  the floor, default 3500, set by the auto setup to 60% of the bitrate but at least 2500), and raises by 10% (at least
  500) after 45 s of a clean line. Rejected: OBS's own dynamic bitrate, which can fall to 50 kbps; the auto setup
  turns it off. A bitrate set while live is for that stream; the next starts from the saved one. Not yet tried live.
- **Moving sources:** Stream → Move sources draws each visible source over the program (or the studio-mode preview)
  picture: drag to move, corners to resize keeping the shape, arrow keys nudge, edges snap to the canvas edges and
  centre. Locked sources stay put; rotated ones only move.
- **Overview:** the program picture with the stream's title and category under it (Edit), Now playing, Today on Kick
  (moved from Stream), and a shorter Activity list. **Song card in OBS (owner):** the songs source shows only the
  now-playing card (480×110); the video plays unseen, which is against YouTube's embed rules (owner's choice).
- **Voice samples:** once both sides of a voice are kept, "Done, remove samples" clears that try's samples; Discard
  never touches kept voices.

## 2026-12-06: One-click setup, removable commands, one-screen Overview; research for Points, Donations and Sounds

- **Every manual step is a button (owner):** OBS script (Stream → OBS setup → Load it into OBS: with OBS open CamelBot
  steps to another scene collection, adds the script to the saved file, and comes back; refused while live), Find OBS
  (reads OBS's own WebSocket port and password; turns the server on when OBS is closed), the OBS starter task
  (installed by itself the first time CamelBot sees OBS), and Dota's `-gamestateintegration` (Steam closes and reopens;
  every account on the PC that has Dota). Help is updated with every feature.
- **Commands:** built-in commands can be removed (hidden, answer nothing, name free for a custom command) and brought
  back; alert time 1–3 s added, 3 s the default.
- **Overview on one screen** from 1101 px wide and 720 px tall when the page itself is at least 940 px wide (chat
  open or hidden): the program picture takes the height left; tokens and Activity side by side; Last stream became a
  tab of Today on Kick. Smaller windows stack and scroll.
- **Kick reward text:** Kick stores reward titles HTML-encoded and shows them so ("Kral&#39;a"); CamelBot sends the
  typographic apostrophe (’) instead.
- **Research for the new pages (6 Dec 2026, web; not yet built):**
  - Donation platforms with a documented live feed a bot can use with a token the streamer copies: Streamlabs (socket
    API token, socket.io `sockets.streamlabs.com`, `type: "donation"`), StreamElements (JWT or overlay token,
    `wss://astro.streamelements.com` topic `channel.tips`; tests arrive as `event:test` on the older socket),
    Tipeeestream (API key, socket.io `new-event`), Ko-fi (webhook with a verification token). DonationAlerts needs a
    registered OAuth app. BynoGame has no public API (CamelBot listens like its OBS alert page); how a BynoGame test
    donation looks is unknown, so CamelBot now logs the shape of each `donate` event (no names or messages). A vendor
    blog (unconfirmed) lists ByNoGame, Oyunfor, İtemSatış, Hesap.com.tr and Oyuneks as the most used in Turkey; some
    forward to Streamlabs.
  - Blerp has no documented API. It creates its own Kick rewards (free plan: up to four), so CamelBot sees Blerp
    plays paid with Kick points through Kick's redemption events; Beets plays, Blerp's queue and its sound board are
    only on blerp.com. Streamers earn $0.01 per Beet.
  - Sources: dev.streamlabs.com/docs/socket-api, docs.streamelements.com/websockets, api.tipeeestream.com/api-doc/socketio,
    donationalerts.com/apidoc, docs.kick.com/events/event-types, blerp.com/kick-channel-points-rewards.

## 2026-12-06: Channel points page; commands in paid messages

- **Paid messages need the command (owner):** a donation or KICKs message does something extra only when it carries
  the command, as in chat: `!sesdeğiştir <voice>`, `!efekt <sound>`, `!sr <song>`. A message that just names a voice
  does nothing. Reading the message aloud stays automatic. `!ses` stays the song volume.
- **Channel points is its own screen** (approved board): every reward on the channel with this stream's count,
  CamelBot's own made, edited (title, cost, description, colour, on, pause) and deleted there, the King's own rewards
  (“it waits for me” → Done / Give points back, or “CamelBot says a line” with {user} and {input}), a feed of every
  redemption (other apps' too, kept in the new `redemptions` table; pending ones from while CamelBot was off are read
  from Kick at each sync) and the hero vote. Settings lost its Rewards section; the speech model and the ElevenLabs
  key moved to Settings → Voice, the longest read-aloud message to the reward's Edit.
- **Kick facts found while building it:** Kick's reward list does not say which app made a reward, so kick.com and
  other apps' rewards both show as OTHER; Kick rate-limits reward writes (a delete got HTTP 429 after a save re-sent
  all six rewards). CamelBot now sends only the rewards that changed, keeps a failed delete to try again, and keeps a
  list of every reward it made, so one it no longer uses shows with Delete from Kick (only ever a reward it made).

## 2026-12-06: Donations from any platform, with delivery tracking

- **One pipeline for every platform:** BynoGame, Streamlabs, StreamElements and KICKs all go through the same place
  (`src/donations/donations.ts`): counted once (the platform's own id, a new `donations` table), shown with
  CamelBot's alert, thanked, and the rules applied. Each thing done for a donation is a row in `donation_actions`
  (done, waiting, failed, handled, skipped, test), so nobody pays and goes without unnoticed: failures stay under
  Needs you with Retry and Handled, and voice switches or songs still waiting when CamelBot stops are marked failed
  at the next start. KICKs moved off their old app-level path into this one.
- **Platforms chosen:** Streamlabs (Socket API, socket.io 2 framing spoken over Node's WebSocket, no socket.io
  package) and StreamElements (Astro WebSocket, `channel.tips`) besides BynoGame, built from their docs (read 6 Dec
  2026) and not yet tried with a real account. Left out for now: Ko-fi (needs a public webhook address, CamelBot has
  none) and Tipeeestream (little use in Turkey); DonationAlerts needs a registered OAuth app.
- **One ₺ price list:** every rule has a ₺ and a KICKs price; other currencies count by their ₺ value at the
  European Central Bank's daily reference rate (kept in the database, read at most twice a day). A currency without a
  rate (the ECB lists about 30) gets the alert but no thanks or paid reward, with the reason shown.
- **Rules are a fixed set, not free-form:** voice (`!sesdeğiştir`, on, ₺20 / 100 KICKs, the old Voice settings
  values), read aloud (no command, off, ₺50 / 250), song (`!sr`, off, ₺100 / 500; a paid song skips the queue limits
  but not "requests off" or "only while live"). The sound rule (`!efekt`, off, ₺30 / 150) came with the Sounds screen.
  The voice prices left Settings → Voice; reading aloud is only a rule (the board also had it in the alert box).
- **Tests:** CamelBot's Test donation and any platform test flag play the alert and record what would happen
  (status "test"), never thanks, stream counts or rewards. A test that names a voice not in the menu says so.
- **Alert:** a new "donation" alert type (amber tile, the amount as given, the platform), a bigger version from a set
  ₺ amount that stays 3 s longer, and an optional minimum. The BynoGame connect row moved from Settings → Thanks and
  recap to the Donations screen.

## 2026-12-06: CamelBot's own sounds

- **Why (owner):** viewers play sounds through Blerp or through CamelBot (channel points, KICKs, donations, subs), so
  the channel earns either way. CamelBot's board is its own: the King uploads the clips; nothing is generated.
- **Library:** mp3, wav or ogg up to 10 s (the panel measures the length by decoding the file; the server trusts only
  the panel), named with letters, numbers and spaces (what viewers type), kept in `data/sounds/library` and the new
  `sounds` table. A name matches without case or Turkish letters, and its start is enough when only one name starts
  that way. Switching a sound off keeps it; Delete removes the file.
- **Ways to play:** the "Ses çal" reward (new built-in reward kind; on Kick only while there is a sound), KICKs and
  donations through the donations "sound" rule (₺30 / 150 KICKs, off by default; prices stay on the Donations screen,
  the Sounds screen shows them with a link), a new or gifted sub's one free `!efekt` within 5 minutes, and
  `!efekt` for everyone (off). The King and mods can always use `!efekt` (mods wait out the same-sound cooldown; the
  King nothing). The board's per-sound price chips were left out: every sound has the same price.
- **One at a time, confirmed by OBS:** sounds play through the alerts page in OBS, which says "ready" every 10 s,
  "started" and "ended". A paid play is accepted (points spent, donation reward done) when it starts; one taken out,
  stopped before it started, or not started within 6 s gives the points back or waits under Needs you. Without the
  alerts page answering, requests are refused up front (paid ones refunded). After a CamelBot update the page in OBS
  still runs the old script until reloaded, so the Sounds screen has "Fix it in OBS" (reloads the source, or adds it).
- **Limits:** free plays wait out 60 s per viewer and 20 s per sound and are refused while 10 are in line; paid plays
  are never refused for those. Every play is kept in `sound_plays` (Played list; waiting ones are marked failed after
  a restart).
- **Blerp on the same screen (checked 6 Dec 2026):** the owner thought Blerp was set up, but OBS had no Blerp
  browser source, Kick had no Blerp rewards (only CamelBot's and Kick's default Hydrate), no redemption was stored,
  and blerp.com in the panel's browser was signed out. OBS's own browser still holds data from Blerp's page
  (obs.blerp.com), last written 4 Jun 2026: Blerp was in OBS until then and was removed later. Blerp has no API, so CamelBot shows only what it can see: its
  browser source in OBS (found by a blerp.com link; Add to OBS takes the link copied in Blerp's dashboard, Browser
  Source → Copy Link, and puts it in the current scene, or reloads it; the link stays in OBS, never in CamelBot's data
  or the panel), and the plays of Kick rewards the King marks as Blerp's (Kick does not say which app made a reward;
  `sounds.blerpRewards`), shown in Played with a BLERP mark. CamelBot never settles Blerp's redemptions. Beets plays,
  Blerp's line and its sound board stay on blerp.com behind an Open Blerp link.
- **Left out:** the board's "Sign in to Blerp" button, which promised Beets plays, Blerp's line and its sound board
  inside CamelBot: that would mean using the owner's blerp.com session against Blerp's private site. Listening to
  Blerp's browser source the way CamelBot listens to BynoGame's alert page could show Beets plays later; it needs a
  real Blerp link to study first.

## 2026-12-06: Links fixed from the panel, tests that play, key help

- **Alerts page overwritten (found 6 Dec 2026):** OBS's "CamelBot alerts" source held Blerp's link (the owner had
  pasted it there), so sounds could not play. It is back on `/overlay/alerts.html`. "Fix it in OBS" now compares the
  source's link with CamelBot's page and puts it back ("repaired"), besides reloading or adding it.
- **Links changed in the panel, not in OBS (owner):** "if we make a mistake I need to fix it from the OBS now, not
  from our App." Every Blerp browser source (any source with an obs.blerp.com or blerp.com link) has a row with
  Change link (the dialog shows the link OBS has, hidden until Show) and Reload / Add here; + Add another Blerp page
  takes a name and a link and adds it full canvas size (the owner's "Blerp Fullscreen" video share page is listed
  this way). BynoGame has Change link / Paste link: CamelBot's key and OBS's BynoGame source both change. Links are
  still never stored in CamelBot's data apart from BynoGame's key (encrypted).
- **Tests that really play (owner: "Donation has no voice?"):** CamelBot's Test donation now reads the message
  aloud and plays the `!efekt` sound for real; a voice switch or song request still only shows what would happen,
  and nothing is thanked or counted. BynoGame's own Test button always sends ₺10 with BynoGame's text
  (`isTest`, amount 10 in its event): CamelBot shows what BynoGame sends, so that test cannot carry the owner's
  amount or message.
- **Dropdowns:** one style for every `select.field`: CamelBot's own chevron, fixed height, the text centred and cut
  with an ellipsis (the browser's arrow and padding sat out of place).
- **Key help:** each key's Add shows the site that issues it (Open … ↗) and the steps there (Claude, Gemini,
  ElevenLabs, Steam; OBS's password from OBS's own menu). The AI page's "Gemini · add a key" goes to that row.
- **Owner's answers for what comes next:** videos: both, a CamelBot video clips board first, then media share
  (links, approved by the King). Blerp: its own pages, but shown inside CamelBot like a browser, not in Chrome
  (needs CamelBot's desktop window: blerp.com refuses to be framed by a web page). Earnings: estimates with
  editable rates, and the plain counts of subs, KICKs, Blerp plays and donations next to them.

## 2026-12-06: Any channel, Earnings, Videos and media share

- **No fixed channel (owner: "my channel name can't stay fixed since this app needs to be dynamic"):** CamelBot works
  in the channel of whoever signs in as the streamer. `KICK_CHANNEL_SLUG` is empty by default and only used before
  that sign-in. What still belongs to one install, for the desktop app phase: the Kick developer app (its webhook URL
  points at one PC and its secret cannot ship in a public app, so each streamer registers their own app and a tunnel;
  a shared relay server was rejected earlier for its cost), `APP_SECRET` (made per install), and the bot account (already
  per install). The character text is written for this channel (Turkish, Dota, "Kral"); character notes in Settings
  change it. Liquipedia's User-Agent (`LIQUIPEDIA_AGENT`) names the owner's channel and becomes the project's address
  when it goes public.
- **Earnings:** counts and an estimate from what CamelBot saw (subs, gifted subs, KICKs, donations, Blerp reward
  plays). Subs and KICKs are priced with rates the King can change ($4.74 a sub, $0.0095 a KICK by default, at the ECB
  rate of the day); donations count at what arrived; Blerp plays are counted, not priced. Kick gives no history, so it
  starts when CamelBot first ran. While live, a live band replaces the "This stream" total. The board's ₺/Counts
  switch on the chart was left out: subs, KICKs and donations counted in their own units cannot share one axis (one
  sub next to 5,000 KICKs), so the plain counts sit next to the estimates instead.
- **Videos (CamelBot's own clips):** mp4 or webm, up to 15 s and 40 MB, in the same `sounds` table with
  `kind = 'video'` (a sound and a video cannot share a name, so a name means one thing in chat). They play through
  the same alerts page and the same line as the sounds: one thing at a time, so a sound and a video never play over
  each other; the sounds' cooldowns and line length hold for both. A video fills the screen in its own shape
  (`object-fit: contain`) under the alerts, at its own volume. Ways to play mirror the sounds: "Video oynat" reward
  (600 points), `!video <name>` in KICKs or donation messages (₺50 / 300 KICKs), a new sub's free `!video` (off) and
  `!video` for everyone (off); `!videolar` lists them. The panel serves video files in parts (HTTP Range) so they can
  be watched and skipped through.
- **Media share:** a YouTube link from the "Video paylaş" reward (2,000 points) or in a KICKs or donation message
  that meets the share price (₺100 / 500 KICKs; no command needed, and the link is cut from the text read aloud),
  all off by default. CamelBot checks it like a song (YouTube knows it, the owner allows other sites, not live, not
  age-restricted, no banned word in the title) and keeps it as a waiting row in `sound_plays` (`kind = 'link'`,
  start, length, YouTube details) under "Waiting for you" on the Videos screen, at most 15 waiting. Approve needs
  the alerts page open and puts it in the line; it plays in YouTube's player at the picture's own shape (read from
  the watch page; a Short stays tall), with captions off, from where the link starts (`t=`) for at most 60 s (10–180),
  and songs pause meanwhile. Reject: channel points go back with a chat note; KICKs and donations cannot be paid back,
  so they stay thanked and the reward is marked skipped ("you rejected it"), not failed. Waiting links survive a
  restart; an approved one that had not started waits again. The switch on the Videos screen turns the reward and the
  donations rule on or off together. On narrow screens Waiting for you moves to the top.
- **Kick clips left out (checked 6 Dec 2026, docs.kick.com):** Kick's official API has no clips endpoint and no clip
  event, and the only documented player is `player.kick.com/<channel>` for live channels. Playing clips would need
  Kick's private site API, which CamelBot does not use. A viewer who sends a Kick clip link is asked for a YouTube
  link; the board's "Kick clips" source shows as not available. Other sites were not asked for.

## 2026-12-06: Any currency, dollars by default; BynoGame's own alert stopped when hidden

- **The streamer's currency (owner: "it needs to be dynamic, Dolar will be default, and let users choose their own
  currency"):** `bot.currency` in Settings → Character, one of the 30 currencies the European Central Bank publishes
  a daily rate for (CamelBot can only convert what it has a rate for), dollars by default. Earnings, donations, rule
  prices, the donation alert, chat thanks and the stream recap all show money in it. Supersedes the "one ₺ price
  list" of "Donations from any platform".
- **What is stored:** each donation keeps its amount and currency as given plus its dollar value when it arrived
  (`value_usd`; `amount_try` was dropped, schema 14). Its worth in the streamer's currency is the amount itself when
  the currencies match (a ₺150 donation stays exactly ₺150 for a lira streamer), else the dollar value at today's rate.
  Other currencies drift a little with the day's rate, which an estimate can live with; storing all 30 values per
  donation, or rewriting history when the currency changes, was rejected.
- **Prices:** the donation alert's "show from" and "bigger from" and every rule's price are in the streamer's
  currency. Changing the currency converts them at the day's rate, rounded to two significant digits (refused when no
  rate is known yet); KICKs prices stay. Dollar defaults: voice $1, read aloud $2, song $3, sound $1, video $2,
  share $3, bigger alert from $10.
- **Installs from before** (any saved settings) keep lira and their prices, missing ones filled with the old lira
  defaults (₺20 / 50 / 100 / 30 / 50 / 100, bigger alert ₺250); a new install starts in dollars. The owner's install
  stays on lira.
- **Formats:** (chat part superseded by "Chat in any language": chat numbers follow the chat language) chat lines use the Turkish number format (₺50, $3,75) because chat is Turkish; the panel uses the
  English one ($3.75). Earnings prices subs and KICKs in dollars and converts them at the day's rate; the "≈ $" line
  under the total only shows when the currency is not the dollar.
- **BynoGame's own alert:** hidden in OBS it still ran: OBS keeps a hidden browser page running unless "Shutdown
  source when not visible" is on, and its sound goes to the PC's speakers (and the stream, when desktop audio is
  captured). "Hide it in OBS" now also turns that setting on, and the Donations screen warns when the alert is hidden
  but still running. It stays on when the alert is shown again (a shown alert works the same; its page reloads when it
  comes back). The owner's "Donate" source was stopped this way on 6 Dec, after the owner still saw it. It was not
  removed: removing needs the owner's OK, and the hidden source keeps the alert link that "Read from OBS" uses.
- **BynoGame's own Test** sends ₺10 marked as a test; CamelBot handles it like a real donation of ₺10 without counting
  or thanking it, so with read aloud at ₺50 it shows the alert and is not read ("under ₺50"). Real donations at or
  above the price are read.

## 2026-12-06: Chat in any language

- **Any language (owner: "any language but turkish + english implemented"):** `bot.language` in Settings → Character,
  a language tag (en, tr, de, pt-BR). Every fixed line CamelBot writes (command answers, songs, sounds, voice, Dota,
  rewards, thanks, the recap, warnings, answers to the King's orders, the overlays' words) is a keyed line in
  `src/i18n/` (424 lines). Turkish and English are written by hand; any other language is translated from English by
  the AI once, 60 lines per call, and kept in `chat_lines` (schema 15). A translated line that loses one of its marks
  ({user}, {time}…) is dropped and stays English. Until a language is translated its lines read English. Saving a new
  chat language starts the translation (it needs an AI key; without one, "Translate with the AI" waits under
  Settings → Chat lines).
- **Chat lines editor:** every line, in the chat language, changeable on its own (it saves at once), with its English
  next to it, search, areas and "Changed by you" / "Still English". The King's wording wins over the written and the
  translated line, and a new translation never overwrites it; Reset goes back to the written line (or, in a
  translated language, to English until it is translated again). A change must keep the marks the line needs and may
  only use marks the line can fill.
- **Mixed chat (owner: "In the viewer's language"):** AI replies answer each viewer in the language they wrote in;
  the fixed lines stay in the chat language.
- **Commands:** each keeps its Turkish name and has an English one (`!saat` and `!time`); both always work. Chat
  lists, the panel's Commands screen and Help show the chat language's name first (Turkish in a Turkish chat, English
  in any other). Help's order examples are in Turkish or English; orders in any language work, as the AI reads them.
  Confirming accepts Turkish and English yes/cancel words plus the chat language's own.
- **Owner words:** empty "How it addresses you" and "How it calls you to others" use the language's own
  (Kralım / Kral, boss / the boss; a translated language gets its own from the translation).
- **About you and the channel:** `bot.about` (up to 400 characters) holds the channel facts the character text had
  built in (Ankara, Dota 2, "The King of Camels"). The character prompt is written for any language; the Atatürk rule
  and the Turkish tone examples apply only in a Turkish chat. Supersedes "the character text is written for this
  channel" in "Any channel, Earnings, Videos and media share".
- **Defaults:** a new install chats in English with the PC's time zone, no weather city and no about text. Installs
  from before (any saved settings) keep Turkish, Europe/Istanbul, Ankara, Kralım / Kral and the channel facts
  (checked on the owner's install after the restart on 6 Dec).
- **Stays English:** the panel itself, Kick sign-in errors, and the AI's own working texts (numbers in them use the
  en-GB format). Kick reward titles follow the chat language and are synced again when the language or owner words
  change.
- **Known limit, for later:** a voice has a Turkish and an English side, picked per line by Turkish letters and common
  words (Turkish when unsure). A line in a third language is read with whichever side that picks; voice sides for
  other languages are not built.

## 2026-12-06: Discord

- **No bridge (owner: "no need for that bridge, the bot needs to have the all mod power in the discord as well"):**
  CamelBot is a member of the King's server, not a relay of Kick chat. The planned Kick ↔ Discord text bridge is
  dropped.
- **A new bot (owner: "discard the old one and make a brand new one"):** the old bot's application and token are not
  used. The King makes a new Discord application, pastes its token on the Discord screen (stored encrypted) and
  invites it with the Invite button: Administrator (owner: "Administrator is perfect"), plus slash commands. Before it
  connects, CamelBot turns on the members-list and message-text intents for the app itself (the "limited" flags,
  allowed for bots on fewer than 100 servers); if Discord refuses, the screen says which switches to turn on by hand.
- **Orders only from the King, from anywhere:** Discord text, Discord voice, Kick chat and the panel all take orders
  about Discord or Kick ("move Ahmet to my channel", "make 5 channels and put one person in each"). The King on
  Discord is the account picked on the Discord screen, else the bot's owner, else the server's owner; voice is matched
  by Discord user id, not by name. Discord orders: move, disconnect, mute, deafen, kick, ban, unban, time out,
  nickname, give/take/create role, create/delete/rename/lock channel, slow mode, say, delete messages, join, leave,
  speak, play a soundboard sound, listen on/off. Kick, ban, deleting a channel, a time-out over 60 minutes and
  deleting more than 20 messages wait for the King's yes, like Kick's risky orders.
- **Who it talks to (owner: "Anyone who says its name"):** in text, anyone who says its name, mentions it or replies
  to it, and they can go on without its name for 20 s (a setting). Direct messages only from the King. In voice the
  same, by ear, with "Listens to: Only you" as the other choice. The AI knows it is on Discord and where; only the
  King's input carries the server picture (channels, roles, who is in voice).
- **Moderation (owner: "Same rules as Kick"):** text channels use the Kick rules and banned words with the same
  strikes; admins and mods are never touched. Entries go into the same mod log, marked "(Discord)".
- **Voice:** CamelBot joins when told (Discord, Kick chat, panel), speaks with its own voice (ElevenLabs, the
  credits it already uses; no ffmpeg, raw audio) and hears each person separately. Speech to text: Groq's
  whisper-large-v3-turbo with a Groq key, else the Gemini backup key, which also covers a minute after a Groq limit;
  at most 18 pieces a minute (the King's always go). It leaves a voice channel after 3 minutes alone. When it cannot
  speak, it writes in the channel's chat.
- **Soundboard:** the server's own sounds and Discord's default sounds, by name.
- **Live message:** off by default; channel, ping (nobody, @here, @everyone or a role), the King's own text with
  {name} {title} {category} {link} or CamelBot's line, at most once per 15 minutes, and a test button.
- **Sub role by account link:** /link on Discord gives a six-digit code for ten minutes; `!bağla <code>` (or
  `!link`) in Kick chat proves the Kick account, so nobody can link someone else's. A linked Kick sub gets the role
  and loses it when the sub ends: a sub event counts until its end (else a month), a sub badge in chat counts 35 days
  unless a later message has none. Roles are checked hourly and on every change. "Make one" creates the role. Linked
  people share one memory with their Kick self; unlinked Discord people get their own and do not show in People.
- **Research (6 Dec), for later sessions:** discord.js 14.28.1 and @discordjs/voice 0.19.2 with @snazzah/davey.
  Discord requires its voice end-to-end encryption (DAVE) since 1 March 2026 (close code 4017); 0.19.2 fixed DAVE
  receive failures (PR #11449). Groq's rate-limit page lists for whisper-large-v3-turbo, as the Developer plan's base
  limits, 20 requests a minute, 2,000 a day, 7,200 audio seconds an hour and 28,800 a day; $0.04 an hour of audio
  when paid. The account's own limits page needs a sign-in and was not checked. Default soundboard sounds come from
  `GET /soundboard-default-sounds`.
- **Not checked yet:** everything on a real server (it needs the new bot's token), including the intents switch,
  voice with DAVE, listening and the soundboard. 248 tests pass.

## 2026-12-06: Discord on the real server, servers and the sub role

- **The owner's words:** the screen "does not like auto update the changed settings (some settins like CamelBot's
  role)"; "it can only join one channel ? can't it join more? (if so let him join more and show this on the app, if
  not create like a dropdown menu for us to let him again join multiple servers but only be active on the selected
  one etc.)"
- **The screen follows Discord:** a dragged role, a member's roles or nickname, someone joining or leaving, a renamed
  channel or server now refresh the Discord screen at once (only channel and role adds and deletes did before).
- **The role warning names people, not roles:** it lists the people CamelBot cannot kick, ban, time out or rename
  because their highest role is at or above its own. The King and the server's owner do not count: CamelBot never
  acts on the King, so his own role may stay above CamelBot's (the owner's server has THE CAMEL KING at the top and
  CamelBot right under it, which the old check wrongly flagged).
- **One voice channel per server:** Discord lets an account be in one voice channel per server, so CamelBot cannot
  be in two rooms of one server. Across servers it could, but it is active on one server at a time, picked on the
  Discord screen ("Add to a server" invites it elsewhere), and idle on the others. Rejected: active on several
  servers at once. The King can be in only one voice channel at a time, and the orders, moderation, live message
  and sub role are each set for one server. Picking another server leaves voice on the old one; each server's live
  channel, ping and sub role are kept (`discord.saved`) and come back when it is picked again. With nothing picked it
  is active on its only server, else the King's own, else the one it joined first.
- **Channels in Discord's order:** the screen and the order lists follow Discord's own order (category by category,
  text before voice). The owner's server has about 130 voice channels, so the AI sees the ones with people plus the
  first ones, up to 40, and how many more there are; orders still find any channel by name.
- **The sub role must be a plain role:** the owner's sub role was set to MOD CAMELS (found 6 Dec; nobody had linked
  yet, so nothing happened). Linked subs get the sub role and linked non-subs lose it, so a moderator role there would
  make subs mods and take it from mods. CamelBot now refuses a sub role with moderator rights or one at or above its
  own: the role list marks them, and the screen says why and offers "Make one". The owner's
  setting is left for the owner to change.
- **Checked on the real server (6 Dec):** CamelBot online as Administrator on Mr Camel VideoCraft; a voice channel
  joined and ready in about a second (DAVE works for connecting), then left; it was joined with listening off for
  that test so it posted nothing. **Not checked yet:** hearing someone, speaking, orders in Discord, the soundboard,
  the live message, /link, and a role drag refreshing the screen. 252 tests pass.

## 2026-12-07: StreamCamels, the desktop app

- **The owner's words:** "actually yes you can do the electron app now … make everything dynamic … (Dota stuff will be
  always remembered) … put our licencing and MCVC Games - Ahmet Kadir Zengin stuff for credits … Thats my brand from
  now on and we will add that to the everything." Then: "CamelBot is the bots name, the app name is StreamCamels".
- **The name:** the app is **StreamCamels** (installer, window, tray, panel titles, About, licence); its chat bot is
  **CamelBot**. Internal names stay `camelbot` (the `x-camelbot` headers, `CAMELBOT_*` settings, `camelbot.db` and
  `camelbot.log`, the OBS profile and sources, the Dota GSI file, the donation platform id) so the running setup,
  OBS and Dota keep working. Rule from now on: what a person reads says StreamCamels for the app and CamelBot for
  the bot; ids and files keep their names.
- **How the app works:** Electron 45 runs the bot (`dist/server.mjs`, built with esbuild) in a utility process and
  shows the panel from the bot's private server in its own window. The window sends a per-start token
  (`x-camelbot-app`), so in the app's own data folder (`%APPDATA%\StreamCamels`) other programs and browsers on the
  PC get only a "StreamCamels opens in its own window" page. A random app secret replaces `.env`'s `APP_SECRET`,
  kept encrypted by Windows (Electron safeStorage, async API). Closing or minimizing the window leaves StreamCamels
  in the tray at the bottom right, like OBS (owner, 7 Dec: "it should have like minimize logic as well, and stay on
  the bottom right of my windows tab"); a balloon says so once. Minimizing to the tray is on by default; with it off
  (tray menu), minimize goes to the taskbar as usual and only closing hides the window. The tray menu opens it,
  restarts CamelBot, switches Start with Windows and Minimize to the tray, and quits. `StreamCamels.exe --quit`
  closes a running copy. The private `/health` also returns the bot's process id, so the window waits for its own CamelBot and
  never shows another one already on the port (the startup task, `npm start`). Start with Windows turns on after the
  installed app's first successful start, not on a start that failed (first plan: at the first start; changed
  7 Dec so a busy port cannot leave a failing login item behind).
- **First start:** a setup screen walks through the webhook address (Tailscale Funnel, one button), the streamer's
  own Kick app (Client ID and secret pasted there and stored encrypted, so no `.env` is needed) and signing in.
  The Kick redirect URL follows `PORT`. Settings → System has the same keys and an Open setup link.
- **One app, the bot inside (owner, 7 Dec: "this app will have the bot as well, you can move it over. its basically
  combined"):** a bot that ran from the repository (its `.env`, `data/` and the SYSTEM startup task) moves into the
  installed app with `npx tsx scripts/move-to-app.ts`, after `scripts\uninstall-autostart.ps1` (admin) has stopped
  it. The script refuses while anything answers on the port or the app already has data; it copies the data folder
  to `%APPDATA%\StreamCamels`, stores the keys only `.env` had (Kick app, Anthropic, Gemini, OBS, Steam) in the
  database's encrypted key store, and starts the app once with `.env`'s `APP_SECRET` in
  `STREAMCAMELS_IMPORT_SECRET`, which the app keeps as its own encrypted secret and removes from the environment
  before CamelBot starts, so everything already sealed in the database stays readable. Key names are printed, never
  values; the repository's `data/` stays as it was, as a backup. Rejected: a fresh start in the app (every sign-in,
  key, memory and setting would be lost) and re-sealing the database with a new secret (more code, same result). The
  bot now starts when the owner logs in to Windows, not at boot (the app runs as the user; the old task ran as
  SYSTEM). OBS's bitrate script lives in the data folder, so loading it again from the new folder replaces the old
  path in the scene collection instead of running two copies. **Done 7 Dec:** the owner's bot runs from the installed
  app (Kick accounts, OBS, AI, Discord, BynoGame and the bitrate script all connected; every key in the key store).
  Lesson: the first try ran from a terminal inside a packaged (MSIX) app, which put the new `%APPDATA%\StreamCamels`,
  the Start with Windows key and the uninstall entry into that app's private copy; OBS could not open the script
  and Windows would have started an empty app. Redone from a normal process; README says to run the script from a
  normal PowerShell window.
- **kick.com mod tools without a terminal:** Settings → System → Mod tools downloads Playwright's Chromium (about
  150 MB, once) into the data folder, using Electron's own runtime, and opens a kick.com window where the person logs
  in themselves; the window closes when the login is seen. Nothing types a password for anyone. Pasting a session
  by hand stays.
- **Installer:** electron-builder NSIS, per user (no admin), licence page, desktop and Start menu shortcuts,
  `StreamCamels-Setup-<version>.exe`. Unsigned for now: Windows SmartScreen warns on other PCs until it is signed
  (decide before the public release). asar is off for now, so files other programs read (the OBS script,
  Playwright's installer) stay plain files; revisit before the public release. (Turned on 9 Dec 2026: both work from
  inside it; see that day's entry.)
- **Licence:** MCVC Games License 1.0 (`LICENSE`), from the owner's words: "I want them to use it, even for business
  like streaming and stuff, and can read the code but i do not want them to change or sell my app". Use for any
  purpose including paid streams; reading the code; no changes, copies, selling or running it as a service without
  written permission; suggestions through issues and pull requests; other people's parts keep their licences
  (`THIRD-PARTY-NOTICES.txt`, made by `npm run notices`, shown in Help → About). Credits: MCVC Games, Ahmet Kadir
  Zengin. Lore-Forge gets the same licence later (owner). The text still waits for the owner's approval.
- **Icon (owner's pick, 7 Dec):** Kaharamamm's face, the studio mascot, in flat colours without his gear, on the
  charcoal tile with a thin Kick-green ring. Rejected: today's provisional SC letters; four generic camel marks
  (owner: "you need to get our camel design, Kaharamamm's design … maybe not the gear but that face"); a one-colour
  green face (its scar read as a "+"), the face with goggles, a painted face like Arcanomaly's icon (fur turns to mush
  at taskbar size). The generated source picture stays in the private asset library
  (`D:\Claude-Assets\09-Generated\MCVC\streamcamels\icon\`); `python scripts/make-icons.py` cleans it (tile and ring
  redrawn as exact shapes, flat ground, grain smoothed) and writes every size, including a multi-size `build/icon.ico`.
  Game-Forge's studio identity notes say to see a Turkish trademark attorney before Kaharamamm is registered or used
  as a trademark (Joe Camel).
- **Checked (7 Dec):** 262 tests pass. The app from the repo and the packed `win-unpacked` build both ran from a
  scratch data folder on ports 3100/3101 while the owner's bot kept 3000/3001: first-start screen, setup links,
  Settings → System (version, Electron's Node, the kick.com download offer), the "/" page for other programs, a clean
  `--quit`. **Not checked yet:** the real 150 MB browser download and the kick.com login window; running the installed
  copy for real, which needs the owner's bot moved over from the repo and its startup task.

## 2026-12-07: Events, he or she, OBS with the app, setup steps 4 and 5, the loading screen

All from design boards the owner approved ("looks good") on the design canvas before building.

- **Events (owner: "a detailed page for these and add a small one in the overview … like streamlabs has it … i should
  be able to play them as well"):** a new `events` table (migration 17) keeps every follow, sub, gift, KICKs gift,
  donation and raid with the name, amount and message; tests are not kept. The Events screen filters by kind,
  this/last stream, today or 30 days, not thanked only and name; each row has Thank (the streamer's own thank-you on
  stream, separate from CamelBot's chat thanks) and Replay, which plays the alert again even when that alert kind is
  switched off. A Top supporters list adds KICKs and gifted subs at the Earnings estimate. Overview has a Recent events
  card under Today on Kick (six rows, Replay, a "not thanked" count). Installs from before fill the table once from
  the stream stats and the donations list, marked thanked. The routes are `/api/stream-events…`: `/api/events` is the
  panel's live-update stream (the first build used it and every server failed to start; the test suite caught it).
  The Recent alerts list on Stream → Overlays is gone (Events has it, with Replay).
- **He or she (owner: "he/she settings ( no they)"):** Settings → Character and setup step 4 have CamelBot calls you:
  He / She. With She, CamelBot's own words about the streamer (system prompt, the streamer's own task lines, game
  moments, the Dota line) say she/her/Queen, and the default address words change (Kraliçem / Kraliçe in Turkish,
  boss in English). Viewers' words are never rewritten, nor "king" inside quotes. No "they" option, as asked.
- **OBS opens with the app (owner: "our apps opens the OBS as well in minimized mode, if the user closes it, add like
  a button/settings to open the OBS"):** StreamCamels opens obs64.exe itself (detached, from its own folder,
  `--minimize-to-tray --disable-shutdown-check`) once when it starts, if Settings → OBS → Open OBS when StreamCamels
  starts is on (default on). Restarting CamelBot (tray or crash) does not open it again, and a closed OBS stays closed:
  the panel no longer reopens it every two minutes (removed). Open OBS is on Overview's OBS tile (it reads Closed),
  Stream, Settings → OBS, setup step 5 and the tray menu; without OBS on the PC the button is Download OBS
  (obsproject.com). The "CamelBot OBS" Windows task stays only for a bot running hidden as SYSTEM (the old startup
  task), which cannot open a window on the desktop; it is no longer set up on other PCs. Rejected: opening OBS from
  the panel (it reopened OBS the streamer had just closed), and a scheduled task for everyone (needless on a user's PC).
- **Setup step 4, CamelBot (optional, Skip):** chat language, he/she, how it addresses you, the Anthropic key (chat
  replies) and the ElevenLabs key (voice), each pasted by the streamer and stored encrypted, then Make CamelBot's
  voice: three tries in the streamer's own ElevenLabs account, in the chat's language (Turkish for a Turkish chat,
  else English), from the description the owner approved: "A man in his twenties with a cool voice-actor sound:
  deep, confident, relaxed, at a medium pace, with clear diction." Keep saves one as CamelBot's own voice. Only one
  language is made there (`only` on `/api/voice/design`) to spend half the credits; the Voice screen still makes both.
  The owner asked whether his own CamelBot voice could ship with the app: an ElevenLabs voice lives in his account,
  so the approved board makes each streamer's CamelBot voice in their own account from the same description instead. **Step 5, OBS:** OBS found or not on this PC (Download OBS,
  Check again), Connect (reads OBS's own WebSocket settings), and the open-at-start switch. Finished steps fold shut;
  their heading opens them again.
- **Loading screen (owner picked "C Voice" from three animated options; then "no need for mcvc into just the C voice
  for the loading"):** the icon, 23 green voice bars that rise and fall, the StreamCamels wordmark and one line saying
  what is happening now: Opening your data, Starting CamelBot (the app), Connecting to Kick, Opening the panel (sent
  by CamelBot from its start). It fades out in a quarter of a second into the panel and never waits on purpose. No
  studio intro and no intro setting. Reduced motion: still bars, no fades. The could-not-start view stays.

## 2026-12-07: Updates, channels and sign out; the old startup mode removed; Settings fills wide windows

- **Settings on a wide window (owner: "in the fullscreen, the settins page panel all stuck to the left, fix that UI",
  then "mobile looks good desktop worse, you still leave tons of gap for no reason even though we have enough feature
  to fill them"):** each Settings section is a grid that follows the width of the settings column (a CSS container
  query): one column below 1100 px, two from 1100 px, three from 2000 px. The two long text boxes (About you and the
  channel, Character notes) sit side by side as one full-width row; settings whose control is wide (wake words, Thank
  for) take a whole row. Phones keep the approved single column, with the section chips in one scrolling row.
- **Updates (owner: "we should add like update feature in our app so we do not have to download the new version again
  and again, we can just do an update"; picked "Private GitHub repo now"):** electron-updater 6.8 with GitHub releases
  on a private repository, `kaharamamm/StreamCamels-releases`, which holds installers only, never code.
  `npm run app:release` builds the installer, then makes the release with the GitHub CLI in one step (the installer,
  its blockmap and `latest.yml`); it refuses a version already released. electron-builder's own publishing was tried
  first: on a new version its two uploads both tried to create the release, the second failed (422) and `latest.yml`
  was never uploaded, so installed apps could not have seen the version. The app
  looks 20 seconds after it starts and every six hours, downloads in the background, and installs on Restart to update
  (Settings → System, the tray, a one-time note in the panel) or when it quits from the tray; while live it asks
  first. A private repository needs a read-only token: a fine-grained GitHub token limited to that repository with
  Contents read and no expiry (Open GitHub fills in the form; the repository is picked by hand, GitHub cannot pre-fill
  it). The token is kept encrypted with Electron's safeStorage in `update-token.bin` and never reaches the panel. When
  the releases go public, `private: true` and the token go (owner, 7 Dec: "when we make this repo public do we still
  need this part ? GitHub token for updates": no). Order matters: 0.3.0 checks for updates only when it has a token,
  so a PC keeps its token until it has the version without one (a PC that never had a token installs that version by
  hand once); a public repository still answers a valid token, so that version can come out before or after the
  switch. Unsigned installers: electron-updater skips the signature
  check when there is no publisher name; signing comes with the public release. Test runs point the updater at a
  local folder (`STREAMCAMELS_UPDATE_URL`) and never install on quit. Rejected: a public releases repository now (the
  owner chose private), update.electronjs.org (public repositories only), our own update server (cost and upkeep).
- **A profile per Kick channel (owner: "login, logout (with remembering the chocies etc. (maybe via kick, google etc.
  with that people can login with different accounts and different saved settings"; picked "Sign out" and "A
  profile per Kick channel", declined Google login and a backup):** each channel on the PC has its own folder (the
  first one keeps the data folder as it always was, added ones live in `channels/<id>`), listed in `channels.json`.
  One channel runs at a time, as the ports, the Funnel address and OBS belong to the PC; opening another restarts
  CamelBot in its folder (asks first while live). Shared by all channels: the kick.com browser download, the Dota
  knowledge base, the OBS folder and the log. A new channel starts with this PC's keys copied from the channel it was
  added from (Kick app, Claude, Gemini, ElevenLabs, Groq, Steam, the OBS password); Discord and the donation links
  are the channel's own. A channel keeps the streamer who first signed in to it: another Kick account signing in
  there is refused with a pointer to Add a channel, and Kick events for another broadcaster (two channels can share
  one Kick app) are ignored. Settings → System → Channels and the tray's Channel menu add, open and remove channels;
  the first channel cannot be removed, and removing one deletes its folder after a confirm. Rejected: Google or other
  cloud sign-in (nothing leaves this PC; Kick is the only account that matters), several channels at once (one set of
  ports, Funnel and OBS).
- **Sign out:** Settings → System, next to log in again. The streamer's and CamelBot's Kick sign-ins are removed on
  this PC, CamelBot restarts into the setup screen, and settings, viewers and points stay for the next sign-in.
- **The old startup mode is gone (owner: "Remove all and the task that we do not need it anymore."):** the SYSTEM
  startup task and its scripts (`install-autostart.ps1`, `uninstall-autostart.ps1`, `start-camelbot.cmd`,
  `install-obs-starter.ps1`), `npm run restart`, the "CamelBot OBS" task code and its `/api/obs/starter` routes. The
  app runs CamelBot in the streamer's own session, so the Steam restart for Dota's launch option starts `steam.exe`
  directly instead of through a short-lived scheduled task, and OBS's settings are read from this user's own folder
  only (no longer every Windows user's, which held their WebSocket passwords). `/admin/restart` stays: the panel's
  Restart and sign-out use it. The "CamelBot OBS" task on the owner's PC is deleted once he runs 0.3.0, as 0.2.0
  still uses it.
- **Dead code (owner: "check if there is like left over dead code or assests etc. and remove them"):** removed
  `scripts/kick-login.ts` (Settings → System → Mod tools does the same, also with `npm start`) and
  `scripts/preview-panel.ts` (it copied the repository's old database, no longer the live one), unused imports, an
  unused logger argument and two unused exports. Two NUL characters inside strings in `src/app.ts` became `\0`, so git
  shows the file as text again. Every CSS class and asset is in use; `opusscript` stays (Discord voice loads it).
  After 0.3.0 was installed (owner: "yes delete them", then "yes you can remove the dead code"): the repository's
  `.env` and old `data/` (all but `data/playwright`) and an old private copy of the app's data went to the Recycle
  Bin, and `scripts/move-to-app.ts` went with the app's `STREAMCAMELS_IMPORT_SECRET` hand-over: it needed that `.env`,
  and anyone else starts in the app's first-start screen. The repository's Tailscale address left `docs/PLAN.md`
  before the repository goes public.
- Version 0.3.0. Checked: 278 tests; the packaged app with a local update server (found 0.3.1, downloaded, ready to
  install), adding a channel (the Kick app key came along), switching back and removing it; the packaged
  `app-update.yml` holds no token. Not checked yet: an update from the real releases repository (needs the first
  release and the owner's token) and the install step itself (it replaces the installed app).
## 2026-12-07: Going public: one public repository, no relay, a guided setup

- **Public, with a fresh history (owner: "okay lets make it public and we can remove that part on the app as well no
  ?"; on the trademark question, "Go public now"; then "okay fresh new start is good, you can remove the private one
  when we do this fresh repo as well no need for multiple repo of the same app"):** the code, the releases and the
  downloads live in one public repository, `kaharamamm/StreamCamels`, which starts from a single commit of the 0.3.1
  tree under the owner's GitHub no-reply address. The old history stays only in the owner's local branch
  `phase-0/foundation`. The old private repository (renamed `StreamCamels-old` to free the name) and
  `StreamCamels-releases` are the owner's to delete ("i can remove the old one"). Before the commit, the tree was
  scanned for keys, tokens, Tailscale addresses, e-mail addresses and personal paths.
- **Updates without a token:** `publish` in `package.json` points at the public repository, without `private`, and the
  token is gone everywhere (its encrypted file, the Settings row, the panel route, the message to the app, the error
  texts). A test copy (`STREAMCAMELS_HOME`) never looks for updates: it would install a real release over the PC's
  StreamCamels when it quits. 0.3.0 reads the old private releases repository, so the owner's PC gets 0.3.1 by hand
  once; every version after that arrives in the app.
- **Old releases (owner: "we do not need to hold the previous versions no ? why are we holding them ? we can just use
  the github release to get a new version and update our current app no ?"):** right, the app reads the newest release.
  Keeping the previous one only makes an update smaller (the changed blocks instead of the whole installer).
- **No relay; every streamer has their own Kick app and Tailscale Funnel (owner: "we can do this but will it like
  limit my usage as well ? if so we will not do it.", then "okay we can just let them use the tailscale (just guide
  them good about kick developer app as well etc.)"):** a relay with one shared Kick app (Cloudflare Workers with a
  Durable Object) would have spared streamers both steps, but its free tier is one allowance for every channel
  (100,000 requests a day, reset at 00:00 UTC; $5 a month lifts it), so a busy day for others could have cut off the
  owner's own chat. Not done either: running every streamer's CamelBot on a server of ours (the owner asked whether it
  could live on mcvcgames.com).
- **The setup guide:** step 1 is a checklist (install Tailscale, sign in, Turn on Funnel, with Allow Funnel when
  Tailscale asks); step 2 has six steps, each ticked when done: two-factor authentication first (Kick shows the
  Developer tab only with it on; a button opens kick.com/settings/security), create the app, the Redirect URL and the
  Webhook URL with Copy buttons (Enable Webhooks named), tick every scope, then the Client ID and secret. Help gained
  "Kick has no Developer tab" and "Funnel does not turn on".
- **Links (owner: "Also add the mcvcgames.com and my personal site as well ahmetkadirzengin.com"):** About shows
  mcvcgames.com, ahmetkadirzengin.com and the GitHub repository. mcvcgames.com has no DNS yet, so its link opens
  mcvcgames.github.io, which forwards there once the domain is set up (a CNAME file in the Pages repository before
  the DNS records would break the site). Liquipedia's User-Agent names the public repository as the contact.
- **Texts written for the owner's own account:** the AI screen showed "of $200" with "Ultra plan credits … No card on
  the account, so nothing is ever charged", untrue for other streamers. It now shows this month's spend and that the
  daily limit caps it; two help texts, `.env.example` and a code comment say the same.
- **The README for users (owner: "for the new repo add details, tags, a perfect readme etc. as well"):** what it does,
  what you need, the setup steps, questions (why Tailscale, why your own Kick app, an always-on PC, cost, the
  SmartScreen warning of the unsigned installer, updates, channels, uninstalling), privacy, licence and credits, with
  three sample-data pictures in `docs/images`. The old owner-facing reference moved to `docs/FEATURES.md` (what it
  does, "the streamer" instead of "the King") and `docs/ENGINEERING.md` (tech stack, running from source, releasing).
- **Made-up names in the examples (owner: "i want made up names ofc."):** the help texts, a placeholder, the bot's
  order example, scripts and tests named a real friend (his nickname, first name, Kick channel and Steam account).
  They now use an invented one: FALCON (Barış), kick.com/falcondoto, Steam account 123456789. The first public commit
  and the 0.3.1 installer still held the old examples; 0.3.2 removed both (below).

## 2026-12-07: Copy Dota settings to another Steam account

Owner: "Also for the Dota 2 can we like save the settings of the Dota 2, in the app, so when we change the account
we can click a button to get our saved settings ?", then "One saved set is perfect, so what the users needs to do ?
they copy the current steam settings they are on (the current logged in steam acc) save it. then go log into the other
acc, then press apply ?" and "Yes, build it".

- **Flow:** Settings → Dota → Copy settings to another account. Save copies the files of the account Steam is signed
  in to (the registry's `ActiveUser`; with Steam closed, the last signed-in account) into the shared data folder
  (`dota-settings/`, one set for every channel on this PC). The streamer signs in to the other account in Steam and
  presses Apply, which names that account. Dota must be closed for both (it writes its settings when it closes); Steam
  stays open.
- **What is copied** (read from this PC's `Steam/userdata/<id>/570` on 7 Dec 2026): the hotkeys
  (`remote/cfg/dotakeys_personal.lst`), console binds (`local/cfg/user_keys_0_slot0..3.vcfg`), options and the chat
  wheel (`local/cfg/user_convars_0_slot0.vcfg`; the wheel is its `chat_wheel_*` values, while `chat.cfg` is the chat
  channel list and stays), hero grids, hero builds (`herobuilds.cfg` and the `guides/*.build` files it points to) and
  facets. Not copied: video and machine options (they belong to this PC), stats and caches.
- **Steam Cloud:** Dota keeps options and binds three times: the local file, the copy it last synced
  (`…_lastclouded`) and the cloud copy (`remote/user_convars.vcfg`, the same text with LF line ends). Apply writes all
  three the way Dota leaves them after a sync, so Dota sees no change from the cloud and Steam finds changed files to
  upload. Community guides move settings the same way, by copying the `remote` folder. Not yet tried on a real
  account: the first try is on a spare account, with the owner signing in. If Steam shows a Cloud conflict, the files
  on this PC are the ones to keep.
- **Safety:** Apply refuses the account the set came from and an account Dota never ran on here (no
  `remotecache.vdf`: Steam has not brought its cloud files yet, so a later sync could overwrite them or conflict).
  Before writing it keeps that account's files and notes which did not exist; Undo puts them back and removes the ones
  Apply added. A failed write puts them back at once.
- **Not done:** several saved sets (owner: one is enough) and copying video settings (they belong to the PC's screen).

## 2026-12-07: 0.3.2: the public history starts again without the old names

- **One new first commit (owner: "yes rewrite it, ship it with 0.3.2"):** the two public commits (the 0.3.1 tree,
  which still held the real friend's names in its examples, and the commit that replaced them) and the Dota settings
  copy became one commit, "StreamCamels 0.3.2", force-pushed to `main`. The `v0.3.1` tag and the 0.3.1 release
  (its installer held the old names too) are deleted; 0.3.2 replaces them.
- **What this means:** installed 0.3.1 apps still update, from the newest release, but download the whole installer
  (0.3.1's blockmap is gone). GitHub keeps a force-pushed-over commit reachable by its full SHA until its own clean-up;
  GitHub Support can remove it sooner. The tree was scanned again before the push (keys, tokens, Tailscale addresses,
  e-mail addresses, personal paths, the friend's names and ids).

## 2026-12-07: StreamCamels for Linux, tested by a friend first

Owner: "meanwhile can we do it for the linux version as well so that people who are using linux can also download
it.", then, when asked whether it was worth the work: "i have my friend who uses linux, so we need to do it." Answers
the same day: Ubuntu, Mint and Pop!_OS; the whole app (streaming on Kick with OBS, Dota 2 and Discord); the friend
tests a build first, and the Linux download goes on the release page and in the README only after he says it works.

- **Packages:** an AppImage (any distribution, updates itself) and a .deb (Ubuntu, Mint, Pop!_OS: no libfuse2 needed,
  and its install script adds the AppArmor profile Ubuntu 24.04 needs for Chromium's sandbox). electron-builder builds
  both on GitHub's Ubuntu machines (`.github/workflows/linux.yml`), which run the checks and tests on Linux first; this
  PC has no Linux. The .deb updates itself too (electron-updater's DebUpdater asks for the password through pkexec).
  Not made: a Flatpak or Snap of StreamCamels (their sandbox would stop it reading Steam's and OBS's folders and
  starting them). An rpm was left out at first (no Fedora user yet); added 8 Dec 2026, see below.
- **Where things are on Linux:** running programs from `/proc/<pid>/comm` (steam, dota2, obs; Flatpak and Steam
  runtime processes included). Steam in `~/.steam/steam` (a link), `~/.local/share/Steam`, Ubuntu's
  `~/.steam/debian-installation`, the Flatpak's and the Snap's folders; the signed-in account from
  `<home>/.steam/registry.vdf` (`ActiveProcess/ActiveUser`), falling back to the last signed-in account if Steam
  does not write it. Steam closes and opens through `steam`, `flatpak run com.valvesoftware.Steam` or the Snap. OBS's
  settings in `~/.config/obs-studio` or the Flatpak's `~/.var/app/com.obsproject.Studio/config/obs-studio`; OBS starts
  as `obs` or `flatpak run com.obsproject.Studio`. Tailscale is the `tailscale` command; Funnel needs the user to be
  Tailscale's operator once (`sudo tailscale set --operator=$USER`), which the setup screen hands over with a Copy
  button when Tailscale refuses. Start at login is `~/.config/autostart/streamcamels.desktop`. Programs started from
  the AppImage get the environment without the AppImage's own folders.
- **Encoders (read in OBS's source, 7 Dec 2026):** NVIDIA is `obs_nvenc_h264_tex` from OBS 31 on Linux too, and
  FFmpeg's `ffmpeg_nvenc` before it (the same settings as `jim_nvenc`). AMD and Intel use VAAPI (`ffmpeg_vaapi_tex`):
  OBS has no AMF on Linux, and its simple mode has no AMD choice there. QuickSync on Linux needs Intel's libvpl, so
  VAAPI is the safer pick for Intel.
- **Sources:** the add-source list gains PipeWire screen capture (Wayland: the system asks which screen or window),
  X11 screen and window capture, V4L2 cameras, PulseAudio input and output and FreeType text, each offered only when
  this OBS has it. Linux's screen capture picks its screen by number, so a list that holds numbers saves a number.
- **AppImage on Ubuntu 24.04 and newer:** AppArmor stops Chromium's sandbox for programs without a profile, and an
  AppImage cannot install one. The AppImage turns the sandbox off only when that restriction is on; its window shows
  only StreamCamels' own pages and links open in the browser. The .deb keeps the sandbox.
- **Tray:** closing keeps StreamCamels in the tray as on Windows. Minimizing does not hide it on Linux unless chosen
  in the tray menu, because some desktops show no tray icon (GNOME without an AppIndicator extension); opening
  StreamCamels again from the apps menu brings the window back. The tray item reads "Start when I log in".
- **Panel words:** CamelBot tells the panel which system the PC runs (`system` in the event stream's first message),
  so the setup steps, folder hints and help name Linux's menus, folders and commands there. Help texts write the
  two versions as `{{Windows words|Linux words}}`.
- **Test build:** until the first Linux release, GitHub has no `latest-linux.yml`; the test build treats that as up to
  date instead of showing an update error.
- **Not checked yet (needs the friend's PC):** everything on real Linux: Steam and Dota detection, the settings copy,
  the launch option restart, OBS from apt or Flatpak, the encoders, sources, the tray, start at login, the keyring and
  updates. The README stays Windows-only until he says it works.
- **Changed the same day (owner):** "just do the 1 main branch add linux to the releases and let him download and
  test it from there." No separate test branch: the port is on `main`, and the workflow builds the Linux files from
  `main` and adds them to the v0.3.2 release, whose notes call them a test build not yet tried on a real Linux PC.
  The Windows installer and `latest.yml` stay as they were, so Windows users get no update. The Linux files carry the
  same version, 0.3.2, but come from the newer `main`; from the next release on, both are built from one commit.
- **README (owner, 8 Dec 2026):** "update the readme for linux too". The README names Linux next to Windows (the
  download, what you need, the Tailscale sign-in, updates, removing it, the data folder), with a "test build" badge
  and a line that it has not been tried on a real Linux PC yet and where to report what breaks. Both go when the
  friend says it works. With the `linux` branch gone, the workflow builds on pushes to `main` only.
- **An .rpm too (8 Dec 2026):** the tester runs Nobara (built on Fedora), where the .deb does not install, so he
  uses the AppImage; the owner passed on that he needs an .rpm. electron-builder makes it on the same Ubuntu machine
  (with Ubuntu's `rpm` package for `rpmbuild`), and electron-updater 6.8 updates it as it does the .deb: it downloads
  the new .rpm and installs it with `dnf` (or zypper, yum, rpm) after asking for the password. Its dependencies are
  electron-builder's Fedora names (gtk3, nss, libXScrnSaver…). Compared with the AppImage it adds the apps-menu entry
  and the `streamcamels` command, and needs no FUSE 2. Not checked yet: the first install and an update on his PC.

## 2026-12-08: OBS's WebSocket server is turned on before OBS opens (issue #1)

GitHub issue #1 (a Linux tester, OBS 32.2.2): on a fresh OBS, StreamCamels opened OBS in the tray with its WebSocket
server off (OBS's default), so CamelBot never connected, and Find OBS could only help with OBS closed. The tester did
not see OBS in the tray, opened a second one, and the panel said only "not running, or its server is off".

- **Before opening OBS** (at start, Open OBS, the tray) CamelBot turns the server on in OBS's own settings file
  (`plugin_config/obs-websocket/config.json`), and writes that file itself when OBS has never been opened
  (`first_load: false`, a random password); OBS keeps it on its first start. The Flatpak's settings folder is used for
  the Flatpak. Only when CamelBot's OBS link is on and points at this PC.
- **OBS already open:** with its server on, CamelBot takes OBS's own port and password after a failed connection, so
  OBS opened before StreamCamels (or a changed password) needs no click. With its server off, OBS must restart (it
  reads the setting only at start): the panel says "OBS is open, but … server is off", the OBS tile shows Find OBS,
  and Find OBS offers **Restart OBS**. CamelBot closes OBS the way its own close does (Windows: `taskkill` without
  `/F`; Linux: SIGINT, which OBS 29.1+ answers by saving and closing its window, read in OBS's source), so OBS still
  asks first while it records; then it turns the server on and opens OBS again. Never while live on Kick. Not
  chosen: restarting OBS without asking, and SIGTERM (OBS quits without asking).
- **Fixed after a second review (8 Dec 2026, before any release):**
  - **OBS 28 to 30.1:** config.json is only read by OBS 30.2 and newer (obs-websocket 5.5.0; read in its source and
    OBS's submodule pins). Older OBS keeps the settings in global.ini's `[OBSWebSocket]` section, and Ubuntu 24.04's
    own OBS is 30.0.2. The first version wrote a config.json such an OBS ignores and took its password as the real
    one. Now, as in OBS itself: global.ini's section when it has values (OBS 30.2+ takes them over config.json's on
    its next start and then empties it), else config.json; values are read and written with libobs's escapes. For an
    OBS never opened its version decides (Windows: obs64.exe's file version; Linux: `obs --version`). When the
    version cannot be read, nothing is written; OBS before 28 (Ubuntu 22.04's 27.2.3) has no WebSocket server, and
    Find OBS says to update it.
  - **Settings that say on while OBS does not answer** (OBS started a moment before they changed): Find OBS checks
    that OBS's port answers, waiting up to 15 seconds as the panel does while OBS loads, and otherwise offers Restart
    OBS, instead of saying it connected.
  - **Two OBS folders on Linux** (an apt OBS's and the Flatpak's): only the folder of the OBS that runs or that
    CamelBot starts is read or changed, also when CamelBot takes OBS's password after a failed connection.
  - **Restart OBS** first checks that CamelBot can open OBS again (an OBS not installed, such as the ZIP, is found
    only while it runs; CamelBot now remembers where it was), and opens OBS again if turning the server on fails.
  - **The panel** says "connecting…" for 15 seconds after OBS opens before it says the server is off (OBS starts
    its server after its window), and an OBS password that is empty or has spaces at its ends no longer makes
    CamelBot retry every second.
- **Released in 0.3.3 (8 Dec 2026)** with the .rpm and the start-at-login fix after AppImage updates; the Windows
  installer and the Linux files come from one commit.
- **Not checked yet:** Restart OBS on a real OBS (tests simulate it), an OBS 30.0 or 30.1 (tests use its file
  format, read in obs-websocket 5.4.2's source), and the first start on the tester's PC.

## 2026-12-08: Setup guides with pictures of each site

Before releasing 0.3.3 the owner asked whether new streamers would manage the setup ("we are showing everything that
needs to be setup, step by step ... ?"). The first start explained the Kick app in words only, and the keys, the stream
key, CamelBot as moderator and the Discord bot had one line of text each. He asked for detailed mockups "with images,
screenshots if you can" of everything done by hand, picked screenshots from his own Chrome with the sites switched to
English, and approved the built design ("Yes, build it", 8 Dec 2026).

- **What:** a guide opens in a panel on the right (the whole screen on a phone): numbered steps, a button that opens
  the right page, pictures of the site with the place to click in a green box (click for a bigger picture), copy
  buttons for the values StreamCamels made (Redirect URL, Webhook URL, `/mod` and the bot's name) and a box to paste
  the key. Steps tick themselves when the key is saved, or when CamelBot is on the Discord server. Each guide says
  when its steps were checked and links to a new GitHub issue when a site looks different.
- **Where:** Show me how on first start (the Kick app, the Claude and ElevenLabs keys), next to every key in Settings
  that has one, on the stream key form and on the Discord token, and Make it a mod on first start's bot-account row;
  Help → Setup guides lists them all with Done and To do (To do only on what StreamCamels needs). Guides: the Kick
  app, the stream key, CamelBot as moderator, Claude (with buying credit, choosing Somewhere else and Expires Never),
  ElevenLabs (Text to Speech, Voices Write, Voice Generation), Gemini, Groq, Steam and the Discord bot (with what to
  do when Discord blocks its two switches). Only the OBS password has no guide (Stream → Setup reads it from OBS); it
  keeps its one-line steps.
- **The pictures** (`panel/public/guides/*.webp`, 27 pictures, about 0.8 MB): taken in the owner's Chrome at twice
  the size (page zoom 2) and shown at half size, so they stay sharp on large and high-DPI screens; no mouse pointer;
  lossless WebP (one with a colour gradient is lossy, a quarter of the size). Nothing was created or changed on his
  accounts to take them: no key, app or token was made, nothing was authorized or posted, every form was cancelled.
- **Private details:** keys, tokens, names, avatars, server names and the server's other roles are covered with a solid
  black box over the whole line or row, painted in the page before any picture was taken. Not chosen: blur and
  covering only the key (owner: "blur the whole line do not just blur the keys", then "a black box can be better,
  because they can reverse the blurs. For all the images."), made-up names or values in the pictures.
- **Not made yet:** guides for Streamlabs and StreamElements tokens, Tailscale (first start's step 1 has its own
  checklist) and the Dota launch option (a button does it). Sites change their pages: when one does, the pictures are
  taken again the same way and the checked date moves.
- **Released in 0.3.4 (8 Dec 2026)** with the studio's new logo in About (the next entry); the Windows installer and
  the Linux files come from one commit.

## 2026-12-08: The studio's new logo, and mcvcgames.com linked directly

The owner: "Also update our Made by MCVC Games part, we changed the logo and such."

- **The logo** (superseded on 12 Dec 2026, see "The studio's final logo"): About's Made by card shows the studio's
  new logo, the same `mcvc-games-logo.svg` as on mcvcgames.com (off-white MCVC over a yellow GAMES plate), in place of the old painted one (`panel/public/brand/mcvc-games.png`,
  removed). The logo spells the studio's name, so the card no longer repeats "MCVC Games" in bold; the footer still
  says "© 2026 MCVC Games · Ahmet Kadir Zengin".
- **The link:** mcvcgames.com now reaches the studio's site (its GitHub Pages has the domain since 8 Dec 2026), so
  About, the README and `homepage` in package.json link https://mcvcgames.com/ instead of mcvcgames.github.io (the
  7 Dec choice under "Links" above).
- **Not changed:** the app icon (Kaharamamm, the studio's mascot), the licence's name, and the site's tagline, which
  About does not show.

## 2026-12-09: Updates that no longer stop on an error box, and a loading bar

The owner, after Restart to update from 0.3.2 to 0.3.4 showed an Uncaught Exception box (`ERR_STREAM_WRITE_AFTER_END`
in `NsisUpdater.quitAndInstall`): "now i can't like open the app, i open it and sometimes later it closes. Check the
bugs", and for the loading screen "make that page better, bigger also add loading bar as well so that we can see if
its loading or not".

- **The cause:** Restart to update ended the log file, then the updater wrote one more line to it. Node reports a
  write after the end as an error event; nothing listened, so Electron showed its error box, which holds the app open
  while the quiet installer waits for it to close. Opening StreamCamels again in that minute gave the installer an app
  to close again (that is the closing the owner saw), and the install of 0.3.4 gave up; 0.3.2 stayed installed and
  works.
- **Fixed:** the log (`desktop/appLog.ts`) opens itself again when something writes after it was ended, and drops a
  line it cannot write; any other stray error in the app goes to the log (`process.on("uncaughtException")`) instead
  of the box. Tests: `test/appLog.test.ts`.
- **While it installs:** Restart to update runs the installer with its window showing: only the progress page (an
  update keeps the install it replaces and asks nothing), then it opens StreamCamels by itself (`build/installer.nsh`,
  `quitAndInstall(false, true)`). A Windows note says "Updating StreamCamels to <version>" and that it opens again by
  itself. Quitting from the tray with an update waiting still installs it quietly; the note then says to wait a moment
  before opening it. Asking first while live says StreamCamels closes for about 20 seconds. A first install keeps all
  its pages (licence, who it is for, folder, finish with Run StreamCamels). Not chosen: the quiet install, which showed
  nothing for that minute.
- **Checked on this PC (9 Dec 2026)** with a separate test copy, "StreamCamels Update Test" (its own app ID, folder,
  Start menu entry, update cache and ports, installed and removed again; the owner's StreamCamels, its shortcut and
  its waiting update untouched), updating from a local feed: Restart to update closed it with no error box, the
  installer showed only its progress, the new version opened by itself (about 95 seconds in all before asar, 15
  after), and the note reached Windows. A first install of the same installer still showed every page and opened
  the app from Finish. A copy started through WMI (outside Explorer) was not opened again by the installer; one
  started normally was. How to build such a copy: docs/ENGINEERING.md, Updates.
- **asar on (the owner took up the follow-up "Faster StreamCamels installs: turn asar on", 9 Dec):** the app's files
  are packed into `resources/app.asar` instead of about 9,900 loose files (`"asar": true` in `package.json`). Only the
  native voice module (`@snazzah/davey`) stays unpacked, which electron-builder does by itself. Measured with the test
  copy: 77 files instead of 9,881, the installer 134.5 MB instead of 141.5 MB, a first install 9 s instead of 97 s,
  Restart to update 15 s from the click to the app being back instead of about 95 s. The first update from a version
  with loose files takes about a minute once (its 9,900 files are removed) and leaves no `resources/app` folder, which
  matters because Electron would start that folder before `app.asar`. Checked from inside the asar: CamelBot's server
  (an ES module started with `utilityProcess.fork`), the panel's files and pictures, About's licence texts, copying
  the OBS script out, Playwright's browser download and starting that browser, the loading screen. Not chosen:
  bundling all of `node_modules` into `dist/server.mjs` (more risk of packages that load files by path). The Linux
  files use asar too; not tried on Linux yet.
- **Versions up to 0.3.4 still run the old code** when they install an update, so the box can show once more:
  press OK and wait two minutes without opening StreamCamels, or install the new version from the release page.
- **Loading screen (owner: "Bar under the wordmark", then "Breathing icon with tip" from five moving mockups made with
  Discord, TeamSpeak, OBS and Streamlabs in mind):** bigger (icon, voice bars and wordmark grow with the window; 27
  bars), a loading bar under the wordmark with the step it is on and "2 / 4", the icon breathing slowly with a thin
  green ring rippling out, and one tip from Help under the bar (16, one at random each start). The bar follows the
  real steps (Opening your data, Starting CamelBot, Connecting to Kick, Opening the panel): each step's share of the
  bar comes from how long it took the last time (`loadTimes` in `app.json`, first-start guesses until then), the bar
  creeps toward the end of the step's share while the step lasts, and never goes back. Opening another channel and
  CamelBot starting again after a crash show it from the start. Reduced motion: no breathing, ring or sliding text.
  Tests: `test/loadProgress.test.ts`.
- **Released in 0.3.5 (9 Dec 2026)** with the Linux files, from one commit. The read-through before the build fixed
  one thing: the error catcher could itself fail on a thrown value that is not an Error. The owner's StreamCamels went
  from 0.3.4 to 0.3.5 by installing the release's installer over it (29 seconds, the 9,900 loose files removed); his
  data folder was not touched (every table the same before and after) and CamelBot started signed in, with OBS and
  the donations connected.

## 2026-12-12: Chat as yourself, Kick events that stop, Statistics

- **Why CamelBot went quiet from 8 to 12 Dec:** the PC's public address (Tailscale Funnel) led to port 3201, a test
  copy's webhook port, while the installed app listens on 3001. The test copy was closed, so every Kick event was
  lost: no chat in the app, no commands, no answers. Settings and sign-ins were fine, and nothing on screen said so.
  - `EventLink` (`src/kick/eventLink.ts`) now checks the address every 10 minutes (every minute while something looks
    wrong). An address that leads to a port where nothing listens is taken back by itself; one another running program
    uses is left alone and shown. A message posted in the home chat that brings no event within 90 seconds shows too.
    The notice is on every screen, with Connect again, which also asks Kick for its events again.
  - A copy with its own folder (`STREAMCAMELS_HOME`) or another webhook port never takes an address in use
    (`turnOnFunnel`).
  - Stream start and end are also read from the minute check, after two answers in a row, so a lost event no longer
    loses the stream's recap and statistics.
- **Writing in the app is the King (owner: "you send it as CamelBot not my stream account"):** the chat boxes send from
  the streamer's account. CamelBot is a choice beside the box; it is not remembered, so a line never goes out as
  CamelBot by accident. The line is logged at once and kept once, by message id, when Kick sends it back; that event
  runs its commands. Talk to CamelBot → Also post the answer still posts as CamelBot, since the answer is its own.
- **Moderator:** Kick's API does not say who moderates. CamelBot's own messages carry its badges, so setup and the guide
  read the last one ("moderator in your channel") instead of always asking for it.
- **Emotes** are pictures wherever the panel shows chat text (`panel/src/emotes.ts`, shared with the overlays).
- **Statistics screen (owner's request):** viewers are stored once a minute while live (`viewer_samples`); Kick gives no
  history, so averages start with the next stream. Streams and ranges are the Earnings screen's (`Earnings.window`).
  Chat lines are kept 60 days; older streams use their saved recap.
- **Kick's steps** (read on help.kick.com on 12 Dec 2026; Kick says they can change; `KICK_TIERS`): Streamer 5 hours in
  all. Verified, last 30 days: 15 hours, 50 average viewers, 100 chatters, 10 active subs. Partner, last 30 days: 30
  hours, 75 average viewers, 250 chatters, 25 active subs. Followers, VODs, 2-step sign-in and rule breaks are named
  but not counted: Kick does not give them to apps. Not chosen: reading the Achievements page or the follower count
  through kick.com's own site calls; the screen links Kick's page instead.

## 2026-12-12: Health check with repairs

- **Owner:** "for these kind of bugs, features, connection issues etc. we should have like auto detection and auto fix
  button etc., like re-sync, redo etc. so that they can fix it in the app as well." Before, repairs were spread over
  six screens (Find OBS, the sound player's fix, Sync rewards, Discord's Connect, the donation services, Turn on
  Funnel) and nothing said which one was needed; a deaf Kick link went unnoticed for four days.
- **One screen, not a menu item** (`#/health`, `panel/src/screens/Health.tsx`): the menu is full at 1080p. It opens from
  the notice, Settings → System, Overview's Kick link tile and the tray. Only parts that are set up are shown.
- **Checks** (`src/health/probes.ts`), each with its repair or the place to go: Kick sign-in (a real Kick request with
  the token), Kick's event subscriptions, the public address, a test from outside (`src/health/reach.ts`: Tailscale's
  public relay found through 1.1.1.1, since this PC's own DNS answers inside the tailnet and proves nothing), whether
  Kick's messages arrive, CamelBot's account and moderator badge, the kick.com login, OBS, the alerts page, the Claude
  key (Anthropic's free model list; only on the screen, not in the background), Discord, BynoGame, Streamlabs,
  StreamElements, rewards Kick refused, SQLite's quick_check, and settings groups that could not be read (they used to
  go back to their defaults without a word; `SettingsStore.unreadable`).
- **What repairs itself:** the background check runs two minutes after the start and every ten minutes. Only Kick's
  missing event subscriptions are repaired without asking (CamelBot asks for them at every start anyway), besides the
  address that leads to a dead port (EventLink). Everything else waits for a button: closing OBS, reconnecting
  Discord or setting rewards could surprise the streamer mid-stream. A problem shows in the notice only after two
  background checks in a row, so a reconnect in progress is not reported.
- **Not counted as problems:** OBS closed or not installed, a test from outside that could not be tried, Discord while
  it connects. Not chosen: a separate "doctor" process, or restarting CamelBot by itself (Restart stays a button).

## 2026-12-12: A shorter Help page, a footer, page names, one overlay look, a tidier OBS setup

- **Owner:** "optimize the Help page as well, remove the all uncesseary thing from here now"; "To all the pages ... add
  footer, with like our licencing, app name, version etc. ... make sure that that footer is not blocking anything";
  Voice → Bot Voice, AI → AI Usage, Commands → Bot Commands; "make the Control Room default and remove this part"; the
  OBS setup tab "with the latest of our changes and fix how that page looks, every panel is like scattered".
- **Help** keeps what is not on any screen: the setup guides, how people talk to CamelBot, your orders, the chat
  commands and problems. Gone: the copies of every screen's, section's and setting's "?" text (they stay on their
  "?" buttons), the Dota part (its Settings "?" and the chat commands cover it), About (now the footer), and the
  problems Health check finds and repairs (kick.com login, CamelBot not a moderator, no answers, no Kick events, empty
  Stream screen) or that say the obvious (press F5).
- **Footer** (`panel/src/screens/About.tsx`): one line after each page in its own flow, never fixed over it; the
  licence and the open-source notices open in the same reading dialog as before.
- **Overlay look:** only Control Room. The Sand Banner alert and chat styles, the `overlays.theme` setting and the
  overlay words only Sand used are removed; a saved `theme` is dropped when settings are read (zod strips unknown keys).
- **OBS setup:** a fixed two-column layout instead of an auto-fit grid (the tall Encoder panel left holes): what makes
  the stream (encoder, video and audio side by side, network) on the left; the server and key, StreamCamels in OBS,
  recording, profile/scenes/transition and stats on the right; one column under 1280 px. Set up OBS for Kick puts its
  explanation beside the comparison. New "StreamCamels in OBS" panel: the alerts page and the bitrate script with
  their repairs (the same ones as Health check and the Sounds screen), moved out of the network panel.

## 2026-12-12: Giveaways, markers, the goal bar, scene orders, reward effects; no chat games; a speed check

- **Owner:** "do the planned ones then: giveaways, stream markers, Goal bar on stream"; also scene switching on order and
  reward effects on stream. Chat games: "Our bot is also a mod no ? maybe we can do it like that to give channel
  points ? otherwise i do not want a bot currency"; then "Skip chat games". Then "check the app for optimizaiton, add
  more stuff to the settings if they want to change".
- **No chat games:** Kick's official API has no endpoint to give or take channel points, for a bot or any moderator
  (only an unconfirmed old v2 route, which we do not use), and the owner does not want a bot currency. Phase 5 is
  dropped.
- **Giveaways** (`src/plugins/giveaways.ts`, table `giveaways`): one open at a time; `!katil`/`!join` enters silently
  (no reply per entry, so chat is not flooded); weighted draw (subs/founders 1–5 tickets, Settings on Bot Commands);
  today's winners (12 h) left out unless nobody else is left; Draw again excludes everyone already drawn. The prize is
  free text because channel points cannot be given.
- **Markers** (`src/stream/markers.ts`, table `stream_markers`): refused while neither live nor recording; the offset
  comes from Kick's stream start (none while only recording); while recording, OBS's `CreateRecordChapter` adds a
  chapter (Hybrid MP4 only; other formats ignore it). Copy as video chapters starts with "0:00 Start" because YouTube
  needs a first chapter at 0:00.
- **Goal bar** (`src/overlays/goal.ts`, `/overlay/goal.html`): counted from `stream_events` (no new table) every 5 s;
  only changes are sent. Follower goals count new follows because Kick gives apps no follower total. The chat line
  comes once per goal (kind, target, start) and survives a restart (kv `goal:announced`).
- **Scene orders and reward effects** (`src/obs/effects.ts`): the scene name is matched loosely (exact, start,
  part, a word), one waiting switch (up to 180 min), "back" is the scene before. A timed scene effect switches back
  only if the scene is still the one it set. Effects are queued one at a time and always restore what they changed
  (shake 14 px at 30 fps, zoom 1.25× around the item's centre). The design pass (alerts, sounds, scenes) comes later.
- **Speed check:** the app measured about 2.5% of one core in total over 2 h (the panel window 1.7%), 490 MB in five
  processes; the database is 450 KB. Changes: (1) the Stream screen asked OBS for a 960 px screenshot twice a second
  and Overview once a second, work OBS does while it streams; now Settings → OBS → Live picture in the panel (twice a
  second, once a second as the default, every 3 seconds, or only when the scene changes); (2) migration 20 adds
  indexes for tables read by time or name that are never pruned (`ai_usage.at`, `mod_log.at` and `user_id`,
  `viewers.first_seen`, `lower(viewers.username)`); (3) Bot Commands no longer redraws its whole table every second
  for one countdown. Rejected: compressing or splitting the 780 KB panel bundle (the panel only listens on 127.0.0.1,
  so it loads from this PC in milliseconds); splitting the panel's shared state so fewer parts redraw on each OBS
  update (a large rewrite for under 1% of one core).
- **Settings added:** the live picture rate above, and a wait between uses for every command: built-in commands keep
  their own wait unless changed on Bot Commands (`commands.<name>.cooldown`); the streamer's own commands had no wait
  at all (ten `!discord` gave ten answers) and now wait 5 s by default, changeable per command
  (`custom_commands.cooldown`, migration 20). A chat edit (`!komut ekle`) keeps a command's wait. The streamer never
  waits. Considered and left as they are: effect strength (part of the design pass), chat and activity history length
  (60 and 30 days), the "regular" threshold on People.
- **Bug check before the design pass** (an independent read of this round's server code, then fixed): an effect now
  puts back exactly what was there (a source is shown and hidden again only where it was hidden; a filter already on
  is refused); a reward is accepted only once its effect shows on stream and refunded when it cannot (source not in
  the scene on air, scene already on air, OBS gone while it waited); a source inside a group can be shaken or zoomed;
  closing StreamCamels mid-effect puts things back first and refunds effects still waiting; "Geri Sayım" or
  "Background" are scenes, not "go back" (the whole target must be the word); Draw again keeps the today's-winners
  rule; an active-subs goal waits for Kick's number after a start instead of showing 0 and then announcing. A subs goal
  counts renewals too, as Kick's sub count does. Left as is: OBS crashing in the middle of an effect leaves that one
  change in place (OBS reopens on its own last scene anyway).

## 2026-12-12: The design pass: alerts, their sounds, the goal bar, the song card and three scene screens

The owner's order: bugs and speed first, then "the designs for everything", then commit, push and release. Asked up
front, he chose: add scene screens (Starting soon, Be right back, Ending) and redo the overlays; alert sounds made
with ElevenLabs; no mascot, keep the Control Room look. Design page for approval (art direction, alerts, the widgets,
the three scenes, made-up names): https://claude.ai/artifact/JXbrmS3nMLJfTarArxJeNr. Owner: "for the defaults
loosk good go".
- **Alerts:** a small label names the kind (NEW FOLLOWER, KICKS…, in the chat language); money (KICKs, donations) gets
  an amber tile, label and bar, the rest stay Kick green; amounts count up from 0 as the card lands (only whole
  numbers; "$5.50" shows as it is); the tile lands with a small bounce. A big donation: a larger card, a green line
  that sweeps across the top once, the amount on its own line in Space Grotesk 72 px, its own sound.
- **Sounds:** 8 sounds (one per alert kind and a big-donation sting), 3 takes each, from ElevenLabs' sound-effects
  model, one family (warm synth tones with a soft wooden knock, no bass, under 2 s); 393 credits for all 24. Levelled
  to about -15 LUFS with a 100 Hz high-pass and the silence trimmed. They ship in `panel/public/alert-sounds/`; an
  uploaded sound still wins, and the old chime is only the last way out when a file cannot play. Listening page for
  the owner's pick: https://claude.ai/artifact/SUXUrN6AYAQdrZC8npdePK. Rejected for now: background music loops for
  the scene screens (about 1,800 credits; the song queue can play there).
- **Goal bar:** the count in big amber numbers, a GOAL label, "Last: who · N to go" under the bar, a green flash once
  when it fills. The OBS box is now 640×150; an older 96 px box gets the one-line bar (the page checks its height).
- **Song card:** the time in the label ("SONG REQUEST · 1:12 / 3:54") and how many requests wait.
- **Scene screens** (`/overlay/scene.html?s=starting|brb|ending`, `src/overlays/scenes.ts`): one page, three
  layouts, laid out from the design page. The server sends the stream's title and game, the latest follower and sub,
  this stream's numbers (or the last stream's while offline, from its `live` event) and one line per supporter
  (gifts, then donations and KICKs, then raids, then subs, biggest first); only changes go out. The countdowns live in
  the page: they start when the scene comes on air (OBS's `obsSourceActiveChanged` event), when the minutes change or
  from the panel's "Start the countdowns again"; outside OBS, when the page opens. "Make the scene in OBS" creates the
  scene (Starting soon / Be right back / Ending) with the page filling the canvas at the bottom, so a camera added
  later sits on top; a scene that is there gets the page added. Settings: `overlays.scenes` (both countdowns, the Be
  right back line, the next stream, the bottom line).
- **One scene preview at a time:** with three more live pages the Overlays tab would hold 7 event streams to
  StreamCamels, over the browser's 6 connections per site; the 7th page stayed empty and panel requests could stall.
  A switch picks which scene the preview shows.
- **Owner's sound picks (round 1):** follow take 1, sub 3, raid 2, reward 1; gifted subs keep take 1. KICKs, donation
  and big donation were redone ("these are horrible, they do not sound like neither gift or coins"; "make cash sound,
  cha-ching"; "BIG cha-ching"): 9 new ideas × 2 takes (coins, cash register, jackpot), 312 credits, on the same
  listening page.
- **Everything stays the streamer's to change** (owner: "we are just polishing the default ones"; "we are gonna let them
  customize everything and gave them default designs + mine specific design + whatever they design"):
  - **Designs** (`src/overlays/designs.ts`, `overlays.design` and `overlays.designs`): colours, fonts, corners,
    outline, alert place, size and motion, label/icon/count-up, and words. The pages read CSS tokens (`--sc-*`) that
    `common.ts` sets from the design the server sends with the settings; the panel's editor shows a draft by
    postMessage to its previews (same site only). Built-in designs cannot be changed, only copied. Rejected: bringing
    back the Sand Banner look (owner: "do not add the Sand Banner look, its up to them to create their own design").
    The owner's own design comes from his description (asked 12 Dec 2026, not built yet).
  - **Fonts:** seven, bundled from Fontsource (SIL Open Font License), so overlays never load fonts from the internet;
    the browser downloads only those the design uses. Faked bold is off, so Bebas Neue (one weight) stays clean.
  - **Make with ElevenLabs** on each alert sound, with the streamer's own key (already stored for CamelBot's voice):
    a take waits as a draft (the last three kept) until "Use this"; the cost ElevenLabs reports is shown. The big
    donation got its own sound slot; without one it uses the donation's own sound, else StreamCamels' big one.
  - **Camera frame** (`/overlay/camera.html`): owner, "just make it with the frame then add another style with the
    Song, else name etc. they can decide what they want to add (make sure that they can add the song, they might
    want to show the last follower, last sub)". Frame only, or frame and strip; the strip's items are switched on
    one by one and shown in turn. The OBS button finds the camera (a video capture source shown in the current scene)
    and puts the frame over it at 1:1 in its box, 64 px taller for the strip; without one, at the top left.
  - **Previews load only while on screen:** the camera frame made five overlay previews on the tab (plus the panel's
    own stream), at the browser's six-connection limit; previews off screen now hold no connection.
- **Owner's sound picks (round 2):** KICKs b2 (game coin pickup ding), donation a1 (cash register cha-ching), big
  donation a1 (big cha-ching and a coin shower). All eight shipped sounds are now the owner's picks; Make with
  ElevenLabs starts from the descriptions they were made from.

## 2026-12-12: The studio's final logo

The studio changed its logo again on 12 Dec 2026 (the owner picked style 2b; the studio's record is Game-Forge
`docs/studio/STUDIO_IDENTITY.md`, "Logo"). It replaces the yellow-plate logo of the 8 Dec entry.

- **The look:** off-white #F4F2EC letters (MCVC, and GAMES between two lines), each with a hard bright red #E4322B
  shadow; no yellow plate. The same file as on mcvcgames.com and the Google Play developer page.
- **In the app:** `panel/public/brand/mcvc-games.svg` is the studio's `mcvc-games-logo.svg` (for dark grounds,
  1228×472). The footer in About keeps its 14 px height; the image's size attributes follow the new 2.6:1 shape.
- **Not changed:** the app icon (Kaharamamm) and everything else in the 8 Dec entry.

## 2026-12-12: The owner's Iron logo design (alerts built in on 13 Dec)

The owner asked for his own overlay design in the MCVC Games style with Kaharamamm. He picked the "Iron logo" look
from ten mockups (round 1) and commented on round 2. Design boards live outside the repo until he approves them.

- **Alert motions are a design choice for everyone:** owner, "add them all to our app as like customized selection,
  so the users can select from these (for my selection its F)". The six from the board (slam, shutter, slice, drop
  and clank, stamp, build) joined drop, pop, slide and fade; each one says how the card comes in and how it leaves,
  and the alert waits for its own leaving time before the next one. His own design will use Build.
- **Money rain uses stylized lira, not real banknotes:** the central bank's notice (Resmi Gazete 24 Feb 2004, no.
  25383, under law 5083) counts any picture that looks like a banknote, in part or changed, as a copy, and allows
  one on screen only at 72 dpi or less with an opaque diagonal "ÖRNEKTİR GEÇMEZ" or "SPECIMEN" band across 75% of
  it. The owner picked flat cartoon notes in the lira colours with a ₺ and a crowned camel instead of a portrait.
- **The crown is for big moments only** (owner's pick): tier 3 subs, big donations and the Ending scene. Round 4
  (owner): not on his head, "it looks weird"; it drops onto the card's top-right corner and swings there, and the
  raid has none.
- **Kaharamamm wears his amber watch again** (owner, round 4; superseded 13 Dec 2026, see "No watch on the poster"): the octagonal brass watch with the amber face on his
  left wrist, as in Arcanomaly, instead of the plain black strap the studio look used, drawn in perspective on the back of the wrist (only
  the strap shows when the back of the wrist faces away). His headset stays black.
- **Alerts:** no timer bar; every card and the camera frame have a thick black frame and a red shadow (owner,
  round 4); a normal sub shows no tier (tier 2 says so, tier 3 is a black card like the rest and no alert has a crown (owner, round 5 and 6), the KICKs number is Kick green and the red shadow is thinner); rain falls behind the card and starts once the card is built; donation names are smaller and long
  amounts and messages shrink to fit.
- **Camera strip:** the song for 10 s, then the latest follow, sub, gift, donation and KICKs for 3 s each (raids
  left out; one that hasn't happened is skipped).
- **Scenes: the room is built in 3D first** (owner, round 6: the drawn rooms looked like AI slop; "first like draw
  it perspective perfect, then place the models"). The empty room (desk, one monitor, chair, shelf with books and
  string lights, window onto a night city) is modelled in Blender and rendered from one camera, so the perspective
  is exact and the monitor and window corners come from the camera, not from guessing. Kaharamamm goes in only after
  the owner picks a room and a light. Mood: dark, mysterious and cozy; three lights to choose from (desk lamp and
  rain, neon night with a candle, pendant light). No red bar at the bottom: the song and the socials are plain text
  in the left column. No crown in the scenes. The monitor shows the live chat; the PC lights cycle colour, the
  string lights twinkle, rain runs down the window.

## 2026-12-13: New app icon and wordmark, the scene switch, the noir scenes and the loading screen

The owner's order for the day: bugs and speed, then the design pass, then commit and push, then a release.

- **Switching scene when a countdown ends is the streamer's choice** (owner: auto-switch only as a setting, off by
  default). `overlays.scenes.afterStart` and `afterBrb` name an OBS scene (empty = off). `src/overlays/sceneSwitch.ts`
  keeps its own copy of the two countdowns, started the same way as the pages' (the scene comes on air, or Start the
  countdowns again); at zero the page plays a short outro (`OUTRO_MS`, 1.4 s) and OBS switches, but only while the
  scene is still on air. The Scenes panel has a picker for each.
- **App icon "B"** (owner's pick from the logo board, then "make the edges curved like the ring one"): Kaharamamm's
  face on a rounded black tile over a rounded red plate set off down-right, the same hard offset as the studio logo.
  `scripts/make-icons.py` makes every size (installer, window, tray, panel and phone icons); the maskable icon's
  ground is black.
- **Wordmark "2"** (owner: "each word with its own shadow"): STREAMCAMELS in Barlow Semi Condensed 800 capitals,
  Stream off-white with a red shadow, Camels Kick green with a deep green shadow. `desktop/wordmark.svg` has the
  letters as outlines, so the loading screen needs no font for it.
- **The noir scenes (approved, not in the app yet):** owner, round 6: drawn rooms looked like AI slop. The room is
  laid out in Blender from one camera so the perspective is exact, then painted over in the noir style; each fix is
  pasted back only where it changed, so approved parts stay as they were. Owner's fixes, in order: the city lights
  switch off whole windows, the outlet sits next to the PC case, the monitors look like real screens and fill their
  frames, the headset's left side and the chair leaning back. Owner: "they all look good now". They become
  customizable built-in scenes in a later step; design boards stay outside the repo.
- **Loading screen, in design:** of four new looks the owner picked "Poster": the wordmark huge and stacked, the MCVC
  Games logo at the top left, Kaharamamm standing on his own on the right. Then, from four loading bars, the big
  percentage that fills with green, with a slanted tick per start step. The tips are typed out in a speech bubble
  from Kaharamamm, one after another, over a faint halftone that is brightest behind him. Not built into
  `desktop/loading.html` yet.
- **No watch in the loading screen picture** (owner, after asking for it to be turned and moved: "remove the watch").
  The wrist is bare there; the alert poses are unchanged.

## 2026-12-13: The Poster loading screen built in, the footer, About back in Help, Commands, and a bug hunt

- **Loading screen "Poster" is in `desktop/loading.html`.** Its pictures are in `desktop/loading/` (the MCVC Games
  logo, Kaharamamm without the watch). Barlow and Barlow Semi Condensed come from `@fontsource` (OFL; dev
  dependencies): `scripts/build-app.mjs` copies four woff2 files to `dist/desktop/fonts`, so the screen needs no
  network. The progress logic is the old screen's. On a narrow or tall window the picture and bubble give way to a
  tip line. The problem card ("could not start") uses the brand colours.
- **"Open the log" always opens something:** the reason a start failed is written to the log first, a missing log is
  created, and if no program opens it the folder is shown instead.
- **The footer stays on screen** on every page (sticky; its height is a CSS variable the chat and overview screens
  subtract). On a phone it shortens to name, version, Licence, Open source and the logo. The licence dialog it opens
  is drawn on the page itself, not inside the footer.
- **About is back, at the end of Help** (owner: "bring that back"): the app icon and wordmark, the version, the MCVC
  Games card, the licence and the open-source parts; searching Help for StreamCamels, licence or version finds it.
  The logos line up with the top of their text, the maker sits beside the studio link, and the studio card's logo and text sit in its middle (owner).
- **"Bot Commands" is "Commands" again** (owner), undoing the 12 Dec rename for that one screen.
- **Our own title bar, "B Wordmark"** (owner's pick of three mockups: A blends into the menu, B shows the brand, C
  would repeat the live numbers every page already shows). The window has no system title bar (`titleBarStyle:
  "hidden"`); the system keeps its own minimise, maximise and close buttons over the right (`titleBarOverlay`, Windows
  and Linux: snap layouts, double-click and dragging still work). The panel draws the icon, the wordmark and the page
  name on the darkest colour with a 2 px red line under it, only in the app (the preload says how high it is; a
  browser or phone shows no bar). In the app the page scrolls below the bar, so its scrollbar starts under it; dialogs
  and guides start below it too. The loading screen gets only an invisible strip to move the window: the poster
  already shows the name.
- **No address alarm on a test copy:** a copy that is not the main app (`STREAMCAMELS_HOME` set) no longer says
  "Kick's chat and events go to another program" when the real app has the public address, nor "silent" when its own
  test message never comes back. The real app still checks both.
- **Bug hunt before finishing** (owner: "we can't have any bugs, edge case bugs etc."), from two reviews of the
  server and the panel, each checked before fixing:
  - The first sign-in starts the event-address and health watchers, and reads the stream status at once.
  - Kick's start/end event wins over its channel answer for 3 minutes (the answer lags), so AI replies, timers and
    the goal bar do not switch off right after going live; a live stream always has a start time.
  - Saving a custom command without a role keeps its role; a restored built-in checks its English name for clashes.
  - A song bought with points costs them once it really plays; refused or skipped before that, the points come back.
    Skip also un-pauses.
  - Giveaway entries and poll votes work offline while one is running, even with commands off offline.
  - Waiting voice switches are dropped (points back) at stream end even when the default voice is on.
  - The daily AI budget follows a time zone changed in Settings without a restart.
  - "Anonymous"/"Someone" and the chat overlay's streamer badge follow the chat language (were Turkish only).
  - Panel: the add-source dialog no longer snaps the name back while typing; the camera card names the playlist and
    shows goal money as money; an alert can no longer end twice (cutting the next one short); the scene page comes
    back if the scene switch fails; Events keeps the older rows shown when a new event arrives; the volume and balance
    sliders follow the drag and send once; Statistics ignores a slow answer for a range no longer picked; Help hides
    removed commands and lists your own; an uploaded alert sound that fails falls back to StreamCamels' own before the
    chime; screens reload after CamelBot restarts.
  - KICKs alerts and the scene pages say "500 KICKs" in English ("500 KICK" in Turkish) instead of a fixed "KICK";
    the footer, About and the notices file take the licence name from LICENSE's first line (1.1 since 13 Dec) instead
    of a fixed 1.0; a malformed pending-rewards reply from Kick is skipped instead of breaking the check.
  - Giveaways: the panel says who won or that nobody entered, warns when !join is off, restricted or has a wait, and
    the option says "the last 12 hours" (what it does) instead of "today".
- **Scene music, in design:** three 30-second ElevenLabs mockups each for Starting soon, Be right back and Ending
  (relaxed, upbeat, dark and atmospheric directions), levelled to -16 LUFS. Not in the app; the owner picks first.
- **Title bar, in design:** three mockups (blend with the rail, the wordmark bar, a live strip). Electron can draw its
  own (`titleBarStyle: hidden` with `titleBarOverlay`); the owner picks first.
- **README pictures** come from a demo CamelBot (in-memory database, fake Kick and AI, made-up names, OBS shown as
  connected only in the picture with StreamCamels' own Be right back scene), never from a real channel's data:
  `docs/images/panel-*.png` and `alerts.gif`.

## 2026-12-13: The Kaharamamm alerts built in

The owner: "first add all the alerts". His Iron logo alerts (round 5 board) are now a card style any design can use,
and a built-in design, Kaharamamm, uses it.

- **A card style per design (`look`):** Control Room (the existing cards) or Kaharamamm. Designs saved before keep
  Control Room. The built-in Kaharamamm design: red, gold and black, Barlow and Barlow Semi Condensed, square
  corners, Build. The streamer picks it with Use; it is not switched on for anyone.
- **What each alert shows:** follow, sub (months only past the first), gifted subs, KICKs (Kick-green number and the
  Kick coin), raid (three red copies running behind him), reward (the reward's name) and donations, each with its own
  pose from the board. Donations come in three sizes: big from the "bigger alert from" amount, medium from a quarter
  of it (notes falling), small below (no rain). The rain is the stylized lira notes when the King's currency is lira,
  gold coins otherwise. Gifted subs rain gift boxes. No crown anywhere (owner).
- **Switches:** the Picture switch hides Kaharamamm, "Gift boxes, notes and coins" turns the rain and the coin off, and
  Label and count-up work as on the other cards. All ten motions are drawn for the new card, each moving its parts
  (shadow, plate, picture, lines) like the board.
- **Names keep plain capitals:** the alert pages now take the chat language for capitals, and Kick names always use
  English capitals, so "miragemika" never becomes "MİRAGEMİKA".
- **Pictures:** the poses, gift box, notes and coin are in `panel/public/overlay-art/kaharamamm/` (WebP, 800 px tall at
  most). The poses no longer show the watch (13 Dec 2026, below).

## 2026-12-13: Scene music

The owner picked the music after listening to the nine mockups: "start 3, brb 1, end 3" (noir jazz trio, rain ambient,
dark cinematic strings). He then changed Starting soon to the relaxed lo-fi (start 1): "no for the start choose 1".

- **Loops cut from the 30 s takes:** each is cut at the point whose sound matches the start best (lo-fi: exactly 8 bars
  at 80 BPM, 24.0 s; rain 25.7 s; strings 26.3 s), lined up within 25 ms and crossfaded into its start, so it
  joins without a gap. Shipped as Ogg Opus (`panel/public/scene-music/`) and kept in the studio library
  (`Audio/Music/Stream-Scenes`, made on the paid ElevenLabs plan). Longer takes would repeat less often; making them
  costs credits, so that waits for the owner.
- **Played with Web Audio, not an audio element:** a looped audio element leaves a small gap at the join. StreamCamels'
  loops are queued end to end; the streamer's own tracks are crossfaded into themselves over two seconds.
- **Heard only on air:** the page plays only inside OBS and only while its scene is on air (OBS's "active" event; at
  load it asks CamelBot, which reads the program scene's browser sources). It loops until the scene goes off air
  and fades out with the page before a scene switch. "Make the scene in OBS" now ticks "Control
  audio via OBS" on the screen's source, so the music is in the stream's mix only while that scene is on air.
  Scenes made earlier are left as they are; Help says how to tick it.
- **Scene music comes first** (owner: "when that scene is on, that music (will stop whatever my song is playing) ... until
  the scene change to my game ... stop this music and continue ours if we were playing a song"): while a screen's
  music is on air, the song playing pauses and no song starts (requests wait in the queue); off air, the paused song
  goes on from where it was. A song the streamer paused stays paused. The page tells CamelBot every 30 s (a closed
  page lets go after 75 s) and the songs come back 1.5 s after the last screen goes off air, so going from one
  screen to another does not start a song in between. A shared video that ends during scene music leaves the song
  waiting for the music.
- **Customizable like the alert sounds:** on/off per screen, one volume, Upload or Make with ElevenLabs (the music model,
  30 to 120 s, instrumental) and back to StreamCamels' own; kept in `overlays.sounds.scene_<screen>`.

## 2026-12-13: The noir room, the Kaharamamm style everywhere, plain test alerts

Owner, after seeing the Kaharamamm design leave the scenes plain: "why did you not add all of them ? add them, fix
them". And: "for the alerts texts's etc. write their texts a general stuff ... Like this is an example donation,
example kick, test sub etc."

- **The noir room is a design choice:** a design's `scene` is `plain` or `noir`; the Kaharamamm design uses noir, and
  any design (a copy of StreamCamels' included) can. Under one Style row in the editor, beside the style of the boxes.
- **Built from the approved board** (noir-scenes-work/mock4): the room pictures with the MCVC Games logo and the
  Kaharamamm print in their frames (the library's `preview-*.jpg`), the sky, PC-light and lights-off layers, and the
  positions from the room's camera. The texts are the board's sizes; the countdown words, the song line and the
  numbers come from the stream like on the plain screens. The bottom line shows the song only while one plays (it is
  paused during scene music), else the commands line, else the channel.
- **The Kaharamamm style covers every box** (the board's rule, round 4): chat lines, the song card, the goal bar and
  the camera frame are black with a hard shadow in the main colour; each box steps in by the shadow's width so the
  OBS source's edge doesn't cut it. The style select now names all of them, not only the alert card.
- **Test alerts say they are tests:** "Test viewer" (Turkish "Test izleyici") with "This is an example donation /
  KICKs alert / reward"; a big test donation is worth the bigger-alert amount.
- **The frames stay ours** (owner: "for the frames this is ours, if the other users want different things they should
  create their own"): the MCVC Games logo and the Kaharamamm print are part of the built-in room; nothing in the app
  swaps them.
- **No watch on the poster** (owner: "remove the watch from the poster"): the Kaharamamm print in the room was redrawn
  with a bare wrist and pasted back into the three rooms the same way as before (the library's preview pictures too).
  The eight alert poses followed (owner: "yes remove it from alerts as well"): each wrist was repainted by hand at 8×
  (skin over strap and face, the face's part outside the arm made see-through, the arm's outline redrawn), checked at
  zoom and in a test alert; the watch-free PNGs are kept in the poses' work folder (`nowatch/`).

## 2026-12-13: The owner's design is his only

The owner: "do not show our special created alerts, scenes etc to all the users, they are just for me, they can use
the default ones, or create their own, we created this feature for them anyway."

- **Out of the repo and the installer:** the Kaharamamm design, its alert pictures (poses, gift box, lira notes, Kick
  coin) and the noir room's pictures (with the MCVC Games logo and the Kaharamamm print) moved from `panel/public/`
  into a private design pack (`src/overlays/designPack.ts`): `<shared data folder>/design-pack/` with `designs.json`,
  `overlay-art/<look>/` and `scene-art/<room>/`, served at `/design-pack/` (pictures only). The owner picked this over
  hiding the choices in the menus, which would have left the pictures in the public repo and the installer.
- **Where the pack lives:** the studio library (`UI/Screen-Kits/StreamCamels-Design-Pack/design-pack/`) is the
  source; it is copied into the owner's StreamCamels data folder (`%APPDATA%\StreamCamels\design-pack`, copied from
  outside the Claude app's MSIX sandbox) and into `data/design-pack/` for the dev copy (ignored by git).
- **Other copies:** only StreamCamels' own design, Control Room and the plain screens. The Style row is shown only
  when the PC has a second card style or room; Help no longer describes Kaharamamm or the noir room. A design that
  asks for a style or room the PC has no pictures for is drawn as Control Room or plain, and a picked design that is
  not there falls back to StreamCamels' own.
- **The code stays:** the Kaharamamm card style and the noir room are drawn by public code
  (`panel/src/overlay/alerts.ts`, `sceneRoom.ts`); without the pictures nothing of them shows.
- **History left as it is** (owner's choice): today's earlier commits on GitHub still hold the pictures; none of it
  was ever in a release (0.3.5 has none).
- **The scene music stays everyone's default** (owner: "if we do not have music for our default scenes, make them
  default"): StreamCamels has no other scene music.
- **Released in 0.3.6 (13 Dec 2026)** with the Linux files, from one commit (333dfd0), with everything since 0.3.5
  (Statistics, health check, giveaways, the goal bar, camera frame and scene screens with their music, designs, the
  new icon, title bar and loading screen, licence 1.1). The README gained the scene music; it lists nothing of the
  owner's private design. The owner's StreamCamels went from 0.3.5 to 0.3.6 by installing the release's installer
  over it (checked against latest.yml's sha512): every table kept its row count, CamelBot started signed in with OBS
  and the donations connected, and his design pack loads (`/api/overlay/pack` lists Kaharamamm).

## 2026-12-13: Health check: CamelBot's own Kick account

The owner, after 0.3.6: "its keep saying this ? Kick refused CamelBot's sign-in (Kick API /channels failed with HTTP
401 ...)". The check tested CamelBot's account with `GET /channels`, which needs `channel:read`; that account signs in
with `user:read` and `chat:write` only, so Kick refused every time although the sign-in was fine. It now asks Kick
who the token belongs to (`GET /users`, allowed by `user:read`). Test: `test/health.test.ts`. The bot keeps its two
scopes; asking for more would mean signing CamelBot in again. Released in 0.3.7 (13 Dec 2026), with the Linux files.

## 2026-12-14: Scene screens: capitals in the text's own language

The owner, setting up the scene screens: "the scenes in my StreamCamels are in turkish ? where are the english ones?".
Overlay words follow the chat language, and a design's own words replace them; with English words in the design on a
Turkish stream, the page's Turkish capitals drew "THANKS FOR WATCHİNG", and every Turkish stream already showed its
address as "KİCK.COM/...". Song titles would get the same dotted İ. The noir room's title, next-stream line, bottom
line (song, footer, address), the monitor labels, and the Kaharamamm alert card's unit line (a reward's own name) now take Turkish capitals only when the text has a letter only Turkish uses, else English
ones (`panel/src/overlay/capitals.ts`, test `test/capitals.test.ts`). Not chosen: a language setting per design, which
needs a new field and an editor row for something the text itself shows. Changed the same day (QA pass): StreamCamels'
own words keep the chat language's capitals, and only a word the design gives is judged by its letters (`capsWord`):
judged by letters, Turkish words without such a letter ("hediye", "kişi", "geldin") came out "HEDIYE", "KIŞI".
A donor's typed name is judged by its letters; Kick names stay plain capitals; "Anonim" keeps the chat language's.
Known limit: a streamer's own Turkish text with no such letter ("Video izle") gets English capitals.

## 2026-12-14: Overlay pages: a WebSocket instead of an event stream

Found while adding the three scene screens to the owner's OBS: the Health check said the alerts page was not
answering, and reloading it did not help. OBS's browser keeps at most 6 connections to one address (Chromium's
HTTP/1.1 limit), and every overlay page held one for its event stream (`/api/overlay/events`); with alerts, chat,
songs, camera frame and three scene screens (8 pages) the last ones queued for good, so the alerts page never loaded.
Checked with 8 chat overlays in one browser: 6 connected and 2 stayed stuck on 0.3.7; all 8 with the change. Overlay
pages now take their feed from a WebSocket at `/api/overlay/socket` (WebSockets do not count toward that limit),
reconnecting by themselves; the event stream stays for pages from older builds. Because any site's page may open a
WebSocket (no CORS), the socket takes only this PC's Host and an Origin from this PC on this port
(`src/panel/overlaySocket.ts`, `src/panel/localHost.ts`; test `test/overlaySocket.test.ts`). `ws` (MIT), already
shipped inside obs-websocket-js and discord.js, is now a direct dependency (8.23.2). Not chosen: a host name per
overlay (`alerts.localhost`, ...), which would change every OBS source's address and only move the limit; one shared
connection through a SharedWorker, which OBS's browser sources do not reliably share.

## 2026-12-14: Before release: a check of every alert, scene, command, reward and effect

Released in 0.3.8 (14 Dec 2026), with the Linux files.

The owner: "check all the alerts, scenes, bot commands, channel points etc. basically all the effect stuff ... check
all the edge cases etc. so that we can finally release it after cleaning all the bugs." Four independent code reviews
(commands; rewards, effects and sounds; overlay pages; scene screens and songs), every finding checked in the code, and
every alert type rendered in both looks with long names, emotes, HTML, Turkish text, cents and big numbers. Fixed:

- A custom command's `{hedef}` read a viewer's `` $` `` as a JavaScript replacement pattern: one message made the bot post
  43 chat messages. Filled in with functions now; the target is cut to 30 characters.
- Invisible characters some chat apps add after a command broke it; a sub's voice switch was spent when nothing
  changed; `!yasak ekle a` said "added" without saving; due timers all posted at once when a stream started (now one
  every 30 s); the help list showed `!katil` and `!cekilis` (now `!katıl`, `!çekiliş`; the keys stay).
- An open giveaway (with its entries) and an open poll (with its votes) were lost when StreamCamels restarted; kept in
  the kv table now (`src/db/kv.ts`).
- Chat said "your points are back" when Kick refused the refund; it now says the streamer will sort it out, and the
  Activity log has an error line. Read-aloud was accepted (and ElevenLabs paid) with no alerts page open in OBS; refused
  first now. Paid sounds still waiting when StreamCamels stopped are refunded at the next start.
- The panel's alerts preview counted as the sound player: viewers' paid sounds could play only in the panel and be
  marked played. The preview (`alerts.html?preview=1`) shows cards only.
- "Show a source" turned the source on in every scene where it was hidden, even when it already showed on air; it now
  works only on what is on air (the scene, its groups, scenes inside it). Shake or zoom on a hidden source is refused.
  An effect's undo that fails because OBS dropped for a moment is done when OBS is back. Zoom on a mirrored camera grew
  sideways.
- Scene countdown switch: choosing the scene to switch to restarted the switch's countdown (the page kept counting), an
  OBS blip or a CamelBot restart started it from the top; one start time now, kept in the kv table.
- Scene music that did not load still paused the songs (silence); a song could start over a viewer's shared video
  (a request or `!skip` during it); a pause made during scene music was lost. The shared video is now a hold like the
  scene music; song requests check the limits and doubles again after the YouTube lookup.
- Ending screen: the top gifter and supporters came from the newest 200 events or the top 20 donors; ranked over the
  whole stream in SQL now. Its live-for clock moved every 30 s.
- Alert cards: count-up ran through cents ("$5.9" on the way to "$5.50"); emote codes showed as text in KICKs,
  donation and reward messages; "1 subs", "with 1 people", "1234" in the default look; a chat line could show twice
  when it came during the history load; the goal bar wrote "TRY 150" in English.

Left as they are (small, noted): alerts sent while a page is reconnecting (1-5 s) are not sent again; a refund pressed
by hand while that reward's effect waits its turn still plays the effect; a scene renamed during a scene effect stops
the switch back; an effect is not undone if StreamCamels is killed (a normal close undoes it). A second review of
these fixes then tightened them: the switch's countdown is kept only when OBS was already running (OBS started again
loads its pages from the top), an undo is tried again only when OBS connects again and given up after 3 tries, giveaway
entries and poll votes are saved together a moment later (not one write each), ones left open more than 12 hours (a
poll ended more than 15 minutes) are dropped, invisible characters are taken off only the command name and the
message's ends (emoji joiners and flags inside stay), shake and zoom use a copy that shows, and a sub's voice switch is
taken before the wait and given back when nothing changed. Tests:
`test/qaFixes.test.ts`, and new cases in `test/songs.test.ts` and `test/rewards.test.ts`.

## 2026-12-14: Before release, part two: a check of the rest of the app

Released in 0.3.8 (14 Dec 2026), with the Linux files.

The owner asked for the same check over everything the first one left out. Five independent reviews read the Kick
connection, donations and Earnings, chat moderation and the AI character, Discord and Dota, and OBS setup, Health,
the database and the desktop app; his own log of real use was read too (only Kick network timeouts, which recovered).
Streamlabs and StreamElements are disconnected on his PC: with no token nothing polls them and Health stays quiet.
Fixed, each with a test where it can have one:

- Kick: no request waited more than 15 s (a Kick that takes the connection and never answers held CamelBot's chat for
  minutes); a burst of 401s refreshes the token once; webhooks older than 13 days are ignored (the remembered ids go
  after 14); the same Kick account cannot be both streamer and CamelBot; another channel's events no longer hide that
  this channel's stopped; a late, older stream start after the end no longer posts "went live" again; CamelBot's own
  line is known by its text while Kick has not answered the post yet (no account for CamelBot); a line typed as the
  streamer that is longer than one Kick message is refused, not cut; Health says "Kick is not answering" instead of
  asking for a new sign-in when Kick is only down.
- Donations: BynoGame amounts read the Turkish way when sent as text (it sends numbers today), and empty or zero ones
  are skipped; BynoGame reconnects when its server closes the line; a donation's read-aloud fails (Retry) when no
  alerts page is open in OBS, as the channel-point one does; a donation song still waiting in the queue after a restart
  is no longer marked failed (Retry played it twice).
- Discord: "Send a test" showed the chosen ping but pinged everyone; it now pings nobody. A stream found before the
  Discord bot is online posts its live message when the bot is. Two connects at once no longer leave two bots
  answering. A Kick account linked to a new Discord account takes the sub role from the old one.
- Chat moderation: a question that is empty once CamelBot's name, emotes and punctuation are taken out ("camelbot?",
  or Cyrillic before) counted as the same question, up to a ban; it is no longer checked, and other scripts keep their
  letters. A question the AI could not answer is not counted as repeated. `!şarkı <YouTube link>` was punished as a
  link (`\b` does not know "ı"). Read-aloud words matched across ordinary Turkish words ("tamam inan", "penisilin");
  they are whole words now, and "boşalmak" and "çıplak" left the default list (for new channels; his list is his).
- OBS and the app: an OBS reconnect or a CamelBot restart mid-stream made a lowered bitrate the new aim for the rest of
  the stream; the aim is kept. Loading the bitrate script with OBS open but not connected wrote a file OBS overwrites;
  it is refused. A failed wait no longer leaves OBS on the other scene collection. Linux recording folders can be
  saved. The desktop app's channel list and settings are written whole (a crash mid-write lost added channels).

Left as they are (small, noted): exchange rates refresh only when a donation needs them (an alert can wait up to 10 s
when the rates are over 12 hours old and the ECB is slow); changing the Discord sub role leaves the old role on linked
subs; a failed paid AI call (refusal, cut-off) is not counted in the daily budget; a warning says "timeout" even when
Kick refused it; one emote sent three times in 30 s counts as spam; a failed OpenDota hero list is fetched again for
every reaction; Steam is not reopened when writing its launch option fails. Tests: `test/qaFixes.test.ts` (the second
check's cases), and updated cases in `test/phase1.test.ts`, `test/donations.test.ts` and `test/sounds.test.ts`.

## 2026-12-14: Camera frame around the camera, thinner frame and shadows, frame options

Owner: the frame was too thick (10 px plus a 7 px shadow over the camera's edges), "same with the like goal etc.",
and the frame had no options. What looked like missing sides was the shadow.

- The frame page is now the camera plus the frame on every side, the shadow right and down and 64 px for the strip.
  "Put it around my camera" sizes and places the OBS source so the frame hides none of the picture; a new thickness
  or shadow fits it again by itself (in every scene that has the frame and a camera), and "Fit to my camera" does it
  after the camera was moved in OBS. The strip's room stays when the strip is off, so the frame never stretches into
  it.
- Frame options: thickness (1-20 px, default 6), corners (the design's own or 0-24 px), colour (the design's, its
  main colour, its text colour or the streamer's own).
- One Shadow setting on the Overlays page for every box (chat lines, song card, goal bar, camera frame): the design's
  own (Kaharamamm 4 px, was 6-7; the others none), none, or 1-12 px.
- Owner approved the look from sample pictures (6 px frame, 4 px shadow). Tests: the OBS fit cases in
  `test/panel.test.ts`.

Released in 0.3.9 (14 Dec 2026).

## 2026-12-14: Alerts editor: each alert's own look and tiers by amount

Owner: "Add all kind of controls over these alerts, scenes, etc. Make them as customizable as possible". He approved
the design page (alerts editor, tiers, scene screens, share designs, shortcuts, sources in order); this is its first
two pieces.

- The Alerts section of Stream → Overlays is now an editor: the alert kinds on the left (a list on a phone), the
  chosen kind's tiers, a live preview (the real alerts page, sent the design and a sample alert), and its settings:
  on/off, small label, main line, second line ({name} {amount} {count} {message}), motion, place, time on screen,
  size, colour, a picture or video (in the card, in the tile or over the whole screen) and a sound (StreamCamels' own,
  uploaded, made with ElevenLabs, or none) with its volume. "Test in OBS" sends the tier's amount. It replaced the
  old table of sounds; uploading and making sounds moved into it.
- The looks belong to the design (`alerts.kinds`, up to 6 tiers per kind), so they travel with it; StreamCamels' own
  design is copied first ("Copy and change"). An empty choice is the first tier's, then the design's (or the alert
  time and volume at the top of the page).
- Tiers: a higher tier plays from an amount (money in the streamer's currency, KICKs, gifted subs, raid viewers, sub
  months, reward points) and changes only what it sets. The donation's "Big one" tier sits at the big amount under
  Donations, so the old big donation keeps working and a converted donation that counts as big gets it.
- Files: pictures and videos (png, jpg, gif, webp, mp4, webm, under 30 MB) in `alert-media`, sounds in the sound
  library; a sound a design uses is not deleted when an alert's own sound changes. Unused files are not cleaned up
  yet. A tier has no read-aloud setting: that stays on the Donations screen.
- A picture over the whole screen fills it (cover), so it suits screen-shaped clips; a small square GIF is blown up.
- Tests: `test/alertTiers.test.ts` (which tier plays), the editor's routes in `test/panel.test.ts`.

Released in 0.3.9 (14 Dec 2026).

## 2026-12-14: Share designs as a file

From the approved design page. "Save as file" on the streamer's own designs gives one `.streamcamels` file: the
design's settings plus the pictures, videos and sounds its alerts use (base64 in JSON, format `streamcamels-design`
version 1). "Import a design", or dropping the file on the Design list, adds it as a new own design; it does not
change the design on stream.

- An import only reads settings and media: the design goes through the same schema as a saved design (unknown fields
  dropped), files are taken only under names a design can use (media-…, sound-…) within the size limits (30 MB a
  picture or video, 5 MB a sound, 150 MB together), and each gets a new name so nothing on this PC is replaced. A
  tier whose file was not in the file loses that file. A file from a newer StreamCamels is refused with a message.
- StreamCamels' own design and private-pack designs have no Save as file. The served pictures and sounds now carry
  `nosniff`.
- Tests: `test/designFile.test.ts`, the routes in `test/panel.test.ts`. Not tried in the desktop app's window yet
  (the download there is Electron's own save dialog).

Released in 0.3.9 (14 Dec 2026).

## 2026-12-14: Each scene screen's own background and parts

From the approved design page. Starting soon, Be right back and Ending each keep their own look in
`overlays.scenes.screens`: a background (the design's own room or plain layout, one colour, or the streamer's picture
or video with a darken slider) and switches for what shows (countdown S/M/L/off, now playing, goal, chat, latest
follower and sub, bottom line). "Same as Starting soon" copies Starting soon's look. No free dragging: the parts keep
their places.

- The defaults are the screens as they were (Starting soon without the song, Be right back without the goal), so
  nothing changes until the streamer picks something.
- A picture or video background replaces the design's room on that screen; the room shows only with "Design's".
  Files are uploaded like alert pictures (`alert-media`, under 30 MB); a video plays muted and loops.
- The looks live in the settings, not in the design, so a shared `.streamcamels` file does not carry them.
- The Ending screen has only Chat and Bottom line: its countdown, song and goal were never on it, and its supporters
  stay when chat is off.
- With chat off (and no Ending supporters) the words move to the middle of the screen and the boxes centre along
  the bottom (owner: Be right back "looks empty" with the left-aligned layout). S and M are 70 % and 85 % of L.
- Tests: `test/sceneLook.test.ts`.

Released in 0.3.9 (14 Dec 2026).

## 2026-12-14: Global shortcuts

From the approved design page. Settings → Shortcuts: keys that work in every program while the desktop app runs, so
the streamer can switch scenes or skip a song from inside a game. None are set at the start.

- Actions: switch to a scene, back to the scene before, Be right back on and off (a picked scene, "Be right back" by
  default; pressed while it is on air it goes back to the scene before), show or hide a source in the scene on air,
  mute or unmute an audio source, skip the song, pause or play the songs, skip / pause / replay alerts, start or stop
  recording, save the replay, stream marker. Each press goes to Activity, with the reason when it did not work.
- How: CamelBot sends the keys to the desktop app over the app link (`{ shortcuts }`); the app takes them with
  Electron's `globalShortcut` and sends `{ shortcut: id }` back. A key another program holds is reported back
  (`AppInfo.shortcutsTaken`) and marked in the panel. While the panel waits for a new key the app lets its keys go
  (`/api/shortcuts/capture`, back by itself after a minute), so a key already in use still reaches the page.
- Keys: F1–F24, the numpad, media keys and Insert work alone; letters, numbers, space, arrows and punctuation need
  Ctrl or Alt (Shift alone only makes capitals), so a shortcut never stops typing everywhere. Numpad Enter is refused:
  Electron can't tell it from Enter. The same key twice is marked; only the first one runs.
- Pausing alerts is new: new alerts wait (test alerts still play) and play in order when they go on again. "Alerts
  paused · Play" shows at the top of every screen while paused, so it is never forgotten.
- Not done: reading OBS's own hotkeys to warn about the same key there (the design page's warning); Help says to
  remove one instead. Without the desktop app (a browser, `npm start`) shortcuts are kept but do nothing; on a phone
  they are only listed.
- Tests: `test/shortcuts.test.ts`. Not tried in the desktop app's window yet.

Released in 0.3.9 (14 Dec 2026).

## 2026-12-14: Drag sources into order

From the approved design page. Stream → Control's list of the scene's sources has a dotted handle on each row: drag
it up or down and a green line shows where it lands; letting go puts it there in OBS (`SetSceneItemIndex` through the
new `source-order` action, which keeps the place inside the list). The arrows stay for one step and the keyboard.

- A mouse drags at once; a finger holds the handle for a moment (350 ms) first, so a swipe still scrolls the page.
  Esc puts the row back. The new order shows at once and gives way to OBS's own list when it arrives.
- A row moves out of the way once the dragged row's leading edge passes its middle
  (`panel/src/screens/stream/sourceOrder.ts`).
- Only sources, not scenes (owner's choice on the design page). Groups move as one row; what is inside a group is
  not listed here.
- Tests: `test/sourceOrder.test.ts`, the OBS call in `test/panel.test.ts`.

Released in 0.3.9 (14 Dec 2026).

## 2026-12-14: Kick steps: subs open, the counting date, Refresh

Owner: "i have my subs open but you are saying otherwise", and "counted since 14 Dec" on 14 Dec. The Streamer step
only knew the hours CamelBot counted, and the date came from the first viewer count alone, so before any counted
stream it showed today's date every day.

- Kick gives apps no "subs open" flag (docs.kick.com, GET /public/v1/channels, read 14 Dec 2026), only the
  subscriber counts. Any active, gifted or canceled subscriber marks the Streamer step "Subs open"; before anyone
  subscribes, "My subs are already open" keeps the streamer's word (kv `kick_subs_open`, with Undo).
- "Counted since" is the first chat line, viewer count or stream, whichever came first; with nothing counted the line
  says it starts with the next stream.
- Refresh reads the channel from Kick at once (otherwise every 10 minutes); "Kick read at" shows when.
- Tests: `test/stats.test.ts`.

Released in 0.3.9 (14 Dec 2026).

## 2026-12-14: Kaharamamm alerts as a short strip; where alerts show, the streamer's own

Owner: "our alerts are good but they are too big. Our default alerts sizes are actually good", then "i need to
shorten their height ... i do not want square, i want rectangle alert", and "let us change the position of the alerts
and its sizes".

- The Kaharamamm card is a wide, short strip like the default card: label and name on the left, the number on the
  right, a smaller figure standing over it, drawn at 0.7 of its old size (`LOOK_SCALE` in `overlay/alerts.ts`). The
  card's box counts its padding (it had about 340 px of empty space on its right). At 1920×1080 the card is about
  600 × 120-150, the default card 600 × 144.
- Stream → Overlays → Where alerts show: drag the sample card anywhere on a picture of the stream (snaps to the
  middle, arrow keys nudge), pick a fixed spot, or set the size (40-160 %). Saved as `overlays.alertSpot`, the
  streamer's own over the design in use, so a built-in design needs no copy. An alert's own place or size in the
  alerts editor still wins. Rejected: a corner handle for the size (the slider does it, and works on a phone).
- Tests: `test/alertSpot.test.ts`; the drag tried in a browser on a test copy.

Released in 0.3.10 (14 Dec 2026).

## 2026-12-19: Start and close, every automatic behaviour a switch

Owner, for StreamCamels users: "they did not liked auto start on pc starts, auto minimize etc. We need to make all of
this configurable so that they can enable/disable it."

- Settings → Start and close (new section, saves at once): Start with Windows (Start when I log in on Linux); when it
  starts by itself, stay in the tray or open the window; the minimize button hides to the tray or goes to the
  taskbar; the close button keeps it running in the tray or quits StreamCamels (asks first while live); new versions
  download by themselves or wait for Download (Updates then says "Version X is out"); Open OBS when StreamCamels
  starts.
- The PC's switches live in the app's own `app.json` (desktop/main.ts), reach the panel as `AppInfo.desktop` and come
  back through `POST /api/app/desktop` (only true or false per switch). The tray's two switches use the same path.
- Open OBS at start is CamelBot's channel setting (`obs.autoStart`); it moved here from the OBS section, so every
  behaviour of this kind is in one place, and the OBS section's Save no longer sends it.
- Rejected: a second copy of the OBS switch in both sections; a confirmation box on every close.
- New installs no longer start with Windows (owner, 19 Dec 2026: "Yes, start off"): the first start used to switch
  it on. PCs where it was switched on keep it; Start and close turns it off.
- Tests: `test/channels.test.ts`. The Kick test helper now signs events with the current time: the fixed 2 Dec date
  became older than the 13 days the app keeps message ids, and the follow test failed on 19 Dec.

## 2026-12-19: Discord: links allowed, following, mods call it to voice, the whole server by order

Owner, after a review of the Discord part: "allow links", and CamelBot should switch voice channels cleanly, let his
mods call it in, and do "nearly" everything he can on the server "except deleting the whole channel itself", which he
then explained: "i mean the server itself. for the deletions, he needs to like ask me again for confirmation ... i may
want bot to create 2 categorizes Dire and Radiant with voice and text channels, then like after a match ends i want
him to delete it". Mods: "Call it to voice". Following: "Follows me unless i tell him to stay here before i move."

- Links: Discord moderation skips the Kick link rule (`Moderator.judge(..., { links: false })`); banned words, spam
  and floods still count. On Discord sharing clips and videos is normal, and nobody had linked a Kick account yet, so
  the sub rule deleted nearly everyone's links.
- Switching voice channels moves the same connection (`VoiceConnection.rejoin`). Before, CamelBot left and joined
  again, and the gateway's late "left" news for the old channel could end the new connection.
- Following: when the King moves and CamelBot was in his old channel, it follows (not into the AFK channel or a
  stage). "Stay here" (`discord_stay`) keeps it until it is sent somewhere (an order, Join) or leaves. The "it
  listens" note is written at most once an hour per channel, as following would repeat it.
- Discord moderators (Administrator, Manage Messages or Moderate Members) may order only `discord_join` and
  `discord_leave`; "my channel" is their own. They are heard even when answers to everyone are off.
- New orders: `discord_edit_channel` (topic, category, people limit, slow mode, name), `discord_channel_access`
  (private to roles or people, read-only, public; a category's channels follow it), `discord_edit_role` (name,
  colour, listed apart, mentionable), `discord_delete_role` (asks first). Deleting a category deletes its channels
  too, after one yes that names the real channel and how many go; people in its voice channels are moved to the
  King's voice channel, or the one he was in before. One order can name what it makes earlier in the same order
  ("make Dire, make it private"). No order deletes the server.
- Then (owner: "can it now like change, fix my server ? via configuring its settings, roles, creating channels etc.
  ? if so lets try"): `discord_role_rights` (Discord's permission names, + or -; @everyone too) and
  `discord_server_settings` (name, AFK channel and time, system channel, verification, notifications, content
  filter), both asking for his yes; `discord_edit_channel` also sets a channel's place. The server block CamelBot
  sees now marks private channels and categories, lists each role's moderator rights and the server's settings, so
  "tidy my server" has something to go on; CamelBot proposes first and changes only on his word.
- Rejected: a switch for following (the owner chose the behaviour), mods ordering more than voice, deleting a
  category but leaving its channels; server icon, emojis, events and AutoMod rules by order (rare, and easier in
  Discord itself).
- Released in 0.3.11 (19 Dec 2026) with Start and close, and the Linux files.
- Not tried on a real server in this change: the tests use a stand-in server (`test/discord.test.ts`); the owner's
  first match night is the live check.

## 2026-12-19: Voice yes, big orders, and building a whole server without the AI

Owner, after trying 0.3.11: "since it asks for permission and talks too much (and i believe it does not listen to me
while its speaking) it misses the 60 sec stuff so it can't execute the order", then: fix the MCVC Games server into
a "perfect Stream + Our studio Discord Server", "if you can do it it's better so we do not like spend our bot's
token but we kinda need to make sure that our bot can do most of these stuff as well".

- What the activity showed: his spoken yes ("CamelBot, evet onaylıyorum") did not match the exact-word check, so it
  went to the AI, which sent the order again and started a new 60 s; the long list of changes was read aloud each
  time. Claude's answer to "rebuild the server" was cut at 3000 tokens (its JSON broke), so Gemini Flash-Lite
  answered and made duplicate categories.
- Fixes: a yes or no counts inside a short answer (up to 8 words, not both); 3 minutes to answer; in voice CamelBot
  says only how many changes wait and writes the list in the voice channel's chat; the AI is told what waits and
  never sends it again; orders may use 16000 tokens and Claude 120 s. The King talking stops CamelBot's speech, and
  the "go on without its name" time counts from when it stops talking. Spoken replies are kept under 25 words.
- New orders: forum, announcement and stage channels; forum tags and guidelines; forum posts with a title and tags;
  pinned messages; Community mode with its rules and updates channels and server description; one question at a
  time on Discord's join screen (answers give roles). "Role: read" lets a role see a channel without writing;
  read-only no longer opens a private channel to everyone.
- `POST /api/discord/plan` runs a list of these orders without the AI (`apply: false` checks each step first),
  and `GET /api/discord/layout` shows the server as CamelBot sees it: the same orders the AI gives, so whatever a
  plan does, CamelBot can do by order.
- The MCVC Games server was rebuilt with it on 19 Dec 2026 (released in 0.3.12 the same day, the owner's app updated
  first), from `scripts/discord-server/spec.py`. Owner's answers: show every product (the site's game and four apps, and
  future ones: one forum post each, so new products need no new channels), tester rooms and a Tester role, Community
  on, "Delete everything", channel names as small symbol plus name. Before deleting, the used roles were put to him:
  "MOD CAMELS → Moderator" (18 members keep it, rights trimmed: no Manage Roles, Manage Server or @everyone) and keep
  BOTS (6 bots); Itemsiz Kel, Camels, Hesap Sahipleri and Muted deleted; his own THE CAMEL KING (above CamelBot) and
  Kick Abonesi (renamed Kick Sub, same id) stay. 149 steps, all checked first, none failed. Found while checking the
  result and fixed: new roles start with Discord's default right to mention @everyone (removed, and the builder now
  removes it); new announcement and stage channels land at the top of their list (the builder moves each under the
  channel before it); moving a channel down with "below X" went one place too far (fixed in the code, with a test).
  The live message goes to live-now and pings Stream Pings.
- Owner after looking at it (19 Dec 2026): "where is my own stream category and voice/text channels ? (that i'm gonna
  join and stream for ?)" and "for some users i might have like custom names for them, can you remove those as well".
  STREAM became "🔴 KAHARAMAMM'S STREAM" with a voice channel "🎙️・Live with Kaharamamm" (everyone may join and listen;
  the team, mods and Kick subs may talk, so a random visitor cannot talk over the stream; one order changes it). The
  server nicknames of all 38 members CamelBot may rename were cleared (19 had one, mostly the 🚨 names; Discord does not
  let a bot rename the server owner; the old names are kept in the ignored `scripts/discord-server/out/`). The go-live
  message got an English text: "🔴 **{name} is live on Kick!** Come watch and chat: {link}" (Kick's title and category
  are in the card under it). No release was needed: all of it went through the running 0.3.12 app's orders.
- Then: "where is my stream channel ? like where is my throne ? i do not want live Live with Kaharamamm stuff". Discord
  lists voice channels under the text ones, so in the stream category it sat last and unseen. His picks: the name
  "👑・The Throne" (over "Kaharamamm's Throne" and "Throne Room"), in its own category "👑 THRONE" right under START
  HERE; talking stays with the team, mods and Kick subs ("Keep team, mods, subs"). Then "give text channel for the
  throne as well": "👑・throne-chat" in the same category, open to everyone. The channel-move fix was released in
  0.3.13 the same day ("Yes, release and update"; Windows and Linux files), and his app updated to it.
- Rejected: skipping the yes for the AI's own big orders (a misheard voice order could wipe a server); one channel
  per product (forums with a post per game and app grow with new products without new channels).

## 2026-12-19: Testers apply, and the server keeps itself up to date

- Owner: "give the Tester role to my testers, can we like auto do this as well ? Basically most of the stuff in here
  again needs to be auto/dynamic". Already automatic before this: the Kick Sub role (given on /link, taken when the sub
  ends), the interest roles on the join screen, the live message.
- **Testers (owner's pick: "Apply, team approves"):** a "Become a tester" button; a form (what to test, devices); the
  request in a staff channel with Approve and Decline, which the streamer and anyone with Administrator, Manage Roles,
  Timeout or Manage Messages may press. Rejected: picking the role on the join screen (anyone would get the test
  builds) and giving it to Kick subs. Nobody gets it now ("Nobody yet, they'll apply").
- **Automatic (owner picked all four):** release posts, new products added, Kick clips posted, sub thanks on Discord.
  - Products are one list in the app; a post per product in the games or apps forum and a tag in the tag forums. A
    removed product's post stays (deleting a post loses its replies). CamelBot edits only its own posts.
  - Releases come from public GitHub repos (unauthenticated, 60 requests an hour; every 15 minutes is enough). A token
    for private repos was left out: the private ones (Arcanomaly, Hermesona, SpectraStage) have no GitHub releases.
    A pre-release is a test build for testers. A game's release pings one role and an app's another (his server has
    Game News and App News), which was added after the first picture. The first look only remembers what is there.
  - Kick clips: Kick's official API still has no clips or clip event (docs.kick.com checked 19 Dec 2026), so the 6 Dec
    decision not to use kick.com's private API for clips is changed for this: `web.kick.com/api/v1/channels/<id>/clips`
    (the list kick.com's clips page shows) answers without a login or browser, newest first; clip links are
    `kick.com/<slug>/clips/<id>` and Discord shows their title and picture. It is the same kind of use as the mod
    tools (2 Dec) and may break when Kick changes its site.
  - Sub thanks are one fixed line per event, no AI (no cost per sub).
- **The server's own language:** the owner chats in Turkish but his server is English, so what CamelBot posts there
  by itself has its own language setting (English, Turkish or the chat's); his orders and its chat answers stay in
  the chat language. Before this the /link answer on his English server was Turkish.
- Released in 0.3.14 (Windows and Linux) and set up on the owner's server the same day ("yes release and set it all
  up"): a public "🧪・become-a-tester" channel under MCVC GAMES with the button, "🧪・tester-requests" under STAFF,
  welcomes in tester-chat; the tester-info post's last line (only testers could read "Want to test? Ask the team") now
  points friends to become-a-tester; the five products from the forum posts word for word (sync changed nothing);
  releases from StreamCamels and Lore-Forge to devlog, games pinging Game News and apps App News, pre-releases to
  test-builds; tags in test-builds, tester-bugs and bug-reports; clips to clips; sub thanks in stream-chat; posts in
  English. All in `scripts/discord-server/spec.py` (`AUTOMATIC`) and `build.py settings`.

## 2026-12-19: The tester form picks from lists

- Owner, after trying the 0.3.14 form: "become tester button is just input field ? can't it like give them a choice ?
  like our games in dropdown menu, then platform, Android, IOS, Desktop etc. ? this is too manual."
- The form now has two dropdowns (Discord's select menus inside a form, discord.js 14.28): the studio's games and apps
  from the products list (one or more; "Game" or "App" under each), and the devices (one or more: Android, iPhone or
  iPad, Windows PC, Mac, Linux; "Desktop" split by system, since the apps differ by system), then an optional note
  (a phone model). Without a products list, what to test is still written by hand.
- Rejected: Discord's newer checkbox groups for the devices (the owner asked for dropdowns, and select menus in forms
  have worked in every Discord app for longer); a devices list in the settings (these five cover the studio's builds;
  added when a product needs another).
- Released in 0.3.15 (19 Dec 2026, Windows and Linux; owner: "Yes, release it"), installed on his PC; CamelBot's old
  button post in become-a-tester replaced by the new one. The first live release post came with it: StreamCamels
  v0.3.15 in devlog.

## 2026-12-20: ElevenLabs only for what viewers pay for, with a monthly limit; a free voice for Discord talk

- Owner: "when the bot speaks, for everything does it like consume elevenlabs tokens ? if so we need to change that",
  then "do the flash model and the monthly limit we can't just like spend a lot of money via using elevenlabs ( it can
  like work on the users's requests, via donation, channel points etc. but not from my like speaking, etc. stuff."
- What used ElevenLabs before: every line CamelBot said in Discord voice (the biggest share), channel-point and
  donation read-aloud, the voice-change line, and the King's own presses on the Bot Voice screen. Kick and Discord text
  never did.
- The model: Flash v2.5 by default (ElevenLabs' price page, 20 Dec 2026: Flash, Turbo and v3 Conversational cost 0.5
  credits per character through the API, Multilingual v2, v3 and v4 cost 1; Flash speaks Turkish and is the fastest).
  Migration 21 moves installs that kept the old default (Multilingual v2); the picker in Settings → Voice already
  existed and now lists Flash first.
- The monthly limit (owner: "30,000 a month"): Settings → Voice → ElevenLabs a month, in characters per calendar month
  (kv `tts_chars:YYYY-MM`). What CamelBot reads aloud on its own stops past it: channel points go back, a donation's
  read-aloud fails with Retry, and the Activity log says so once a month. The King's own presses (voice samples, Try
  a line) are counted but never stopped. 0 = never.
- Discord talk (owner: "Free voice on the PC"): Piper (rhasspy/piper, MIT), downloaded on the King's press from its
  GitHub release 2023.11.14-2 (the last one with Windows and Linux programs; the project moved to the Python-only
  OHF-Voice/piper1-gpl in October 2025) with voices from rhasspy/piper-voices on Hugging Face: Turkish Fahrettin and
  Fettah (CC0, revision v1.0.0), English Norman and John (public domain, pinned revision c6f97394). Each file is
  checked against a pinned SHA-256 before use. About 1 to 3 seconds a line on this PC. Settings → Voice → Discord
  talk can switch to ElevenLabs (then counted against the limit, with the free voice taking over past it).
- Rejected: Microsoft Edge's read-aloud voices (better Turkish, but an unofficial service Microsoft can block);
  writing the answer in chat instead of speaking (owner picked the free voice); Kokoro (no Turkish); Piper's newer
  retrained voices (they need Piper 1.5, which has no Windows program); dfki (Turkish, but non-commercial licence);
  Ryan and Alan (non-commercial or all rights reserved).
- Not changed: the voice-change line still uses ElevenLabs, since hearing the new voice is the point (counted against
  the limit, and it can be turned off).
- Released in 0.3.16 (20 Dec 2026, Windows and Linux; owner: "Looks good, release"), installed on his PC (his app was
  closed at the time and was left closed).

## 2026-12-21: A release post that failed is tried again

- Found while checking why Lore-Forge v1.3.1 was not on the server yet (nothing was wrong: CamelBot had looked a minute
  before the release and posted it on its next look). A release whose post failed was still remembered as posted, so it
  was never announced, with only a line in the log.
- Owner: "Yes, fix it". Only releases whose post went through are remembered; a failed one is tried again on the next
  look (every 15 minutes), and the others are not posted twice.
- Released in 0.3.17 with the entry below.

## 2026-12-21: Nothing counts as done before it worked

- Owner: "Fix all the bugs like that, then release it." The whole app was read for the same mistake as the release
  post above: something marked as done before it worked (so never tried again), or done twice after half of it failed.
- Fixed:
  - **Kick clip posts:** one failed clip made CamelBot forget the ones it had just posted and post them again. Now each
    is remembered on its own, and two looks at the same time are one look. One GitHub repo that cannot be read no
    longer holds up the other products' release posts.
  - **Discord live message:** marked as posted before the post. A failed one is tried again every minute for 15 minutes
    while the stream is on. Discord drops a second copy with the same nonce, so nobody is pinged twice.
  - **Tester requests:** Approve closed the request before the role was given. The role comes first now; when Discord
    refuses it, the request keeps its buttons. Two moderators pressing at once give one answer.
  - **Sub role after an unlink:** a removal that failed, or happened while Discord was away, was forgotten. It is kept
    and tried again every hour.
  - **Moderation (Kick and Discord):** when the message could not be deleted on Kick, the timeout was skipped too, and
    a refused timeout was still logged and announced. The two are separate now and the log, the Activity list and the
    warning say what really happened. A refused timeout for a slur or threat gets no warning line, since those lines
    name the timeout.
  - **Goal reached:** a line chat did not take is tried again every minute while the goal stays reached.
  - **Rejected shared video:** the viewer was told the points are back before Kick answered. Now they hear it only when
    it is true, or that the streamer will sort it out.
  - **Chat lines (giveaway winner, poll result, thanks, recap):** a line that certainly did not reach Kick (no
    connection, or HTTP 503) is sent again after 2 and 8 seconds. One that is given up shows on the Activity list.
- Left as they are, on purpose: a chat line that may have arrived (a timeout, a cut connection, HTTP 500) is not sent
  again, since a double line is worse than a missing one; a Kick event whose handling failed is not run again (it would
  thank, count or alert twice); a paid reward Kick does not confirm already waits on the Channel points screen, and a
  failed donation reward under Needs you with Retry; a Discord sub thanks that failed is only logged.
- Released in 0.3.17 (21 Dec 2026, Windows and Linux). CamelBot announced it on the server by itself four minutes later. Installed on
  his PC the same day with the app's own updater (owner: "Update my app"); data and connections checked.

## 2026-12-22: The whole app read for bugs, all of them fixed

- Owner: "can you check our app and tell me like if you can find any improvements, ideas, bugs, edge cases", then "Then
  fix them all" and, for the ideas, "do it all as well".
- **Who an order hits (Discord):** a name that only partly matches is shown and waits for yes before a ban, kick,
  timeout, role, nickname or access; several matches do nothing and ask which one. What was confirmed is done by id. A
  role with moderator rights always asks. Edited messages are moderated too.
- **Releases on Discord** are posted at least 10 minutes after they came out, so the notes can be finished first. A
  pre-release that becomes a full release is announced again.
- **On stream:** links, slurs and threats never reach an alert, a thanks line or a reward's text; normal swearing stays.
  A redemption's alert and reward run once, also over a restart. Banned words work in every alphabet.
- **AI spending:** refused and cut-off answers are counted, the Dota page digests respect the daily limit, and a fact is
  only learned when a web search was behind it. Opus 5.6 and Sonnet 5.6 can be picked.
- **OBS, songs, Dota:** songs that stand still or never play are refunded, effects undo themselves in the scene
  collection they ran in, a lowered bitrate is put back on closing, and zeros after a Dota reconnect get no reactions.
- **Panel:** forms send only what was changed and keep what is typed; one broken screen no longer empties the app; the
  time zone is picked from a list (a wrong one used to break every screen). Leaving unsaved changes asks first.
- **Data:** a copy of the database at the first start of every new version; paused alerts survive a restart; an
  unreadable key offers a new one instead of a dead start.
- **Server:** the panel's address and header checks cannot be got around by writing the path differently.
- **Libraries:** Electron 45.6.1 to 45.8.2 and ws 8.23.2 to 8.23.4 (every copy). Left: semver inside electron-updater
  (moderate; npm's only fix is an older updater) and the build tools' tar, plist and minimatch, which do not ship.
- Rejected or left on purpose: Opus 5.6 as the default (changed the same day, next entry); joining a new order onto one still waiting for a yes (one question, one order; the
  dropped one is told); copying the database only when the tables change (the owner asked for every update; the last copy
  from before a table change is kept besides the newest three, so quick updates cannot push it out); a 30 second limit
  for a stuck song (slow starts reach it, so 40).
- Tested with stand-ins (587 tests), the built server and desktop app in a test copy on the new Electron (normal,
  maximized, hidden and off-screen starts, an unreadable key), and a throwaway copy of the owner's database. Not tried
  against the real Discord, OBS, YouTube, kick.com or Claude 5.6 before the release.
- Released in 0.3.18 with the entry below.

## 2026-12-22: Opus 5.6 is the default (supersedes Opus 5.5 of 2 Dec)

- Owner: "Can you make the Opus 5.6 default as well ?" It costs the same as 5.5.
- An install that kept the old default moves along (migration 22); another choice stays. Someone who picked 5.5 on
  purpose cannot be told apart from the old default, so they move too and can pick 5.5 again.
- Opus 5.6 refuses Anthropic accounts that keep data for less than 30 days. Without the change below, a streamer with
  such an account and no Gemini key would get no AI answers at all. Now 5.5 answers for an hour, then 5.6 is asked again
  (`src/ai/claude.ts`); it counts as the model's fault only when 5.5 does answer.
- Checked against Anthropic's list of what breaks from 5.5 to 5.6: earlier turns are never edited, answers that miss
  their format go to Gemini, and the answer formats use standard keywords only.
- Not compared with 5.5 on this character yet, and not tried against the real model.
- Released in 0.3.18 (22 Dec 2026, Windows and Linux) and installed on the owner's PC the same day: data, design pack,
  Kick, Discord, OBS and donations came along, and the first start copied the database. The README's pictures were
  retaken, with a Discord one added.
