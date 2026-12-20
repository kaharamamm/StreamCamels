# CamelBot rebuild plan

Approved by the owner on 2 Dec 2026. Rebuild of the old `kickCamelBot` (github.com/kaharamamm/CamelBot, deleted 8 Dec 2026) from
scratch, in this new repository. Status per phase is kept up to date at the bottom.

## Character (Turkish)

- **To the patron (mcvckaharamamm):** a professional assistant in the style of Jarvis. Carries out every order,
  confirms before anything destructive (bans, clearing chat), never sarcastic to him.
- **To everyone else:** a moderator with a snake tongue: cocky, mocking, but always informative and always does
  the job. Lighter on newcomers, sharper with regulars.
- **Hard limits:** no slurs, no doxxing, stays within Kick's rules.
- **Memory:** remembers people (nicknames, facts, inside jokes, loyalty). Viewers can say "beni unut".

## Build

- New repository with clean history; the old bot stays untouched as a reference.
- TypeScript, one service, Kick's official API only, plus Discord. No WhatsApp.
- SQLite, plugin system, tests, password-protected dashboard.
- Permanent free webhook address with Tailscale Funnel.
- AI: Claude through the owner's Ultra plan monthly API credits ($200 per billing cycle, no card, stops at zero),
  no daily cap (owner's choice, the credits are the ceiling); free Gemini takes over automatically when the credits
  run out.
  Discord voice: speech to text with Groq's Whisper (Gemini as backup), CamelBot's own ElevenLabs voice out loud.

## Phases

0. **Foundation:** project, database, Kick login (streamer + optional bot account), verified webhooks, the bot
   sending chat, tests.
1. **Brain and chat:** the character, per-viewer memory, welcomes for first-time chatters, the patron's orders in
   plain Turkish (title, category, modes, timeouts/bans, polls, announcements), moderation (spam, links, caps,
   escalating timeouts, mod log), the old commands (dice, coin, 8ball, time/weather, custom commands, timed messages).
2. **Stream and Dota:** `!rank/!mmr/!wl/!lastgame/!medal`, live Dota events (deaths, kill streaks, Roshan) with
   in-character reactions, in-character thanks for follows/subs/KICKs, KICKs leaderboard, channel-point rewards
   managed by the bot (TTS, "ask the camel", hero vote), song requests, end-of-stream recap.
3. **Discord:** CamelBot as an Administrator bot on the King's server, no bridge: talks to anyone who says its name
   in text and voice, moderates with the Kick rules, takes the King's orders about Discord or Kick from anywhere
   (Discord text or voice, Kick chat, the panel), joins and leaves voice, speaks, listens per person, plays soundboard
   sounds, posts live notifications, and links Kick and Discord accounts for a sub role.
4. **Overlays and OBS:** alerts, reward effects, camera animations and scene switching on command; starts with an
   alerts design page for the owner's approval.
5. **Games:** duels, Dota trivia, guess-the-hero, predictions, levels. Needs a bot currency because Kick does not let
   bots add or remove viewers' channel points; proposed camel-themed "Hurma" — owner's decision pending.
6. **Dashboard polish:** memory editor, character tuning, stats.

## Owner actions

- Replace the keys that leaked in the old repository's history: Kick client secret (needed for Phase 0), and when
  their phase comes: AI keys, Kick cookie, Steam key. The old Discord bot is not used again; CamelBot gets a new one.
- Claim the Ultra API credits: claude.ai → Settings → Billing → API credits → Link organization; create an API key
  in the Claude Console. Never add a card or auto-reload there.
- Install Tailscale and enable Funnel for this PC.

## Status

| Phase | State | Notes |
|---|---|---|
| 0 Foundation | Implemented on branch `phase-0/foundation`, verified live on 2 Dec 2026 | 36 tests + smoke check pass. Live: streamer + CamelBot accounts logged in, Funnel webhook `https://<pc>.<tailnet>.ts.net/webhooks/kick`, `!ping` answered in chat as CamelBot. KickBot (kickbot.com) was also answering `!ping`; owner removing it |
| 1 Brain and chat | Implemented on branch `phase-0/foundation`, running live in the channel since 2 Dec 2026 | 78 tests + smoke pass. No reply limits (owner); repeat questions → warning, 10-minute timeout, ban; grouped welcomes. Real Claude Haiku 5.5 check (`npm run try-character`): orders and fake-patron refusal correct, $0.0011 for six replies, 1.6–2.5 s each; weaknesses: copies example lines, shaky Dota detail, stores passing facts. Model comparison done: owner chose Opus 5.5, no daily cap, 1-hour cache ($0.024 for six replies). Chat modes and the other moderator tools the public API lacks now go through CamelBot's kick.com login; every moderator command tested live on 2 Dec 2026 except the 18+ label (needs a live stream), see DECISIONS |
| Panel (from 6, with OBS from 4) | All nine screens and the overlays built and running live on this PC (2 Dec 2026); waiting for the owner's check | 100 tests pass. Canvas: https://claude.ai/artifact/HQKmjdYUgenmFZ3GDuoFvR. This PC only, English, installable app window first, everything configurable, OBS stats and control. Overlays: alerts + chat box pages for OBS, Control Room look by default, placeholder chimes until the ElevenLabs sounds, raid alert from the panel |
| Always up | The StreamCamels app since 7 Dec 2026 (starts with Windows, starts CamelBot again after a crash) | The SYSTEM startup task (2 Dec) and its scripts were removed on 7 Dec 2026. Restart from the tray or Settings → System; log in `%APPDATA%\StreamCamels\camelbot.log` |
| 2 Stream and Dota | Built 2 Dec 2026 and running; Dota waiting for a real game, thanks/recap for a stream, rewards for a viewer | Account detection from Dota's Game State Integration (owner still has to add `-gamestateintegration` to Dota's launch options), !rank / !wl / !sonmaç / !parti / !hesap, chat reactions (mix, royal roast), party by order, panel or Steam live check. Dota knowledge base (patch 7.42a: heroes, items, patches, mechanics, tournaments, teams) with web search and learned notes. Rest of Phase 2 built 2 Dec 2026: thanks in chat, `!top` KICKs leaderboard, end-of-stream recap, song requests (player in OBS, Songs screen), channel-point rewards run by CamelBot (ask, hero vote, song, read aloud, voice switch). 3 Dec: voice menu (switch by points, KICKs, BynoGame donations, subs), BynoGame donations, read-aloud word list, Bot Voice screen with the voice designer. 3 Dec: CamelBot's own voice designed and kept (Turkish and English side, language picked per message); menu voices still to be designed by the owner. 6 Dec: background music from saved YouTube playlists (requests cut in), Play again, Now playing on Overview; OBS setup with every stream setting and a Set up OBS for Kick check (CamelBot profile), bitrate while live (OBS script, floor), moving sources from the panel, Overview with the program picture. 176 tests pass. Not checked live yet: thanks and recap (need a stream), reward redemptions (need a viewer), bitrate changes while live (need a stream and the OBS script loaded) |
| Any streamer | Built 6 Dec 2026, running on this PC (owner's install still Turkish) | Any channel (whoever signs in as the streamer), any currency (dollars by default), Earnings, Videos and media share, chat in any language (Turkish and English written by hand, others translated by the AI once and editable in Settings → Chat lines; AI replies in the viewer's language). 236 tests pass. Not checked live yet: a chat in another language on a real stream |
| 3 Discord | Built 6 Dec 2026; online on the owner's server | 252 tests pass. Discord screen in the panel (setup, server picker, voice, live message, talking and moderation, sub role and links). Checked on the real server: online as Administrator, voice connects (DAVE). Not checked yet: hearing, speaking, orders, soundboard, live message, /link |
| Desktop app (StreamCamels) | Built 7 Dec 2026; installed and in use on this PC since 7 Dec (the bot moved in from the repository) | Electron app with tray (close or minimize), first-start setup, kick.com buttons, MCVC Games licence and credits, Kaharamamm icon. Added 7 Dec (owner-approved boards): Events page with thank and replay plus a Recent events card on Overview, he/she setting, first-start steps 4 (CamelBot: language, he/she, Claude and ElevenLabs keys, CamelBot's voice) and 5 (OBS), OBS opened once at app start with Open OBS / Download OBS buttons and a tray item, the C Voice loading screen. 7 Dec, 0.3.0: in-app updates from the private releases repository, a profile per Kick channel, sign out, Settings filling wide windows, the old startup mode and dead code removed. 278 tests pass; the packaged 0.3.0 was checked with a local update server and channel switching. Released as v0.3.0 on kaharamamm/StreamCamels-releases and installed on this PC over 0.2.0 (data kept; the old "CamelBot OBS" task removed). 7 Dec, 0.3.1: public on github.com/kaharamamm/StreamCamels with a fresh history, updates from its releases without a token, a step-by-step Tailscale and Kick app guide in setup, mcvcgames.com and ahmetkadirzengin.com in About, the user README (reference moved to docs/FEATURES.md and docs/ENGINEERING.md). 0.3.2: Settings → Dota → Copy settings to another account; the public history starts again from one commit without the real friend's names, and 0.3.2 replaces the 0.3.1 release. Not done yet: the first real in-app update (the owner's 0.3.1 to 0.3.2) and the settings copy on a real Steam account. 8 Dec, 0.3.4: setup guides with pictures of each site (Show me how, Help → Setup guides) and the studio's new logo in About, with mcvcgames.com linked directly (see DECISIONS); released as v0.3.4, its Linux files built from the same commit as the Windows installer. 9 Dec: the error box that stopped the 0.3.2 to 0.3.4 update is fixed, Restart to update shows the installer's progress and opens the new version, the loading screen has a loading bar, a breathing icon and a tip, and the app is packed in asar so an update takes about 15 seconds instead of a minute and a half (see DECISIONS; checked with a test copy updating on this PC, 322 tests pass; released in 0.3.5 on 9 Dec and installed on this PC) |
| Linux app | Built and tested on GitHub's Ubuntu machines 7 Dec 2026; on the v0.3.2 release as a test build; tried by the owner's friend on Nobara (issue #1, 8 Dec 2026); released as 0.3.3 on 8 Dec 2026, its Linux files built from the same commit as the Windows installer | AppImage and .deb for Ubuntu, Mint and Pop!_OS (owner, 7 Dec 2026), and an .rpm for Fedora and Nobara since 0.3.3 (8 Dec 2026), built and tested on GitHub's Ubuntu machines (`.github/workflows/linux.yml`). Steam, Dota, OBS (apt or Flatpak), encoders, sources, Tailscale, tray and start at login handled per system; 313 tests pass on Windows. Next: the owner's friend tries 0.3.3 (the .rpm, and the OBS fix of issue #1) from the release page; the README lists it as a test build (8 Dec 2026) until he says it works |
| 4 Overlays and OBS | Built 12-13 Dec 2026; released in 0.3.6 (13 Dec) | Alerts and chat box overlays, CamelBot's own alert sounds, OBS setup and control, moving sources; scene switching on order (now, later, back), reward effects (scene for a while, source, filter, shake, zoom) and the goal bar. Design pass done (12 Dec): new alert cards and sounds, goal bar, song card, and Starting soon / Be right back / Ending scene screens |
| 5 Games | Dropped (12 Dec 2026) | Kick's API cannot give or take channel points and the owner does not want a bot currency, so no chat games for points |
| 6 Dashboard polish | Mostly built (with the panel) | People screen (memory editor), character notes in Settings, Earnings, AI usage |
| Chat as yourself, Kick connection check, Statistics | Built 12 Dec 2026; released in 0.3.6 (13 Dec); the CamelBot account check fixed in 0.3.7 (13 Dec); a check of every alert, scene, command, reward and effect, then of the rest of the app, with their fixes; released in 0.3.8 (14 Dec) | Sending as the streamer, emote pictures, moderator badge, the notice when Kick events stop, the Statistics screen with Kick's tick and partner steps. Also the Health check (every part tested, with its repair and Fix all), a shorter Help page, the footer, renamed pages, one overlay look and a tidier OBS setup. Then giveaways, stream markers, the goal bar, scene orders, reward effects, command waits and the speed check. Waiting for a first real stream |
| Make it your own: alerts, scenes, shortcuts | Built 14 Dec 2026 (design page approved by the owner); released in 0.3.9 (14 Dec); the alerts' size and shape, and where alerts show (dragged anywhere), released in 0.3.10 (14 Dec) | Each alert's own look, picture or video, sound and tiers by amount; designs saved and shared as .streamcamels files; each scene screen's own background and parts; global shortcuts (scenes, audio, songs, alerts, stream) and pausing alerts; sources dragged into order; the camera frame around the camera; the Kick steps knowing subs are open, with Refresh. Shortcuts and design files not yet tried in the app window |
| Start and close; Discord, the whole server | Built 19 Dec 2026; released in 0.3.11 (19 Dec); voice yes, big orders, forums, Community, the join screen and the no-AI server plan released in 0.3.12 (19 Dec); the owner's MCVC Games server rebuilt with it the same day; moving a channel below another fixed in 0.3.13 (19 Dec); tester requests, games and apps, release, clip and sub thanks posts and the server's own language in 0.3.14 (19 Dec); the tester form's dropdowns in 0.3.15 (19 Dec) | Every automatic behaviour a switch (Settings → Start and close; new installs no longer start with Windows). Discord: links allowed, clean voice switching, follows the streamer unless told to stay, mods call it to voice, channels, categories, access, roles, role rights and server settings by order (rights, settings and deletes ask first). Not yet tried on the owner's server |
| ElevenLabs costs and the free voice | Built 20 Dec 2026; released in 0.3.16 (20 Dec) and installed on the owner's PC | Flash v2.5 by default (half the credits), a monthly ElevenLabs limit (30,000 characters; read-aloud and voice-change lines stop past it, points and donations go back), Discord talk with the free Piper voice on the PC (downloaded from Settings → Voice, checksums pinned). 460 tests pass; the download and the voices tried in a test copy on this PC. Not tried yet: CamelBot talking in a real Discord voice channel with it, the limit on a real stream, the Linux program |
