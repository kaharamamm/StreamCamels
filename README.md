<p align="center">
  <img src="build/icon.png" width="112" height="112" alt="StreamCamels icon">
</p>

<h1 align="center">StreamCamels</h1>

<p align="center">
  A Windows and Linux app for Kick streamers with <b>CamelBot</b>, an AI chat bot that talks, moderates and runs your
  stream: OBS, alerts, song requests, Discord and Dota 2.
</p>

<p align="center">
  <a href="https://github.com/kaharamamm/StreamCamels/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/kaharamamm/StreamCamels?label=download&color=53FC18&labelColor=14171C"></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-53FC18?labelColor=14171C">
  <img alt="Linux: test build" src="https://img.shields.io/badge/Linux-test%20build-53FC18?labelColor=14171C">
  <a href="LICENSE"><img alt="Licence: MCVC Games License 1.1" src="https://img.shields.io/badge/licence-MCVC%20Games%201.1-53FC18?labelColor=14171C"></a>
</p>

![The StreamCamels dashboard: live stats, the program preview, now playing, recent events and live chat (sample data)](docs/images/panel-overview.png)

StreamCamels runs on your PC next to OBS. CamelBot joins your Kick chat with its own character: it answers viewers,
welcomes newcomers, thanks supporters, keeps chat clean and does what you tell it in plain words. The app around it
shows your stream, alerts, songs, sounds, donations and earnings in one window. It uses Kick's official API only, and
everything stays on your PC.

