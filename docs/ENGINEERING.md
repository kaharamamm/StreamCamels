# StreamCamels engineering

How StreamCamels is built, run from source and released. What it does is in [FEATURES.md](FEATURES.md), the reasons
behind each choice in [DECISIONS.md](DECISIONS.md) and the phase plan in [PLAN.md](PLAN.md). The start page with the
current state and the project's rules is [AGENTS.md](../AGENTS.md).

TypeScript on Node 24, one process, built-in SQLite, official Kick API only (OAuth 2.1 and signed webhooks). The
desktop app (Windows; Linux being tested) is Electron: CamelBot runs in a utility process and the window shows the
React panel it serves.

## Tech stack

| Part | What | Why |
|---|---|---|
| Runtime | Node.js 24, TypeScript 7 | One process; `node:sqlite` built in, no native modules to compile |
| Desktop | Electron 45, electron-builder 26 (NSIS per user; AppImage, .deb and .rpm for Linux), electron-updater 6.8 | The bot runs in a utility process; the window shows the panel; updates from GitHub Releases |
| Database | SQLite (`node:sqlite`), append-only migrations | One file per channel in the data folder |
| Web servers | Fastify 5 | Private panel server on 127.0.0.1:3000, public webhook server on 127.0.0.1:3001 |
| Panel | React 19, Vite 8 | Served by the bot; also the OBS overlays |
| Live updates | Server-sent events (panel), ws 8 WebSockets (overlays) | OBS's browser allows 6 connections per address; WebSockets don't count, so any number of overlays connect |
| Kick | Official API: OAuth 2.1 (PKCE) and RSA-signed webhooks | Webhooks reach the PC through Tailscale Funnel |
| AI | Anthropic SDK (Claude Opus 5.6 by default, Opus 5.5 when an account may not use it), Gemini as a free backup | Prompt caching; per-day budget |
| Voice | ElevenLabs (Flash v2.5 by default) for read-aloud on stream; Piper 2023.11.14-2 (MIT, downloaded on request, pinned SHA-256) for Discord talk; Groq Whisper for Discord listening | ElevenLabs only for what viewers pay for, under a monthly character limit; Piper runs on the PC for free (DECISIONS 20 Dec 2026) |
| Discord | discord.js 14, @discordjs/voice | |
| OBS | obs-websocket-js 5 (OBS's built-in WebSocket) | |
| kick.com mod tools | Playwright Chromium | For what the official API lacks (see FEATURES.md) |
| Tests | Vitest 5 | `npm run check` |

## Desktop app

`npm run app:dist` builds `release/StreamCamels-Setup-<version>.exe`: a per-user Windows installer (no admin) with
the licence page and Start menu and desktop shortcuts. The app keeps its data in `%APPDATA%\StreamCamels`, runs
CamelBot in the background and lives in the taskbar tray; its first start walks through the webhook address, the
Kick app keys and signing in, then (optional) CamelBot's language, he or she, the Claude and ElevenLabs keys and its
voice, and OBS, so no `.env` is needed. The app's files are packed in `resources/app.asar` (native modules
unpacked next to it), so an install or update writes a few dozen files. While CamelBot starts, the window shows the loading screen (`desktop/loading.html`, its pictures in
`desktop/loading/`, its fonts copied from `@fontsource` to `dist/desktop/fonts` by `scripts/build-app.mjs`) with what
it is doing. The window has no system title bar: the system draws only its buttons (`titleBarOverlay` in
`desktop/main.ts`), `desktop/preload.ts` tells the pages the bar's height (`camelbotApp.titleBar`), and the panel draws
the bar (`TitleBar` in `panel/src/App.tsx`, CSS variable `--tbar`, class `has-tbar` making `#root` the scroller).
`npm run app` runs it from the repository instead (data in
`data/`). For a test copy next to a running CamelBot, set `STREAMCAMELS_HOME` to a scratch folder and `PORT` and
`PUBLIC_PORT` to spare ports; `StreamCamels.exe --quit` closes a running copy. Electron 45, electron-builder 26;
details and reasons in docs/DECISIONS.md (7 Dec 2026).

