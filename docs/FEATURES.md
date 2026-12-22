# What StreamCamels does

The full reference: how CamelBot behaves, every chat command and what each screen of the app does. The short version
is in the [README](../README.md); every screen and setting also has a "?" in the app.

## How CamelBot behaves

- **To the streamer:** a loyal, professional royal assistant that calls you "boss" in English or "Kralım" in Turkish
  (both words are settings). Name CamelBot (or reply to it) and say what you want; it changes the title or category, times out /
  bans / unbans, creates or deletes commands and timers, runs polls, posts announcements, sets who you play Dota
  with, and remembers or forgets people. Bans, deletions, forgetting someone and timeouts over an hour wait for your
  `yes` (or `iptal`) within 60 seconds.
- **More orders:** go to another channel and say something ("camelbot falcondoto kanalına git selam ver": the
  closest channel name is used, posted as the CamelBot account; it cannot read the answers there), chat modes
  (emote-only, subs-only, followers-only up to 600 minutes, slow up to 300 seconds), clear chat, Kick predictions
  ("gamba": start with two outcomes, lock, pay out the winner or cancel), polls (Kick's own poll up to 5 minutes,
  CamelBot's chat poll for longer ones), pin / unpin a message (someone's latest, or a line CamelBot posts), delete
  someone's latest messages, and the 18+ label (only while live). Modes, clear, predictions, Kick polls, pins and the
  18+ label go through CamelBot's kick.com login (below). Raids and roles are the streamer's only.
- **Emotes:** CamelBot picks a fitting Kick emote for most replies (130 known emotes by mood, from the old bot);
  emote codes in your orders become plain names where emotes cannot show (stream title, notes).
- **Knows the channel:** for questions about the channel or the stream it reads Kick's channel data (description,
  category, tags, subscribers), the KICKs leaderboard, channel-point rewards and its own records (recent streams,
  follows, subs, gifts, KICKs, chat activity, commands, timers, rules). Kick does not give bots the follower count.
- **The royal roast:** when viewers talk about the streamer, CamelBot lightly roasts the streamer behind their back (deaths, feeding,
  item choices; never swearing or anything personal), and its game reactions tease bad moments. When the streamer asks
  what it said, it plays innocent and blames Grok, ChatGPT or Gemini.
- **Off-limits topics:** religion, politics and the government, Atatürk, the military and wars, ethnic issues,
  gender/LGBT and other culture-war debates, betting, drugs, cheats, boosting and account selling, adult content,
  personal data, medical/legal/financial advice. It deflects with a joke back to Dota, for everyone, the streamer too.
- **When:** CamelBot answers the streamer any time, but talks to everyone else only while the stream is live.
  Moderation and the `!` commands work all the time.
- **To everyone else:** snake-tongued and cocky but always answers. It talks when named (its name, `camelbot` /
  `camel bot` / `@CamelBot`, plus any extra words set in Settings → Talking, each for anyone or only the streamer,
  anywhere or only at the start), when someone replies to it, for 20 seconds of follow-up, and with a one-line welcome for first-time chatters (people who arrive together
  share one line, so a raid does not flood chat). No reply limits: anyone may ask as much as they like.
- **Language:** clean but sharp; swears back only personally at someone who swears hard at it; never family,
  religion, politics or protected traits.
- **Memory:** a few stable facts and a nickname per person. `beni unut` / `!unut` deletes everything; `!hatırla` undoes it.
- **Moderation:** slurs, hate and threats → deleted + 10-minute timeout (24 h on a repeat). Links from anyone below
  subscriber → deleted with a warning, then 1 / 10 / 60-minute timeouts. Spam (the same message 3 times in 30 s) and
  floods (7 messages in 10 s) likewise. Asking CamelBot the same thing 3 times within 15 minutes (rewordings and
  stretched letters count) → an in-character warning, then a 10-minute timeout, then a ban; these strikes count for
  24 hours, and a different question is always fine. Moderators and the streamer are never filtered. Normal Turkish
  swearing is allowed. When Kick or Discord refuses a delete or a timeout, the mod log says so instead of claiming it.
- **Lines Kick could not take:** a chat line that did not reach Kick is sent again after 2 and 8 seconds; one that never
  got there shows on the Activity list with its text.

## Chat commands