**[Download the latest version](https://github.com/kaharamamm/StreamCamels/releases/latest)**: the
`StreamCamels-Setup-….exe` file for Windows; for Linux, the `.deb` file (Ubuntu, Linux Mint, Pop!_OS), the `.rpm`
(Fedora, Nobara) or the `.AppImage` (other distributions). It updates itself after that.

The Linux version is a test build: it has been tried on only one Linux PC so far, so parts of it may not work. Tell us
what breaks in an [issue](https://github.com/kaharamamm/StreamCamels/issues).

<p align="center"><img src="docs/images/alerts.gif" width="720" alt="On-stream alerts: a follow, 500 KICKs and 5 gifted subs"></p>

## What it does

- **An AI chat character.** CamelBot answers chat with Claude (Opus 5.6, or a cheaper model you pick) in any language, remembers your regulars and their
  nicknames, welcomes first-time chatters and thanks follows, subs, gifts and KICKs. Ask it things about your channel,
  your stream or Dota 2.
- **Orders in your own words.** "camelbot change the title to …", "time out Ali for 10 minutes", "start a poll",
  "make a !discord command". Bans, deletions and long timeouts wait for your yes.
- **Moderation.** Slurs, hate and threats, links, spam, floods and the same question asked over and over, with
  timeouts that grow on repeats. Your banned words, a mod log, and moderators are never touched.
- **Commands, timers, polls and giveaways.** Over 40 built-in commands (`!time`, `!weather`, `!uptime`, `!top`, `!roll`, …),
  your own commands, timed messages, chat polls, Kick's own polls and predictions, and giveaways viewers enter with `!join`.
- **OBS without opening OBS.** Go live, scenes, sources, the audio mixer, recording and the replay buffer from the app.
  On-stream alerts with their own sounds, a chat box, a goal bar, a song player, a camera frame and Starting soon, Be right back and Ending screens (each with its own music while it is on air) go into OBS with one button, in StreamCamels' design or one you make yourself. Mark moments for your video
  chapters, switch scenes by asking CamelBot, and let channel-point rewards shake, zoom or switch your scenes.
- **Songs, sounds and videos.** Song requests checked before they play, your own sound board and short videos, and
  YouTube links viewers share after you approve them. Viewers pay with channel points, KICKs, donations or a sub.
- **Channel points and donations.** Make and edit Kick rewards; BynoGame, Streamlabs and StreamElements donations and
  KICKs in your own currency, read aloud in CamelBot's voice (ElevenLabs).
- **Earnings.** What each stream, day and hour brought in, and your top supporters.
- **Statistics.** Average and peak viewers, chat and chatters for every stream, and how far you are from Kick's tick and partner program.
- **Health check.** Tests every part (Kick, the public address, OBS, AI, Discord, donations, your data) and repairs what it can with one button.
- **Discord.** CamelBot on your server: it chats, moderates, talks and listens in voice, posts when you go live and
  gives your Kick subs a role. It makes and changes channels, roles and rights when you ask, and waits for your yes
  before it deletes anything or acts on someone whose name you only partly wrote. It also takes tester requests (your team approves with one button), keeps a post for
  each of your games and apps, and posts new releases, Kick clips and sub thanks by itself.
- **Dota 2.** Rank, wins and losses, last game and who you play with, reactions to your games in chat, and up-to-date
  knowledge of heroes, items, patches and the pro scene. Playing on more than one Steam account? Copy your hotkeys,
  options, chat wheel, hero grids and builds from one to the other with a button.

Every setting has a "?" with an explanation and examples. The whole list is in [docs/FEATURES.md](docs/FEATURES.md).

<p align="center">
  <img src="docs/images/panel-chat.png" width="49%" alt="Chat, with CamelBot's answers and thanks">
  <img src="docs/images/panel-commands.png" width="49%" alt="Own commands, timed messages, built-in commands and a running giveaway">
</p>
<p align="center">
  <img src="docs/images/panel-events.png" width="49%" alt="Follows, subs, gifted subs and KICKs, with Thank and Replay">
  <img src="docs/images/panel-overlays.png" width="49%" alt="Stream overlays, with a raid alert firing and the chat box preview">
</p>
<p align="center">
  <img src="docs/images/panel-discord.png" width="49%" alt="CamelBot on Discord: the server, voice, live posts, tester requests and release posts">
  <img src="docs/images/earnings.png" width="49%" alt="The Earnings screen">
</p>
<p align="center">
  <img src="docs/images/setup.png" width="21%" alt="The setup screen, step 2: your Kick app">
  <img src="docs/images/panel-phone.png" width="14%" alt="The dashboard on a phone">
</p>

All pictures use sample data.

## What you need

- **Windows 10 or 11.** Install StreamCamels for your own user; no administrator rights needed.
- **Or 64-bit Linux** (test build). Ubuntu, Linux Mint and Pop!_OS: install the .deb with
  `sudo apt install ./StreamCamels-….deb`. Fedora and Nobara: install the .rpm with
  `sudo dnf install ./StreamCamels-….rpm`. Other distributions: the AppImage, which needs FUSE 2
  (`sudo apt install libfuse2t64`, or `libfuse2` on older systems).
- **A Kick account with two-factor authentication on.** Kick shows its Developer tab only then.
- **A free [Tailscale](https://tailscale.com/download) account** (sign in with Google, Microsoft, GitHub or Apple).
- **Optional:** [OBS Studio](https://obsproject.com/) for the Stream screen and alerts, an
  [Anthropic API key](https://platform.claude.com/) for CamelBot's chat replies, an
  [ElevenLabs](https://elevenlabs.io/) key for its voice, and a Discord bot for your server.

## Setting up

The first start walks you through it, step by step, with buttons that copy each value for you. It takes about ten
minutes, once. Every step done on another site has **Show me how**: the same steps with pictures of that site. Help →
Setup guides has all of them, also for the stream key, the AI keys and the Discord bot.

1. **Webhook address.** Install Tailscale, sign in, and leave it running in the taskbar tray. Back in StreamCamels,
   press **Turn on Funnel**. The first time, Tailscale asks you to allow Funnel for your account: press **Allow
   Funnel**, allow it on Tailscale's page, then press Turn on Funnel again. Your PC now has a public address that opens
   only CamelBot's webhook door. On Linux, sign in to Tailscale by running `sudo tailscale up` in a terminal; if
   StreamCamels then shows `sudo tailscale set --operator=$USER`, run that once and press Turn on Funnel again.
2. **Your Kick app.** Kick needs an app of your own that points at your PC:
   1. On kick.com, turn on two-factor authentication (Settings → Security).
   2. Open Settings → Developer and create an app. Any name works, for example StreamCamels.
   3. Paste the **Redirect URL** StreamCamels shows (`http://localhost:3000/callback`).
   4. Turn **Enable Webhooks** on and paste the **Webhook URL** StreamCamels shows (it ends in `/webhooks/kick`).
   5. Tick every scope. StreamCamels asks only for what it uses when you sign in.
   6. Create the app, copy its **Client ID** and **Client secret** into StreamCamels and press Save.
3. **Sign in** with your Kick account. Optionally sign in a second Kick account for CamelBot, so its messages come
   from its own name instead of yours.
4. **CamelBot** (optional): its chat language, how it calls you, your Claude and ElevenLabs keys, and its voice.
5. **OBS** (optional): press Connect, or Download OBS if it is not on your PC yet.

Type `!ping` in your Kick chat. CamelBot answers.

## Questions

**Why Tailscale?** Kick delivers chat and events (follows, subs, KICKs) only to a public web address. Your PC does
not have one; Tailscale Funnel gives it one, for free, and opens only the webhook door. The rest of StreamCamels
listens on your PC alone.

**Why do I need my own Kick app?** A Kick app sends its events to one address. A shared app would need a server in
the middle that receives every streamer's chat. StreamCamels has no server: your app, your keys, your PC.

**Does my PC have to stay on?** While you stream, yes: CamelBot runs on your PC. Closing the window keeps it running
in the tray; quit it from the tray icon.

**What does it cost?** StreamCamels is free. The optional services bill you directly, on your own accounts: Claude
replies cost about $0.004 each with Claude Opus, and the app can stop at a daily limit you set. ElevenLabs uses its
own credits for what CamelBot reads aloud on stream (Flash, half price, by default, and a monthly limit you set);
it talks in Discord voice with a free voice on your PC. Without an AI key, commands, moderation, alerts and everything
else still work.

**Windows says "Windows protected your PC".** The installer is not code-signed yet. Press **More info**, then **Run
anyway**. Download StreamCamels only from this repository's
[Releases](https://github.com/kaharamamm/StreamCamels/releases).

**How do updates work?** StreamCamels checks GitHub for a new version, downloads it in the background and installs it
when you restart (Settings → System → Updates, or the tray icon). The first start of a new version keeps a copy of your
data beside it. On Linux, the .deb and the .rpm ask for your password
to install the update.

**More than one channel?** Settings → System → Channels adds another Kick channel with its own sign-in, settings,
viewers and points.

**Several Dota accounts?** With Dota closed, open Settings → Dota → Copy settings to another account and press
**Save** on the account Steam is signed in to. Sign in to your other account in Steam, then press **Apply**. Video
settings stay as they are, and **Undo** puts that account's own settings back.

**How do I remove it?** Windows Settings → Apps → StreamCamels → Uninstall. Your data stays in
`%APPDATA%\StreamCamels` until you delete that folder. On Linux, run `sudo apt remove streamcamels` (`sudo dnf remove
streamcamels` for the .rpm, or delete the AppImage); your data stays in `~/.config/StreamCamels`.

## Privacy

Everything runs on your PC; there is no StreamCamels server and no tracking. Your settings, chat history and
viewers' data stay in `%APPDATA%\StreamCamels` (`~/.config/StreamCamels` on Linux), with keys and sign-ins stored
encrypted. StreamCamels talks only to the services you use: Kick, Tailscale, and, when you set them up, Anthropic or
Google (AI replies), ElevenLabs, Discord, Groq, your donation platforms, YouTube (song requests), OpenDota, Steam,
Valve and Liquipedia (Dota 2), Open-Meteo (`!weather`), the European Central Bank (currency rates) and GitHub
(updates, and your repos' releases when you turn on release posts). Kick clip posts read kick.com's public clip list.

CamelBot's optional kick.com login (for chat modes, clear chat, predictions, Kick polls and pins, which Kick's API
does not offer) works the way Kick's own chat buttons do. Kick's developer terms do not allow automating its website,
so use it at your own risk; everything else uses the official API.

## Licence

StreamCamels is free to use, also on streams that earn money, and its code is open to read: check how it works and
that it is safe. Changing, copying, sharing or selling it needs written permission. The full text is in
[LICENSE](LICENSE) (MCVC Games License 1.1; product details in [NOTICE](NOTICE)). The open-source parts it is built with keep their own licences
([THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)).

Found a bug or have an idea? Open an [issue](https://github.com/kaharamamm/StreamCamels/issues).

StreamCamels is an independent app, not made by or connected with Kick, OBS, Discord, Valve, Anthropic or Tailscale.

## For developers

Start at [AGENTS.md](AGENTS.md): the current state, how the code fits together, the project's rules and every procedure, for a person or an AI assistant picking it up. How it is built, how to run it from source and how releases work: [docs/ENGINEERING.md](docs/ENGINEERING.md).
TypeScript on Node 24, Electron 45, React 19, SQLite, Kick's official API (OAuth 2.1 and signed webhooks). The reasons
behind each choice are in [docs/DECISIONS.md](docs/DECISIONS.md).

## Made by

**MCVC Games** ([mcvcgames.com](https://mcvcgames.com/)) · **Ahmet Kadir Zengin**
([ahmetkadirzengin.com](https://ahmetkadirzengin.com/)). The icon is Kaharamamm, the studio's
mascot.