**Updates.** The installed app (0.3.1 and later) looks for new versions on this repository's GitHub Releases (public,
no token), every 6 hours and from Settings → System → Updates or the tray, downloads them in the background and
installs them on the next restart: Restart to update shows the installer's progress window (no questions,
`build/installer.nsh`) and opens the new version; quitting from the tray installs it quietly. A test copy
(`STREAMCAMELS_HOME`) never takes the PC's public address from the installed app, and never updates, so it cannot install a real release over the PC's StreamCamels.
electron-updater 6.8; the feed comes from `publish` in `package.json`.

To try a whole update without touching the PC's StreamCamels, build two versions under another name and point them
at a local folder: `npx electron-builder --win nsis --publish never -c.appId=com.mcvcgames.streamcamels.updatetest
"-c.productName=StreamCamels Update Test" -c.extraMetadata.name=streamcamels-updatetest
-c.extraMetadata.version=0.99.0 "-c.nsis.shortcutName=StreamCamels Update Test" -c.nsis.createDesktopShortcut=false
-c.directories.output=<scratch>/v0.99.0`, then the same with 0.99.1 (the other name keeps its own folder, update
cache and Start menu entry; the installer closes only programs in its own folder). Serve the 0.99.1 folder over
HTTP, install 0.99.0 with `/S`, and start it from Explorer with `STREAMCAMELS_HOME`, `PORT`, `PUBLIC_PORT`,
`CAMELBOT_OBS=off` and `STREAMCAMELS_UPDATE_URL` set. The installer opens the new version from the Start menu entry,
without those settings, so for that last step put them at the top of `dist/desktop/main.cjs` before building (as
`process.env.X ??= ...`) and build again without them afterwards. `POST /api/app/update/install` with the header
`x-camelbot: panel` presses Restart to update. Remove the copy with its uninstaller (`/S /currentuser`).

**Releasing.** Raise `version` in `package.json`, sign in to the GitHub CLI (`gh auth login`), then
`npm run app:release`: it builds the installer and makes one release with the three files the updater reads (the
installer, its `.blockmap` and `latest.yml`). Old releases are not needed: the app reads the newest one. Keeping the
previous release only makes updates smaller (the app then downloads just the changed blocks, using that release's
blockmap); without it, it downloads the whole installer.