| Command | Who | What |
|---|---|---|
| `!ping`, `!komutlar` (`!yardım`) | everyone | Alive check, list of commands |
| `!zar [n] / [a b]`, `!yazıtura`, `!8ball <soru>` | everyone | Dice, coin, magic 8-ball |
| `!saat`, `!hava [şehir]`, `!uptime` | everyone | Time, weather (Open-Meteo), stream uptime |
| `!başlık [yeni]`, `!kategori [ad]` | everyone to see, mods to change | Stream title / category |
| `!unut`, `!hatırla` | everyone (the streamer: `!unut @kişi`) | Forget me / remember me again |
| `!komut ekle/sil/liste` | mods | Custom commands; responses may use `{kullanici}`, `{hedef}`, `{sayac}` |
| `!zamanlayıcı ekle <dk> <mesaj>` / `sil` / `liste` | mods | Repeating messages, only while live and after chat activity |
| `!anket soru \| a \| b`, `!anketbitir` | mods | Polls; viewers vote by typing the number |
| `!katil` (`!join`) | everyone | Enters the open giveaway (silent, once each) |
| `!cekilis <ödül>` / `cek` / `yeniden` / `iptal` (`!giveaway`) | mods | Giveaway: open, draw, draw again, cancel |
| `!isaret [not]` (`!mark`) | mods | Marks this moment of the stream (and a chapter in the recording) |
| `!yasak ekle/tehdit/sil <ifade>`, `!yasak sayı` | mods | Banned phrases |
| `!durum` | mods | AI model, today's spend, live status |
| `!rank [hesap/arkadaş]` (`!mmr`, `!medal`) | everyone | Rank of the Dota account in use (OpenDota), with this stream's W/L; or a named account or friend |
| `!wl` (`!skor`) | everyone | Wins and losses this stream (or today), per account |
| `!sonmaç` (`!lastgame`, `!lg`) | everyone | Last game: hero, K/D/A, result, length, Dotabuff link |
| `!parti` (`!party`, `!kiminle`) | everyone | Which account and who the streamer is playing with, e.g. "FALCON (Barış) ile" |
| `!hesap` (`!dotabuff`) | everyone | The Dota account in use, with its Dotabuff link |

Commands ignore case and Turkish diacritics (`!YARDIM` = `!yardım` = `!yardim`). The streamer is never hit by cooldowns.
Each built-in command's wait between uses can be changed on Commands; the streamer's own commands wait 5 s by
default (changeable per command), so a burst of the same command gets one answer.
Each command also answers to its English name (`!saat` = `!time`); chat and the panel show the chat language's name.

## Dota

- **Which account:** Dota itself tells CamelBot which account is logged in (Game State Integration: Settings → Dota
  → Connect Dota writes `gamestate_integration_camelbot.cfg` into Dota's `cfg` folder; Dota also needs the launch
  option `-gamestateintegration`). When Dota is closed, the last account seen is used.
- **Rank, W/L, last game:** OpenDota (free, no key; each account needs "Expose Public Match Data" on in Dota). Games
  CamelBot watched finish are stored at once (`dota_matches`), so `!wl` and `!sonmaç` don't wait for OpenDota.
  Exact MMR is not available anywhere; `!rank` shows the medal (and leaderboard place for Immortal).
- **Party:** friends are listed in Settings → Dota as NAME (nickname). The streamer can say "camelbot falconla
  oynuyorum" (or pick in the panel); with a Steam Web API key (`STEAM_API_KEY`) CamelBot also checks every minute
  which friends are in Dota and, if Steam shows the match, who is on the streamer's team. Dota's own live data only
  describes the streamer, so this is the only live source for the party.
- **Reactions in chat:** deaths, kill streaks, multi-kills, Roshan and the result, in character, only while live
  (switchable). "Mix" (default): Claude writes the big moments (about $0.004 each), free written lines for the rest;
  small moments at most once a minute. After a reconnect or a silence the score is taken as it is, without reactions.
- **Copy settings to another account:** Settings → Dota → Save keeps the Dota settings of the account Steam is signed
  in to (hotkeys, options and chat wheel, hero grids, hero builds and facets; not video). Sign in to the other account
  in Steam, keep Dota closed and press Apply; Undo puts that account's own settings back, also after several Applies. One set is saved per PC.

## Stream extras

- **Giveaways:** started from Commands, chat (`!cekilis`) or an order, drawn by hand or after N minutes. Viewers
  enter with `!katil`; subs can get 2–5× the chance and today's winners (12 h) are left out unless nobody else
  entered; anyone banned or timed out cannot win; Draw again picks someone else, also after a restart (12 h). Kick does not let apps give channel points, so the prize is what the
  streamer names. Recent winners show on Commands.
