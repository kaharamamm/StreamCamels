# StreamCamels: start here

The entry point for anyone picking this project up, person or AI assistant, without the chat history it was built in.
Read this page first, then follow its links. Keep it current: update **Current state** and **Next** at every release,
milestone, pause or handoff (what changed, even when unfinished), and record decisions in
[docs/DECISIONS.md](docs/DECISIONS.md), not here.

## What this is

**StreamCamels** is a desktop app (Electron; Windows, Linux as a test build) for streamers on Kick. Its chat bot is
**CamelBot**: an AI character that talks in Kick chat and on Discord (text and voice), moderates, takes the streamer's
orders in plain words, runs alerts and OBS, follows Dota 2 games and links Kick subs to a Discord role. Made by
**MCVC Games** ([mcvcgames.com](https://mcvcgames.com/)), owner Ahmet Kadir Zengin (Kick channel MCVCKaharamamm, chat
in Turkish). Public repository `kaharamamm/StreamCamels`, MCVC Games License (see [LICENSE](LICENSE) and
[NOTICE](NOTICE)). The owner runs the installed app on his own PC every day; other streamers download it from the
GitHub releases.

Names: the program is StreamCamels; the bot in chat, its voice, memory, database (`camelbot.db`), log and the panel
header `x-camelbot` are CamelBot. The streamer is "the King" inside the bot's character (`src/brain/persona.ts`, the
owner's own character; ask him before reworking it for others).

## Read in this order

| Document | What it answers |
|---|---|
| This page | Current state, how to work here, the owner's rules, procedures |
| [README.md](README.md) | The user's view: what it does, setup, privacy |
| [docs/FEATURES.md](docs/FEATURES.md) | Every feature and how it behaves (the reference) |
| [docs/ENGINEERING.md](docs/ENGINEERING.md) | Tech stack with versions and reasons, desktop app, updates, Linux, running from source, scripts, code layout, security |
| [docs/DECISIONS.md](docs/DECISIONS.md) | One dated entry per decision, newest last, with rejected options and the owner's words |
| [docs/PLAN.md](docs/PLAN.md) | The original phase plan and the status table (one row per milestone) |
| [scripts/discord-server/README.md](scripts/discord-server/README.md) | Building a whole Discord server with CamelBot without the AI |
| `panel/src/help.ts` | The in-app Help: what users are told; must match the features |

## Current state (22 December 2026)

- **Latest release:** v0.3.17 (Windows installer, and the Linux AppImage, .deb and .rpm from the same commit). The
  release notes on GitHub list what each version added. Check the newest with `gh release list --repo kaharamamm/StreamCamels`.
- **Branch:** `main` only (no feature branches; see rules). Verify the tip with `git log -1` and
  `git ls-remote origin main` before reporting; never assume.
- **Checks:** `npm run check` passes (TypeScript for server and panel, 50 test files, 590 tests on 22 Dec 2026).
- **In use:** the owner's PC runs the installed app with his Kick streamer and CamelBot accounts, OBS and Discord
  ("MCVC Games" server). The Linux build is tried by one tester (Nobara/Fedora, GitHub issue #1); the README marks it as
  a test build until he confirms it works.
- **Last work (19 Dec 2026):** Discord in depth. Links allowed in Discord, clean voice switching, CamelBot follows the
  streamer between voice channels unless told to stay, moderators can call it to voice, and it manages the whole
  server by order (channels, categories, forums, access, roles, rights, settings, Community, the join screen); deletes,
  rights and settings wait for the streamer's yes (3 minutes; a short spoken yes counts). A server plan runner builds a
  whole server without the AI; the owner's MCVC Games server was rebuilt with it on 19 Dec 2026 (41 channels, 8
  categories, Community and the join screen on, live message to live-now pinging Stream Pings). The owner looked at it
  the same day: his own voice channel "👑・The Throne" and "👑・throne-chat" (own category under START HERE), the stream category renamed,
  members' server nicknames cleared. Then tester requests with Approve and Decline, the games-and-apps list with
  release posts, Kick clip posts, sub thanks and the server's own language (0.3.14).
- **20 Dec 2026, released in 0.3.16:** ElevenLabs only for what viewers pay for. Flash v2.5 by default, a monthly
  ElevenLabs limit (Settings → Voice, 30,000 characters), and Discord talk with a free voice on the PC (Piper,
  `src/voice/piper.ts`, downloaded on a button press with pinned checksums). See docs/DECISIONS.md (20 Dec 2026).
- **21 Dec 2026, released in 0.3.17 and installed on the owner's PC:** nothing counts as done before it worked. Failed posts, roles, timeouts and chat lines
  are tried again or reported, and never doubled (`test/failedPosts.test.ts`, docs/DECISIONS.md 21 Dec 2026). New code
  that remembers "done" writes it after the work succeeded, or undoes it when the work fails.
- **22 Dec 2026, on main, not released:** the whole app read for bugs and all of them fixed, plus a data copy at every
  update, Opus 5.6 as the default model (Sonnet 5.6 in the list), and Electron 45.8.2 (docs/DECISIONS.md, 22 Dec 2026).
- **Not yet tried live:** a real stream's thanks and recap, reward redemptions by a viewer, the bitrate script while
  live, shortcuts and design files in the app window (see the status table in docs/PLAN.md for each).

## Next

0. Release the fixes of 22 Dec 2026 when the owner says so (his app still runs 0.3.17), then watch the first real use:
   Discord orders with a partial name, a release post after 10 minutes, songs in OBS, and CamelBot's character on Opus 5.6 (never compared with 5.5;
   `npx tsx scripts/test-models.ts claude-opus-5-5 claude-opus-5-6` does it, on Claude credits).