**Linux (test build on the release page, tried on one Linux PC so far).** `npm run app:dist:linux` builds
`release/StreamCamels-<version>-x86_64.AppImage`, `StreamCamels-<version>-amd64.deb`,
`StreamCamels-<version>-x86_64.rpm` and `latest-linux.yml`; it needs Linux and `rpmbuild` (Ubuntu's `rpm` package), so `.github/workflows/linux.yml` does it on GitHub's Ubuntu machines on every push to `main`, after
`npm run check`, and keeps the files as the run's artifact for 14 days. Run the workflow by hand with `release` set
to a tag (`v0.3.3`) to add them to that release, after `npm run app:release` made it, and push nothing to `main`
until that run is done: a new push cancels it (one Linux run per branch at a time). The app keeps its data in
`~/.config/StreamCamels`. What differs per system (processes, Steam, OBS, Tailscale, start at login) is in
`src/util/platform.ts` and the modules that use it; the reasons are in DECISIONS.md (7 Dec 2026, Linux).

**Data copies.** At the first start of every new version, and before the tables change, the database is copied to
`backups/camelbot-v<schema>-<date>-<time>.db` beside it (`src/db/backup.ts`): the newest three stay, and the last one
from before the tables changed. A copy that cannot be made is logged and never stops the start. To go back: quit
StreamCamels, move `camelbot.db`, `camelbot.db-wal` and `camelbot.db-shm` away, put the copy in as `camelbot.db` and
install the version that made it.

**When something breaks.** An error nothing caught is logged as fatal, everything is closed (4 seconds at most) and the
bot's process ends with code 1 (`src/util/crash.ts`); the window then shows the reason. A window position on a screen
that is gone is ignored (`desktop/windowPlace.ts`).

**Channels.** Each Kick channel on the PC has its own sign-in, settings, viewers and points: the first channel keeps
the data folder itself, added ones live in `channels\<id>` inside it (listed in `channels.json`). One runs at a time;
Settings → System → Channels or the tray's Channel menu adds and switches them. The kick.com browser, the Dota
knowledge base, the OBS folder and the log are shared.

## Running from source

Needs Node.js 24 and Windows (Linux is being tested). The desktop app does these steps on its first-start screen;
from the repository:

1. **Kick app** (kick.com/settings/developer; Kick shows the Developer tab only with two-factor authentication on)
   - Create an app (any name).
   - Redirect URL: `http://localhost:3000/callback`
   - Scopes: tick every one.
2. **Settings**
   ```powershell
   npm install
   Copy-Item .env.example .env
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   Put that random value in `APP_SECRET`, and your Kick Client ID / new Client Secret in `.env`.
3. **Check it**
   ```powershell
   npm run check
   npm run smoke
   ```
4. **Start and log in**
   ```powershell
   npm start
   ```
   Open http://localhost:3000 and log in the **streamer account**. CamelBot works in the
   channel of whoever signs in as the streamer; `KICK_CHANNEL_SLUG` in `.env` is only used before that. Optional: log in a separate
   **CamelBot** Kick account there too, so chat messages come from that account; without it they come from the
   Kick app's own bot.
5. **Public webhook address (free, permanent)** with [Tailscale Funnel](https://tailscale.com/kb/1223/funnel):
   install Tailscale, sign in, allow Funnel for this PC, then
   ```powershell
   tailscale funnel --bg 3001
   ```
   In the Kick developer page, turn webhooks on and set the URL to
   `https://<this-pc>.<your-tailnet>.ts.net/webhooks/kick`. Only port 3001 (webhooks + health) is exposed;
   the login page on port 3000 stays on this PC.
6. Type `!ping` in your Kick chat.
7. **Discord (optional):** at https://discord.com/developers/applications make a new application, then Bot → Reset
   Token and paste the token on the panel's Discord screen. Press Invite CamelBot, pick your server, and in Server
   Settings → Roles drag CamelBot to the top. For listening, add a Groq key there too (console.groq.com/keys).
8. **Always on:** use the desktop app (above). It starts with Windows once switched on (Settings → Start and close, or
   the tray icon; off on a new install since 19 Dec 2026) and starts CamelBot again after a crash.

## Scripts

| Script | What |
|---|---|
| `npm start` | Run the bot |
| `npm run dev` | Run with auto-restart on code changes |
| `npm run check` | Type check + tests |
| `npm run smoke` | Start on spare ports, check both servers and Kick's public key, stop |
| `npm run try-character [model]` | Sample chat situations against the real model (uses Claude credits) |
| `npm run app` | Build and run the desktop app from the repository |
| `npm run app:dist` | Build the Windows installer into `release/` |
| `npm run app:release` | Build the installer and publish it as a GitHub release, where installed apps find their updates (raise `version` first) |
| `npm run notices` | Write THIRD-PARTY-NOTICES.txt (every open-source part the app ships) |
| `python scripts/make-icons.py` | Make every icon size (Kaharamamm on a black tile over a red plate) from the approved picture (Python with Pillow and NumPy) |
| `npx tsx scripts/test-models.ts [model …]` | Compares models on the real character: replies, speed, cost (about $0.26) |
| `npx tsx scripts/test-orders.ts [model:effort …] [--search]` | Times the King's orders on the real model and checks the actions (about $0.07 per setting) |

## Layout

```
src/
  index.ts            entry point (.env, logger, shutdown)
  app.ts              wires everything; chat pipeline
  config.ts           .env validation
  server.ts           private server (login, status) + public server (webhooks only)
  db/database.ts      SQLite (node:sqlite) + append-only migrations
  services.ts         what every feature gets (API, chat, memory, AI, live state…)
  kick/               OAuth, token store, API client, chat sender, webhooks, subscriptions, types, the public
                      address (tunnel.ts) and the watcher that notices when Kick's events stop (eventLink.ts)
  health/             the health check: every part tested (probes.ts), its repairs, the background run, the
                      test from outside through Tailscale's relay (reach.ts)
  stats/              the Statistics screen's numbers and Kick's verified and partner steps
  stream/             thanks for follows, subs and KICKs, the end-of-stream recap, stream markers (markers.ts)
  overlays/           what the alert, goal-bar and scene-screen pages show (alerts.ts, goal.ts, scenes.ts), the
                      overlay designs (designs.ts; a design's `look` picks the style of the alert card and the
                      other boxes, its `scene` the scene screens' room), the private design pack (designPack.ts:
                      the owner's Kaharamamm design, its card pictures and the noir room, read from
                      <shared data>/design-pack and served at /design-pack/; not in the repo or the installer)
                      and the optional scene switch (sceneSwitch.ts)
  obs/                the OBS bridge (obs.ts), setup and launching, layout math, scene orders and reward effects
                      (effects.ts), the automatic bitrate
  core/               event bus, roles, commands/plugins, Turkish text folding, live state, recent chat, viewer lookup
  ai/                 Claude + Gemini providers, router with fallback, prices and daily budget
  brain/              character prompt, when to reply, memory, the King's actions with confirmations
  i18n/               chat lines (en.ts, tr.ts written by hand), AI translation and the King's own wording
  moderation/         banned-phrase matching, link/spam detection, escalating timeouts, mod log
  discord/            the Discord bot: orders, moderation, voice (speak, listen), speech to text, account links
  voice/              CamelBot's voices and the menu, voice samples, the monthly ElevenLabs meter (meter.ts), the
                      free Piper voice (piper.ts); ElevenLabs calls are in rewards/speech.ts
  plugins/            core, fun, info, custom commands, timers, polls, giveaways, mod tools
  util/secretBox.ts   AES-256-GCM for tokens at rest
scripts/discord-server/  a whole Discord server as one plan of CamelBot's orders, run without the AI
scripts/smoke.ts      self-check
scripts/try-character.ts  sample conversations against the real model
test/                 vitest suites
```

## Security

- `.env` and `data/` are gitignored. Kick tokens are encrypted in SQLite with a key derived from `APP_SECRET`.
- Two servers, both bound to 127.0.0.1: **public** (port 3001: `/webhooks/kick`, `/health`) is the only one Funnel
  exposes; **private** (port 3000: login, status) must never be exposed, or anyone could connect their own Kick account.
- Every request to the private server must name this PC (localhost, 127.0.0.1 or [::1]), and every one that is not a GET
  needs the header `x-camelbot: panel`; both are decided on the matched route, however the address is written.
  Exceptions: `/dota/gsi` (checks its own token), `/admin/restart` (its own header value) and `/callback`, which also
  accepts the host of `KICK_REDIRECT_URI`.
- The installed app's key for the sign-ins is `app-secret.bin`, encrypted by the system. When the system can no longer
  read it, the start screen offers a new key: the old file stays as `app-secret-old-<time>.bin` and what it encrypted is
  kept in the `kv` table under `secrets.old.<time>`.
- Settings that cannot be read are copied to `kv` (`settings.unreadable.<group>.<time>`) before they are written over.
- Every webhook is checked against Kick's RSA signature (key fetched from Kick and re-fetched when it rotates)
  and de-duplicated by `Kick-Event-Message-Id`.