- **Stream markers:** Mark moment on the Stream screen, `!isaret` (mods) or "camelbot şunu işaretle". Saved with the
  time into the stream; while OBS records it is also a chapter in the recording (Hybrid MP4). Stats → Markers lists
  them with Copy as video chapters (YouTube's format) and remove.
- **Goal bar:** a bar on stream (`/overlay/goal.html`, 640×150; a 96 px box gets the one-line bar) for new
  followers, subs (own and gifted), KICKs, donations, Kick's active subs or a hand-set number, counted from each
  stream's start or from when it was set. It shows the count in big numbers, who helped last and how many are left,
  and flashes once when it fills. CamelBot says it in chat once when the goal is reached (can be switched off;
  tried again every minute when chat did not take it). Kick
  gives apps no follower total, so a follower goal counts new follows.
- **Scene screens:** full-screen pages for three OBS scenes (`/overlay/scene.html?s=starting|brb|ending`). Starting
  soon: a countdown, the stream title and game, the latest follower and sub, the goal and chat. Be right back: "Back
  in" with a countdown, your own line, the song playing (or the latest follower), how long you have been live and
  chat. Ending: thanks, the next stream, this stream's new followers, subs (new and gifted), top gifter and the day's
  supporters. A countdown starts when its scene comes on air (OBS tells the page) or from the panel. "Make the scene
  in OBS" builds each scene with its page at the bottom, filling the canvas. When the Starting soon or Be right back
  countdown ends, StreamCamels can switch OBS to a scene the streamer picks, after the page's short outro; it is off
  until a scene is chosen.
  Each screen has its own music while its scene is on air (StreamCamels' own loops: lo-fi, rain ambient, film
  strings), looping until the scene goes off air; songs wait meanwhile (the one playing pauses and goes on after) and it fades out before a scene switch; on/off per screen, one volume, and the
  streamer's own file or one made with ElevenLabs. New scene sources send it through OBS ("Control audio via OBS").
- **Designs:** every overlay page (alerts, chat box, song card, goal bar, scene screens, camera frame) is drawn in the
  design in use: its colours, fonts (nine bundled: Inter, Space Grotesk, JetBrains Mono, Montserrat, Poppins, Rubik,
  Bebas Neue, Barlow, Barlow Semi Condensed), corners and outline, where alerts appear (seven places), their size and
  how they come in and leave (drop, pop, slide, fade, slam, shutter, slice, drop and clank, stamp, build), label, icon
  and count-up on or off, and its own words in place of the chat-language ones. StreamCamels' own design is the
  default; the streamer copies it to make as many of their own as they like (up to 30) and picks one. While editing,
  the previews show the design before it is saved.
- **Camera frame:** `/overlay/camera.html`, a frame with accent corners the camera shows through, alone or with a
  strip under it that shows, in turn, what the streamer switches on: the song playing (alone while one plays, if
  wanted), the latest follower and sub, the goal, the channel, or a line of their own. "Put it over my camera" adds
  it over the camera in the current OBS scene, in the camera's size with room for the strip.
- **Scene switching on order:** "camelbot mola sahnesine geç" (closest scene name), "5 dakika sonra" (up to 3 hours,
  one waiting switch, cancelable), "sahneyi geri al" (the scene before).
- **Reward effects:** a streamer's own channel-point reward can switch to a scene for a while, show or hide a source,
  turn a filter on or off, or shake or zoom a source (it always undoes itself, in the scene collection it ran in);
  effects play one at a time, and a scene the streamer orders during a viewer's scene effect stays on air. When OBS
  is closed the redemption is refunded and chat is told.

- **Thanks in chat:** follows, subs, gifted subs and KICKs are thanked in character. A burst (a follow wave, a gift
  bomb) gets one line naming everyone. Settings → Thanks and recap: off, ready lines (free), mix (Claude writes the
  thanks for subs, gifts and KICKs, ready lines welcome followers; the default) or all Claude; a ready line is used
  whenever no AI answers.
- **Stream recap:** when Kick says the stream ended, CamelBot posts the numbers (length, peak viewers, follows, subs,
  gifts, KICKs, Dota record, chat activity, most active chatters) with a goodbye, and keeps every recap
  (Overview → Last stream).
- **`!top`:** Kick's KICKs leaderboard (this week, `!top ay`, `!top tüm`).
- **Song requests:** `!sr` + a song name or YouTube link. Each request is checked: it must exist, be allowed to play
  outside YouTube, not be live or age-restricted, fit the length limit, pass a troll-word list and (optionally)
  Claude; a link that is not one YouTube video (a playlist, Spotify, a clip) gets its own answer. Channel points are
  taken once the song is past 0:00; one that stands still for 40 s (5 minutes after two in a row never started) is
  skipped, and refunded if it never played. The queue lives in the database; the player is a page in OBS (`/overlay/songs.html`, Songs → Add to OBS)
  that plays it and shows a now-playing card. The Songs screen shows what plays, the queue with who asked, history
  and volume, with pause / skip / reorder / play now / remove. `!sıra`, `!çalan`, `!şarkımısil` for everyone; `!atla`,
  `!duraklat`, `!devam`, `!ses` for mods; the streamer can order it in words. YouTube links in `!sr` are not punished as
  links while requests are on. YouTube is read without a key (its public search and video pages).
- **Channel points** (its own screen): every reward on the channel with this stream's count, CamelBot's own made,
  edited (title, cost, description, colour, pause), and deleted there, and a feed of every redemption, other apps'
  too. Built-in rewards (all off until switched on): "Deveye sor" (CamelBot answers a paid question), "Kral'a hero
  seç" (hero vote, `!oylar`), "Şarkı iste" (a song request for points: accepted when it plays, refunded if it never
  does), "CamelBot okusun" (reads the message aloud with an ElevenLabs voice through the alerts page) and "CamelBot'un
  sesini değiştir". The streamer's own rewards either wait for them (Done / Give points back) or have CamelBot say a line.
  CamelBot creates them on Kick and accepts or refunds each redemption; Kick lets only the app that made a reward
  change it or settle its redemptions.