1. MCVC Games Discord server: the owner looks at it in Discord; change what he wants by order (or in
   `scripts/discord-server/spec.py` for a rebuild). Only the owner has MCVC Team; nobody has Tester (his own test request on 19 Dec 2026 was approved, then undone).
   Not tried yet: a new member's join screen, the live message on a real stream, `/link` giving Kick Sub, a real
   clip or sub thanks post (set up and checked by tests only). Tried live on 19 Dec 2026: a release post (StreamCamels
   v0.3.15 in devlog) and a tester request (the owner's own: dropdown form, Approve, role and welcome).
2. ElevenLabs costs and the free voice (0.3.16): the owner downloaded all four free voices in his app on 20 Dec 2026
   (each speaks there in 1.6 to 2.6 s; picks Fahrettin and Norman). Not tried yet: CamelBot talking with it in a real
   Discord voice call, and the monthly limit on a real stream.
3. The voice-order fixes of 0.3.12 (spoken yes, 3 minutes, short spoken question) are not yet tried by voice.
4. Linux: wait for the tester's report on issue #1; fix on main; drop the README's test-build line after his OK.
5. Open owner to-dos are in docs/PLAN.md ("Owner actions").

## How the code fits together

The full folder map is in [docs/ENGINEERING.md](docs/ENGINEERING.md#layout). The paths a change most often touches:

| Flow | Where |
|---|---|
| Start, wiring, the chat pipeline | `src/index.ts` → `src/app.ts` (`CamelBot`) |
| Settings (one zod schema, groups, defaults) | `src/settings/settings.ts`; the panel changes them with `PATCH /api/settings/:group`, which merges top-level keys only: send a nested object (such as `discord.notify`) whole, or its other fields go back to their defaults |
| The panel's server API | `src/panel/*.ts`, registered in `src/panel/api.ts`. Every non-GET request needs the header `x-camelbot: panel` |
| Panel screens and Help | `panel/src/screens/*.tsx`, `panel/src/help.ts`, built by `npm run panel:build` into `panel-dist/` |
| The AI | `src/ai/router.ts` (Claude first, Gemini when Claude fails), `src/ai/claude.ts`, prices and budget |
| The character and the order list the AI reads | `src/brain/persona.ts` (`ACTION_TYPES`, each order's options) |
| Conversations (Kick chat, Discord text and voice) | `src/brain/brain.ts` (`Brain.converse`) |
| Orders: check, confirm, run | `src/brain/actions.ts` (`ActionExecutor`: precheck, pending yes with `YES_WORDS`/`NO_WORDS`, `describe`) |
| Discord | `src/discord/discord.ts` (`DiscordBot`: `check`, `run`, `runPlan`, `layout`, `context`, voice following, /link), `src/discord/voice.ts` (join, switch, speak, listen) |
| Chat lines in Turkish and English | `src/i18n/en.ts`, `src/i18n/tr.ts` (written by hand; other languages translated once by the AI) |
| Overlays, alerts, OBS | `src/overlays/`, `src/obs/`, overlay pages in `panel/src/overlay/` |
| Desktop app | `desktop/main.ts` (window, tray, updates, single instance), `desktop/preload.ts`, `scripts/build-app.mjs` |
| Tests | `test/*.test.ts` (Vitest); Discord ones use `fakeServer()` in `test/discord.test.ts` |

## Build, run, test

Node.js 24 (24.21 used), Windows; Linux builds run on GitHub (`.github/workflows/linux.yml`).

```powershell
npm install
npm run check          # types (server and panel) and every test
npx tsc --noEmit       # server types only
npx tsc -p panel/tsconfig.json --noEmit
npx vitest run test/discord.test.ts
npm run panel:build    # after panel changes
npm run app            # the desktop app from the repository (data in data/)
```

A busy PC can make Vitest hit its 5-second limit in random tests: rerun with `--testTimeout 60000` before suspecting
the code. Running from source with your own Kick app is in [docs/ENGINEERING.md](docs/ENGINEERING.md#running-from-source).

## The owner's rules for this project

These are standing decisions from the owner (dates in docs/DECISIONS.md and the private notes). Follow them unless he
says otherwise.

**Repository**
- One branch, `main`. Commit finished, tested work straight to it and push (the owner's standing yes). Releases,
  force-push and history rewrites only when he asks for that specific action.
- Commits use the owner's identity only (`kaharamamm`, GitHub no-reply e-mail). No AI credit anywhere: no
  Co-Authored-By lines, no "generated with", no AI in contributor lists. AI tools' own folders (such as `.claude/`)
  stay out of the repository.
- No secrets, tokens, keys, stream keys, real account ids, real friends' names or the owner's private art in the
  repository or in pictures. Examples use made-up names (a friend FALCON (Barış), Steam id 123456789, accounts MAIN
  98765432 / SMURF 87654321).
- Formatting: there is no Prettier config and lines are long (150-250). Never run plain `prettier --write` on an
  existing file (it rewraps at 80 columns); a new file may use `npx prettier --print-width 200 --object-wrap collapse --write <file>`.
  Edit scripts open files as UTF-8 and keep their line endings.

**Every feature**
- Help (`panel/src/help.ts`) is updated in the same change as the feature.
- Any setup step a user would do by hand (an OBS setting, a launch option, a browser source) gets a button that does it.
- Everything shipped (looks, alerts, sounds, scene screens) is a default the streamer can change, copy, upload or make
  their own.
- Decisions go in docs/DECISIONS.md (dated, with rejected options and why), the status row in docs/PLAN.md, the
  behaviour in docs/FEATURES.md.

**Screens and pictures**
- Screens are built for 1920x1080 and must work at 2560x1440 (the owner's screen), narrow windows and phones. After a
  screen change, show the owner pictures at 1920 and phone width (390) with made-up sample data and ask about the look
  before moving on.
- Nothing that looks machine-made or generic: no purple glow gradients, glassmorphism, emoji or clip-art icons,
  meaningless decoration. Follow the existing look (studio colours black `#0F0F0F`, off-white `#F4F2EC`, red `#E4322B`,
  Kick green `#53FC18`).
- In any screenshot, cover keys, tokens, names, server names and avatars with a solid black box over the whole line
  (never blur). No pictures of the owner's private windows (game or camera).
- The owner's own overlay design (Kaharamamm, his poses, the noir room) is private: it lives in a design pack outside the
  repository (`src/overlays/designPack.ts` reads it from the data folder) and never goes into the repository, the
  README, Help, release notes or public pictures.

**Working with the owner**
- Before adding something he suggests, check whether it already exists, is needed and is worth its cost; say so plainly.
- Ask before work only what the code and docs cannot answer; for small choices pick the sensible option and list them
  in the report. Reports: short summary first, then evidence.
- Never send messages, posts or test alerts on his Kick, Discord, OBS or GitHub without his yes; never go live.

## Safety on the owner's PC

- His installed app uses ports 3000 (panel) and 3001 (public webhooks; Tailscale Funnel points there). Only one app
  copy may run on 3000. Never run a second Electron copy, force-kill his processes or change his database
  (`%APPDATA%\StreamCamels\camelbot.db`); read a copy if needed (counts only) and delete the copy afterwards.
- A test copy runs with `STREAMCAMELS_HOME=<scratch folder>`, `PORT=3300`, `PUBLIC_PORT=3301` and `CAMELBOT_OBS=off`.
  It must never take the Funnel: after stopping one, `tailscale funnel status` must still show `http://127.0.0.1:3001`
  (a test copy once took it and CamelBot was deaf for days).
- When CamelBot stops answering on Kick, check the Funnel first, then the newest `webhook_events` row.
- Before switching OBS scenes or installing an update, check he is not live.

## Procedures

**Panel pictures.** Playwright from the repository's own install: set `PLAYWRIGHT_BROWSERS_PATH` to `data/playwright`,
open `http://127.0.0.1:3000/#/<screen>` at 1920x1080 and 390x844, `fullPage` screenshots. Always route
`**/api/obs/launch` to an empty answer (or the page may start OBS) and set `localStorage.setupSkipped = "1"`. Sample
data comes from routed API answers (`page.route`), never the real database; settings and live state arrive over the
event stream (`hello`, `settings`, `live`), changed in `page.addInitScript` by wrapping `EventSource`.

**Release** (only on the owner's word):
1. `npm run check`, read every changed file, docs updated (DECISIONS entry, PLAN row, Help).
2. Commit the work; then `npm version X --no-git-tag-version` and a commit "StreamCamels X" (package.json and the lock); push.
3. `npm run app:release` (a few minutes; builds the installer and makes release vX with the installer, its blockmap and `latest.yml`).
4. Notes: start from the previous release's body (`gh release view vPREV --json body`), change the version lines, write
   "New in X" in plain words, `gh release edit vX --notes-file <file>`.
5. Linux: `gh workflow run linux.yml --ref main -f release=vX`. **Push nothing to main until it finishes** (a push
   cancels it). Wait with `gh run watch <id> --exit-status`, then check the release lists the .AppImage, .deb, .rpm
   and `latest-linux.yml`.
6. Docs commit after that run ("released in X" in the DECISIONS entry and the PLAN row), push.
7. The owner's app, when he asks: he is not live; check the installer's sha512 against the release's `latest.yml`; run
   it with `/S`; start the app from its Start menu shortcut; `GET http://127.0.0.1:3000/api/app` shows the version; his
   private design pack is still listed by `GET /api/overlay/pack`; database row counts before and after (from copies).
8. Project-Notes (the owner's private notes repository): update `camelbot/sources.md` with research used.

**Discord server plans.** [scripts/discord-server/README.md](scripts/discord-server/README.md).

## Where private and local things live

Not in this repository, on purpose:
- The owner's private notes repository **Project-Notes** (`camelbot/sources.md` and its index row): research sources,
  local paths on his PC, the studio asset library entries, handoff details that name private things.
- The studio's shared asset library (brand files, the owner's design pack source, CamelBot's channel art), indexed by
  its own manifest.
- The app's data on each PC: `%APPDATA%\StreamCamels` (Windows), `~/.config/StreamCamels` (Linux): settings, sign-ins
  (encrypted), the database, the log `camelbot.log`, the design pack.