- **ElevenLabs costs:** every line uses Flash v2.5 by default (half the credits of Multilingual v2; Settings →
  Voice → Speech model). Settings → Voice → ElevenLabs a month (30,000 characters by default) caps what CamelBot
  reads aloud on its own: read-aloud for points and donations, voice-change lines, Discord talk when set to ElevenLabs.
  Past it those stop until next month (points back, donations failed with Retry, one Activity entry); the streamer's
  own presses on the Bot Voice screen are counted but never stopped.
- **CamelBot's voice:** its own ElevenLabs voice plus a menu of voices (designed on the Bot Voice screen: describe it,
  hear 3 samples, keep one). Viewers switch it with the "CamelBot'un sesini değiştir" reward, KICKs or a
  donation whose message has `!sesdeğiştir <voice>`, or one `!sesdeğiştir` after subscribing or gifting. A switch holds 5 minutes
  (paid switches wait their turn), each change is said aloud in the new voice, and it goes back to CamelBot's own voice
  when the stream ends. The streamer and mods switch it any time; the streamer skips what it is reading with `!stop tts` or
  the Bot Voice screen. Read-aloud text is checked against a separate read-aloud word list (Mod page), so chat swearing
  stays allowed but is never read aloud.
- **Donations** (its own screen): BynoGame (listens like its OBS alert page, key read from the OBS source or a
  pasted alert link; Change link swaps it in CamelBot and in OBS; "Hide it in OBS" hides and stops BynoGame's own alert
  so viewers see and hear CamelBot's alert only),
  Streamlabs (Socket API token) and StreamElements (JWT token), any or all at once, plus KICKs from Kick. Each donation
  is counted once in the streamer's currency (Settings → Character: dollars by default, or any of the European Central
  Bank's 30 currencies, converted at its daily rate), shown with CamelBot's own donation alert
  (bigger from a set amount) and thanked. Rules give rewards only when the message carries the command and the amount
  reaches the rule's price (in that currency) or KICKs price: `!sesdeğiştir <voice>` switches the voice, `!sr <song>` requests a song,
  `!efekt <sound>` plays a sound, `!video <video>` plays a video, a YouTube link in the message is shared (it waits
  for the streamer's OK), and reading the message aloud needs no command (a shared link is not read). Every reward is tracked (done, waiting its turn, could not be done) with
  Retry and Handled, and one still waiting when CamelBot stops shows as needing the streamer after the restart. Test
  donation plays like a real one with the typed amount and message (alert, read aloud, `!efekt` sound), without
  thanking or counting; a voice switch or song only shows what would happen.
- **Sounds** (its own screen): CamelBot's own sound board. The streamer adds short clips (mp3, wav or ogg, up to 10 s)
  and names them; viewers play one on stream with the "Ses çal" channel-point reward, KICKs or a donation with
  `!efekt <name>` in the message, a new sub's one free `!efekt`, or `!efekt` for everyone when the streamer opens it. The streamer
  and mods can always use `!efekt`; `!efektler` lists them. Sounds play one after another through the alerts page in
  OBS, which reports when each starts and ends: a paid play counts once it starts, and one taken out or that could not
  play gives the points back (or waits under Needs you on Donations). Free plays have cooldowns (60 s per viewer, 20 s
  per sound) and a line limit; paid plays never wait those out. "Fix it in OBS" reloads the alerts page, adds it, or
  puts its link back when something else was pasted into it. Blerp sits on the same screen: CamelBot lists Blerp's
  browser sources in OBS (sound page, full-screen video page, any other), changes their links or adds a new one
  (from the link copied in Blerp's dashboard), and shows the plays of the Kick rewards the streamer marks as Blerp's;
  Beets plays, Blerp's line and its sound board stay on blerp.com (Blerp has no API).
- **Videos** (its own screen): CamelBot's own short videos (mp4 or webm, up to 15 s and 40 MB), played on stream by
  name the same ways as the sounds: the "Video oynat" reward, KICKs or a donation with `!video <name>`, a new sub's
  free `!video` (off by default) or `!video` for everyone; the streamer and mods always; `!videolar` lists them. Sounds
  and videos share one line, so only one plays at a time. A video fills the screen at its own volume; a clip of
  another shape keeps its shape with the stream around it, and alerts still show on top.
- **Media share:** viewers send a YouTube link with the "Video paylaş" reward or in a KICKs or donation message that
  meets the share price (both off by default). CamelBot checks it (YouTube knows it, its owner lets it play outside
  YouTube, not live, not age-restricted, no banned word in the title) and it waits under "Waiting for you" on the
  Videos screen with a preview. Approve puts it in the line: it plays in its own shape for at most 60 s (a setting)
  from where the link starts, with the song paused meanwhile. Reject gives channel points back; KICKs and donations
  stay thanked and are marked not played. Kick clips cannot be shared: Kick's official API has no clips.
- **Earnings** (its own screen): what the channel earned from what CamelBot saw (subs, gifted subs, KICKs, donations,
  Blerp reward plays) for this stream, the last one, 7 or 30 days or everything, with the plain counts next to an
  estimate in the streamer's currency. Subs and KICKs use rates the streamer can change (dollars, at the European Central
  Bank's rate of the day); donations count at what arrived. Kick gives no history, so it starts from when CamelBot first ran.
- **Help:** every screen, section and setting has a "?" with an explanation and examples. The Help page has the setup
  guides, how people talk to CamelBot, your orders, the chat commands and problems, with a search.
- **Footer:** under every page (in its flow, never over it): StreamCamels and its version, the licence and the
  open-source licences (each opens to read), the code on GitHub, and MCVC Games · Ahmet Kadir Zengin.
- **Setup guides:** everything set up on another site (the Kick app, the stream key, CamelBot as moderator, the
  Claude, ElevenLabs, Gemini, Groq and Steam keys, the Discord bot) step by step with pictures of each site, a button
  that opens the right page, copy buttons and a box to paste the key. Show me how opens one where it is needed (first
  start, the key rows, the stream key, the bot account, the Discord token); Help → Setup guides lists them all with
  Done and To do.

## Discord

CamelBot is a member of the streamer's Discord server (its own bot, invited as Administrator from the Discord screen).
It can be on several servers but works on one at a time, picked on the Discord screen, and is in one voice channel
there at a time (a Discord rule).

- **Talking:** anyone who says its name, mentions it or replies to it gets an answer, and can go on without the name
  for 20 s. Direct messages only from the streamer.
- **The streamer's orders from anywhere:** Discord chat, Discord voice, Kick chat or the panel, about Discord or Kick:
  "move Ahmet to my channel", "make 5 voice channels and put one person in each", "time out Mehmet for 10 minutes",
  "give Ayşe the Mod role", "delete the last 10 messages", "play the airhorn", "come to my channel". Kicking, banning,
  deleting a channel, a time-out over an hour and deleting more than 20 messages wait for "yes", and so do a
  role with moderator rights and a name that only partly matches (the question shows the real person; when several match,
  nothing is done and it asks which one). What was confirmed is done to exactly that person, channel or role (by its id).
  Only the streamer's Discord account gives orders (the bot's owner, or the one picked on the Discord screen); others are answered, not
  obeyed.
- **Moderation:** text channels follow the Kick rules and banned words, with the same strikes and mod log; edited messages too. Admins and
  mods are never touched.
- **Voice:** CamelBot joins and leaves on order or from the panel, answers out loud and hears each person
  separately, by Discord user id. Speech becomes text with Groq's Whisper (a Groq key on the Discord screen; free
  plan) or, without one, the Gemini backup key, which also
  takes over when Groq fails. Other bots are not listened to. It leaves after 3 minutes alone. It speaks with the free voice on the
  PC (Piper, downloaded from Settings → Voice; Turkish Fahrettin or Fettah, English Norman or John), so talk costs
  nothing; Settings → Voice → Discord talk can switch it to CamelBot's ElevenLabs voice (counted against the monthly
  limit, the free voice taking over past it).
- **Connection:** when Discord cannot be reached, CamelBot tries again by itself (after 5 s, then up to every 2 minutes); a
  refused token or a switched-off intent is shown and waits for the streamer.
- **Soundboard:** the server's sounds and Discord's default ones, by name.
- **Live message:** a post when the stream starts (channel, @here / @everyone / a role / nobody, your own text or
  CamelBot's), with a test button. One that fails is tried again every minute for 15 minutes while the stream is on.
- **Kick sub role:** viewers type `/link` on Discord and `!bağla <code>` (or `!link <code>`) in Kick chat; Kick subs
  get the role and lose it when the sub ends. It must be a plain role (no moderator rights, below CamelBot's). Linked
  people share one memory with their Kick self.
- **Tester requests:** a "Become a tester" button posted in any channel; a short form with two lists (the games and
  apps from the products list, and their devices: Android, iPhone or iPad, Windows, Mac, Linux) and an optional note
  goes to a staff channel with their Discord and server age and linked Kick account; the streamer or a
  moderator presses Approve (the tester role and a welcome post) or Decline (a kind direct message). When
  Discord refuses the role, the request keeps its buttons. An unanswered request may be sent again after a week. No AI.
- **Games and apps:** one list of the studio's products; each gets its post in the games or apps forum (made when
  missing, its text kept up to date when CamelBot wrote it, never deleted) and a tag in the picked tag forums.
- **Release posts:** each product's public GitHub repo is checked every 15 minutes; a new release goes to the
  releases channel with its notes, at least 10 minutes after it came out (a game's pings one role, an app's another; announcement channels pass it on to
  following servers); a pre-release is a test build, posted in the test builds forum with its product's tag, and announced
  again when it becomes a full release. A post that fails
  (Discord down, the channel gone) is tried again on the next look; what came out while posting was off is not posted. The
  releases already there when CamelBot first reads a repo are never posted, so a product's repo goes on the list (and
  is read once) before its first release; a private repo is not read until it is public.
- **Kick clips:** new clips of the channel posted every 5 minutes with their kick.com link. Kick's official API has no
  clips, so they come from kick.com's public clip list (no login); a change on Kick's site can break it. A clip whose
  post fails is tried again on the next look, and the others are not posted twice.
- **Sub thanks:** new subs, renewals and gifted subs thanked in a channel with one fixed line (no AI).
- **The server's language:** what CamelBot posts by itself (`/link`, the live message, tester, release, clip and
  thanks posts) can be in another language than the chat (English, Turkish or the chat's).

## CamelBot's kick.com login (mod tools)

Kick's official bot API has no chat modes, clear chat, predictions, polls, pins or 18+ label. For those, CamelBot uses an invisible
Chromium logged in to kick.com as the CamelBot account (which must be a moderator in the channel) and sends the same
requests Kick's own chat buttons send. Log it in once from Settings → System → Mod tools (Download the browser, then
log in yourself in the kick.com window that opens); the session is saved encrypted. Settings → System shows the login and has a "check" button. An order kick.com did not
answer is not repeated by itself (it may have worked), and the Health check says so. Kick's developer terms forbid
automating the website (risk to the CamelBot account) and Kick may change these requests; see docs/DECISIONS.md.
Playwright's Chromium lives in `data/playwright` so the background service finds it.

## Dota knowledge

CamelBot keeps its own Dota knowledge on this PC (`data/dota-kb/kb.json`) and puts only the parts a question needs
into the answer (at most about 2,500 tokens):
- **Heroes and items** (OpenDota's game data): stats and gains, every ability with values, cooldowns and mana,
  talents, Aghanim's Scepter / Shard, items with cost, parts, stats and actives; win rates this patch (all pubs,
  Divine/Immortal, pro picks and bans).
- **Patches** (Valve's official patch notes): the current big patch and the previous one with their lettered updates,
  per hero, item and for general mechanics, so it can say "buffed in 7.42, nerfed in 7.41c".
- **Map and mechanics** (Liquipedia, condensed once per patch by Claude Sonnet): runes, Roshan, Tormentors, neutral
  items and Madstones, neutral creeps, Lotus Pools, Watchers, Twin Gates, outposts, shrines, wards, courier,
  experience, gold and buyback.
- **Pro scene** (Liquipedia and OpenDota): ongoing, upcoming and recent tournaments, the facts of the
  ongoing ones, top teams with their current players.
- **Updates only when the streamer says so** (nothing automatic): Settings → Dota → "Update now", or
  "camelbot dota bilgini güncelle" in chat. An update checks for a new patch (then rebuilds heroes, items, patch
  notes and map mechanics), refreshes win rates and tournaments: a few minutes, about $0.01, or about $0.45 when there
  is a new patch (Sonnet condenses each mechanics page, ≈ $0.026 a page; tournament pages go to Haiku and only when
  they changed). "Rebuild everything" re-reads all of it (≈ 12 minutes: Liquipedia allows one page every 30 s).
- **Web search:** when its own knowledge lacks a Dota or esports answer, Claude searches the web itself (Settings →
  AI, on). Measured: about $0.10 and 10 seconds for such an answer. What it found is saved as a note (only with a
  real search behind it, never a viewer's own claim) and used next time instead of searching again (Settings → Dota lists the notes; each can be removed).

## AI

Claude with the streamer's own Anthropic API key (Settings → AI and keys, or `ANTHROPIC_API_KEY`; model `AI_MODEL`,
default `claude-opus-5-6`, about $0.004 per reply measured with 5.5 at the same price; Opus 5.5, Sonnet and Haiku are in
the list too). An Anthropic account that may not use a 5.6 model (it keeps data for less than 30 days) gets its 5.5
answers by itself. A refused or cut-off answer is counted with what it cost. No daily limit unless one is set (Settings → AI and keys, or
`AI_DAILY_BUDGET_USD`). The character prompt is cached for an hour. When Claude is out of credits, fails or declines, the free
Gemini backup answers if `GEMINI_API_KEY` is set; otherwise viewers get no AI reply and the streamer gets a short
notice. `npm run try-character [model]` sends six sample chat situations to the real model and prints the replies
and cost (about 2.5 cents with Opus).

## Panel

The StreamCamels window is CamelBot's control panel. It is served at **http://localhost:3000** on this PC only (the
server refuses other host names, and every change needs the panel's own header, so other web pages cannot use it).
Screens:
- **Overview:** stream health from Kick and OBS, model, spend, moderation, Kick link, tokens per 5 minutes, activity,
  live chat with a box to write as yourself or as CamelBot, the AI-replies switch, title and category.
- **Stream (OBS without opening OBS):** program preview (and preview in studio mode), Go live (Kick title and
  category first) / End stream, record and pause, replay buffer and Save clip, virtual camera, studio mode and
  transitions; scenes (switch, create, rename, delete, live thumbnails); sources (show/hide, lock, reorder, remove,
  add new or existing, Fit/Stretch/Center, each source's own settings such as browser URL, text, files, capture
  window or camera, filters on/off/add/remove, raw settings); full audio mixer (volume, mute, meters, monitoring,
  delay, balance); OBS setup tab: Set up OBS for Kick (measures the PC and upload, compares, makes the CamelBot
  profile), encoder, video, audio, network and bitrate on the left; the stream server and key, StreamCamels in OBS
  (the alerts page and the bitrate script, each with its repair), recording, profile, scenes and transition, and
  OBS's stats on the right. Stays in OBS: dragging sources on the canvas.
- **OBS opens by itself:** StreamCamels opens OBS (obs64.exe, minimized to the tray) once when it starts; a closed OBS
  stays closed until Open OBS (Overview's OBS tile, Stream, Settings → OBS, the tray menu). Without OBS on the PC the
  button is Download OBS.
- **AI Usage:** model and effort pickers (apply to the next reply), daily limit, Gemini backup, cache hit, spend
  per day, cost per token kind and per purpose, recent calls, this month's spend.
- **Moderation:** the rules with today's counts, the mod log (filters, search, unban / end timeout), who is timed
  out or banned now, banned words (blurred until hovered).
- **Chat:** filters (to CamelBot, CamelBot, moderation, you), search, writing and replying from your own Kick account (or as CamelBot when picked), Kick emotes as pictures, delete, 10-minute timeout,
  ban (asks first), and a private "Talk to CamelBot" box whose orders run for real (destructive ones wait for "Do it").

- **Stream → Overlays:** the on-stream alerts and chat box. Live previews (see-through, like in OBS), alert time and volume, each alert type on/off with its own sound (StreamCamels' own sounds, made with
  ElevenLabs, an uploaded mp3/wav/ogg, or one made right there with ElevenLabs from a description, with the
  streamer's own key: listen to the takes, keep one), a big-donation sound of its own, and a Test button, a Raid button (Kick does not tell bots about raids), recent
  alerts with Replay and Skip, chat-box lines and how long a line stays, and "Add alerts / Add chat box" to put them
  into the current OBS scene (or the URLs to add by hand). The designs, the goal bar, the scene screens (one preview at
  a time, countdowns, the Be right back line, the next stream, the bottom line, "Make the scene in OBS") and the camera
  frame are on the same tab. A preview loads only while it is on screen.
- **People:** everyone who chatted, with filters (regulars, new today, mods & VIPs, subs, strikes, remembered) and
  search. A person's card: role, first/last seen, messages, support (follows, subs, gifts, KICKs, rewards), timeout /
  ban / unban, what CamelBot remembers (nickname and facts, editable; Forget / Remember again), strikes (Forgive all),
  their mod record and recent messages.
- **Commands:** your own commands (add, edit, rename, remove, who may use them, use counts), timed messages (add,
  edit, pause, remove; sent only while live), CamelBot's built-in commands (switch off, change who may use them,
  search), and a chat poll (start with 2–5 options, live counts, end now).
- **Activity:** everything CamelBot did, live, by day; filter by kind, search, pause, open a line for its details,
  load older lines.
- **Settings:** talking rules, character (name, time zone, weather city, character notes), AI (model, thinking,
  daily limit, Gemini backup) and keys (each with where to get it and the steps), moderation (links, spam, flood, punishment steps, slurs), repeat questions
  (counts, similarity, steps), OBS (connection, open with the panel, password), and System (version, accounts with
  log in again and sign out, last Kick event, data folder, the channels on this PC, updates, Restart, the bot log).
  Each part saves with its own Save button and sends only what was changed, so a setting changed elsewhere meanwhile
  stays. Leaving a screen with unsaved changes asks first. The time zone is picked from a list, searched by typing a
  city. A screen that breaks says so and offers Try again and Open Settings; the menu and the other screens keep working.
- **Paused alerts** and the pause itself survive a restart (up to 12 hours) and play once, in order.

- **Songs:** now playing (pause, skip, volume), the queue (who asked, length, move up, play now, remove, clear),
  what was played, the player in OBS (open or not, Add to OBS, its address) and adding a song yourself.
- **Sounds:** what plays (skip, stop all, volume), the sound board (listen, play on stream, on/off, delete, add by
  drop), how viewers play them (paid ways with a link to their prices, subs, everyone, cooldowns), up next and played
  (Blerp plays marked BLERP), and Blerp (its pages in OBS with Change link and Reload, its Kick rewards, a link to
  blerp.com).
- **Videos:** what plays, the video library (first frame, watch it here, play on stream, on/off, delete, add by
  drop), how viewers play them, media share (on/off, longest play, prices), Waiting for you (Approve, Preview,
  Reject; first on narrow screens), and the line shared with the sounds.
- **Statistics:** average and peak viewers, chat messages, different chatters, new followers and subs for this stream,
  the last one, 7 or 30 days or everything, compared with the stretch before; one stream's viewers and chat minute by
  minute, or every stream's average and peak; the most active chatters; and Kick's own requirements for opening subs,
  the verified tick and the partner program next to what CamelBot counted, with a link to Kick's Achievements page.
- **Kick connection notice:** on every screen while Kick's events do not arrive (public address off, leading to another
  program, or a sent message that never came back), with Connect again.
- **Health check** (Settings → System, the tray icon, Overview's Kick link tile, the notice): tests every part that is
  set up (Kick sign-in, Kick's event subscriptions, the public address and a test of it from the internet, CamelBot's
  account and moderator rights, the kick.com login, OBS and the alerts page, the Claude key, Discord, the donation
  services, channel-point rewards, the database and settings) and gives each problem its repair: a button when
  StreamCamels can do it, Fix all for every one, or a link where only the streamer can (signing in, Anthropic
  billing). It also runs by itself every ten minutes; a problem found twice in a row shows a notice on every screen.
- **Earnings:** the total estimate and counts for the chosen range, the trend chart, the best hours and days, and
  the rates used for the estimate.
- **Discord:** setup (bot token, Invite CamelBot, the server, your Discord account, a warning when its role is not on
  top), voice (join where you are or any channel, leave, who is in which channel, listening, listens to everyone or
  only you, the Groq key), the live message, games and apps with release posts, tester requests, automatic posts
  (clips, sub thanks, the posts' language), talking and moderation switches, and the Kick sub role with the linked
  accounts (unlink).
- **Help:** the setup guides, talking to CamelBot, your orders, the chat commands (built-in and your own) and
  problems, with a search; at the end About (version, licence, open-source parts, MCVC Games). Every screen has the
  footer with the version and the licences at the bottom.
- **Title bar:** the app window's bar shows the StreamCamels icon, wordmark and the page you are on, with the
  system's own minimise, maximise and close buttons.
- **Loading screen:** while CamelBot starts, the window shows how far it is and tips; if it cannot start, the reason
  with Try again and Open the log.

Open screens update by themselves when chat, an order or kick.com changes their data. Narrow windows work: below
760 px tables drop their less important columns and settings stack; below 640 px the menu becomes a bar on top.

The overlays are pages CamelBot serves for OBS browser sources: `http://localhost:3000/overlay/alerts.html`
(1920×1080, also plays the read-aloud reward), `http://localhost:3000/overlay/chat.html` (480×820) and
`http://localhost:3000/overlay/songs.html` (480×380, the song player), `http://localhost:3000/overlay/goal.html`
(640×150, the goal bar), `http://localhost:3000/overlay/scene.html?s=starting`, `?s=brb`, `?s=ending` (1920×1080,
the scene screens) and `http://localhost:3000/overlay/camera.html` (the camera's size, 64 px taller for the strip).
Their on-stream text is in the chat language, unless the design in use has its own words.

Settings changed in the panel are stored in the database and apply at once; keys and the OBS password are stored
encrypted and never sent back to the panel. CamelBot connects to OBS's built-in WebSocket server (127.0.0.1:4455).
