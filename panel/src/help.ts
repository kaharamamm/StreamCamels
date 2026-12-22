/**
 * Every help text in the panel: the "?" buttons next to screens, sections and settings, and the Help page.
 * Kept in one place so the two never disagree. Command names follow the chat language when shown (entryInChat).
 */

export interface HelpEntry {
  title: string;
  /** Short paragraphs. */
  body: string[];
  /** [what you type or do, what happens]. */
  examples?: Array<[string, string]>;
}

/** The "?" next to each screen's title (keyed by the title shown in the header). */
export const SCREEN_HELP: Record<string, HelpEntry> = {
  Overview: {
    title: "Overview",
    body: [
      "Everything at a glance: the stream's health (viewers, bitrate, dropped frames, OBS), what OBS is sending right now with the stream's title and category under it, the song playing, today on Kick (follows, subs, KICKs, chat), CamelBot's state and the last things that happened.",
      "When OBS is closed, the OBS tile has Open OBS (minimized to the tray), or Download OBS when OBS is not on this PC. When OBS is open but its WebSocket server is off, the tile says Server off and has Find OBS.",
      "Click a tile to jump to its screen. The live chat on the right is the real Kick chat; what you write there goes out from your own account, or from CamelBot if you pick it. Hide it with Hide; bring it back with Show chat.",
      "Last stream shows the recap of your previous streams: length, peak viewers, follows, subs, gifts, KICKs, Dota record and the most active chatters.",
    ],
    examples: [["Edit (under the picture)", "Change the stream title and category on Kick without opening kick.com."]],
  },
  Stream: {
    title: "Stream",
    body: [
      "Control OBS from here: go live, record, switch scenes, mute sources, and see the stream's health. Mark moment saves this moment to find it in the video later (Stats → Markers).",
      "Move sources (above the picture) lets you drag and resize sources like in OBS; changes show on stream at once.",
      "The list of the scene's sources is OBS's order: the top one is drawn over the rest. Drag a source by its dotted handle to put it higher or lower (on a phone, hold the handle a moment first); the arrows move it one step. Esc while dragging puts it back.",
      "Overlays has the alert, chat-box and goal-bar pages to put in OBS as Browser sources, and each alert's own look: its words, motion, place, colour, picture or video, sound, and bigger tiers for bigger amounts. OBS setup has every stream setting of OBS (where it streams, encoder, video, audio, network, recording) and a check that sets OBS up for Kick by itself.",
      "Needs OBS open with its WebSocket server on. StreamCamels turns the server on itself before it opens OBS, minimized to the tray, once when it starts; if you close OBS it stays closed until you press Open OBS (here, on Overview, in Settings → OBS or in the tray icon's menu). OBS opened before StreamCamels is found too: CamelBot reads its password from OBS.",
    ],
  },
  Chat: {
    title: "Chat",
    body: [
      "The whole chat history with filters: everything, messages to CamelBot, CamelBot's own lines, moderation, or only you.",
      "What you type under the chat is sent from your own Kick account. Pick CamelBot beside the box to have it say the line word for word. Kick's emotes show as pictures.",
      "Talk to CamelBot (right side) is a private line to the bot: ask or order something without the chat seeing it. Switch on “Also post the answer in Kick chat” to make it public.",
      "Click a message to delete it, time out or ban its writer.",
    ],
    examples: [
      ["kickbot'a 10 dakika timeout at", "(in Talk to CamelBot) the timeout happens; nobody in chat sees your order."],
      ["bugün kaç kişi takip etti?", "CamelBot answers from its records, only to you."],
    ],
  },
  "AI Usage": {
    title: "AI Usage",
    body: [
      "Which Claude model answers, how hard it thinks, and what it costs: per day, per purpose and per call.",
      "The money comes from your Anthropic account (your Claude API key). The Daily spending limit (Settings → AI and keys) stops viewer replies for the day; you still get answers.",
    ],
  },
  Moderation: {
    title: "Moderation",
    body: [
      "What CamelBot does on its own (slurs, links, spam, floods, repeat questions), everything you or other mods did (also on kick.com), who is timed out or banned right now, and the banned-word list.",
      "Bans and timeouts made on kick.com show up here too. Kick sends no signal for unbans made there, so when this screen opens CamelBot compares with kick.com's ban list and marks them.",
    ],
    examples: [
      ["Unban / End", "Lifts a ban or timeout right from the log."],
      ["Banned words → add", "Any spelling of it is deleted and the writer timed out (Settings → Moderation sets how long)."],
    ],
  },
  People: {
    title: "People",
    body: [
      "Everyone who ever chatted: their role, how much they talk, what CamelBot remembers about them and their moderation record.",
      "Click someone to open their card: edit their nickname and remembered facts, see their recent messages, time them out, ban, forgive strikes or make CamelBot forget them.",
    ],
  },
  Commands: {
    title: "Commands",
    body: [
      "Your own commands (!discord and the like), timed messages, CamelBot's built-in commands (switch each on or off, choose who may use it and how long it waits between uses, or remove the ones you never use), polls and giveaways.",
      "Changes made in chat (!komut ekle…) or by an order show up here at once.",
    ],
  },
  Songs: {
    title: "Songs",
    body: [
      "Song requests: what plays now, the queue with who asked for each song, what was played, and the volume. Viewers ask in chat with !sr and a song name or YouTube link; CamelBot checks it and puts it in the queue.",
      "The music plays in OBS, in the song player (add it once with Add to OBS). Without the player open, songs wait in the queue. Requests switch on or off at the top; the rules are in Settings → Song requests.",
      "Play again on a played song puts it at the end of the queue. Background music plays a saved YouTube playlist whenever nobody has requested a song; a request cuts in right away.",
    ],
    examples: [
      ["!sr tarkan kuzu kuzu", "Found on YouTube, checked, queued: “sıraya girdi: #2, yaklaşık 4 dk sonra”."],
      ["camelbot şarkıyı geç", "Skips the playing song (also: duraklat, devam, sesi 30 yap)."],
    ],
  },
  "Health check": {
    title: "Health check",
    body: [
      "Tests every part StreamCamels uses: your Kick sign-in, whether Kick sends your chat and events, the public address (Tailscale Funnel) and whether the internet reaches it, CamelBot's account and moderator rights, OBS and its alerts page, the Claude key, Discord, the donation services, channel-point rewards, and whether your data and settings read back without damage. Only what you set up is shown.",
      "Each problem has its repair: a button when StreamCamels can do it (point the address back, ask Kick for its events again, find or open OBS, reload the alerts page, reconnect Discord or a donation service, set the rewards again), or a link to where only you can (signing in, Anthropic billing). Fix all runs every repair at once.",
      "StreamCamels also checks by itself every ten minutes; a problem seen twice in a row shows a notice on every screen. Kick's events are asked for again on their own when some are missing.",
      "Open it from that notice, Settings → System, the Kick link tile on Overview or the tray icon's menu.",
    ],
    examples: [["Public address · Point it here", "The address led to another program's port; StreamCamels takes it back and Kick's chat arrives again."]],
  },
  Statistics: {
    title: "Statistics",
    body: [
      "How your streams are doing: average and peak viewers, chat messages, how many different people chatted, new followers and subs. Pick this stream, the last one, 7 days, 30 days or everything; the arrows compare with the stream or days before.",
      "One stream shows its viewers minute by minute with the chat under it. Longer ranges show each stream's average, with its peak as a line above.",
      "Viewers are saved once a minute while you are live and StreamCamels is open. Kick gives no history, so earlier streams have no average.",
      "Markers lists the moments marked during this stream or the last one, with their time into it; Copy as video chapters turns them into YouTube chapters.",
    ],
    examples: [["30 days: average 62, ▲ 18%", "Your streams had 18% more viewers on average than in the 30 days before."]],
  },
  Earnings: {
    title: "Earnings",
    body: [
      "What the channel earned, from what CamelBot saw: subs (own and gifted), KICKs, donations from every platform and the plays of Blerp's rewards. Pick this stream, the last one, 7 days, 30 days or everything.",
      "Subs and KICKs are an estimate: your rates (in dollars) at the European Central Bank's rate of the day, shown in your currency (Settings → Character). Donations count at what arrived. Kick's own dashboard (Revenue) has what Kick really pays.",
      "CamelBot counts from the moment it runs: Kick gives no history, so streams before CamelBot, or while it was off, are not here.",
    ],
    examples: [
      ["Live, 2 h in: ≈ $85, ▲ 40% ahead of last stream at this point", "This stream earned 40% more than the last one had after 2 hours."],
      ["30 days · Best: Fridays 22:00, $33 an hour", "That hour of the week earns most per hour live."],
    ],
  },
  Sounds: {
    title: "Sounds",
    body: [
      "CamelBot's own sound board: short clips (up to 10 seconds) that viewers play on stream by name. Add an mp3, wav or ogg with Add sound or by dropping it on the list; ▶ lets you hear it here, Play on stream plays it for everyone.",
      "Viewers play them with the “Ses çal” channel-point reward, KICKs or a donation with !efekt <name> in the message, a new sub's free play, or !efekt when you open it to everyone. You and mods can always use !efekt. !efektler lists them in chat.",
      "Sounds play one after another through the alerts page in OBS. A paid play counts only once it starts; one taken out or that could not play gives the points back, or waits under Needs you on the Donations screen.",
      "Blerp plays its own sounds through its own pages in OBS. The Blerp box lists those pages (change a link or add one from here) and shows the plays of Blerp's Kick rewards; Beets plays, Blerp's line and its sound board are on blerp.com.",
      "When the player says the alerts page is not playing, Fix it in OBS reloads it, adds it to the scene, or puts its link back if something else was pasted into it.",
    ],
    examples: [
      ["Channel points “Ses çal”: davul", "davul plays on stream; the points are spent when it starts."],
      ["150 KICKs: “gg !efekt korna”", "Thanked, and korna plays (KICKs price on the Donations screen)."],
      ["!efekt davul (a viewer, Everyone off)", "CamelBot answers how they can play one."],
    ],
  },
  Videos: {
    title: "Videos",
    body: [
      "CamelBot's own short videos (up to 15 seconds) that viewers play full screen on stream by name. Add an mp4 or webm with Add video or by dropping it on the list; click a video's picture to watch it here, Play on stream plays it for everyone.",
      "Viewers play them with the “Video oynat” channel-point reward, KICKs or a donation with !video <name> in the message, a new sub's free play, or !video when you open it to everyone. You and mods can always use !video. !videolar lists them in chat.",
      "Videos play through the alerts page in OBS, in the same line as the sounds: one at a time, so a sound and a video never play over each other. A video fills the screen; a clip of another shape keeps its shape and the stream shows around it. Alerts still show on top.",
      "Media share: viewers send a YouTube link with the “Video paylaş” reward or in a KICKs gift or donation message. It waits under Waiting for you until you approve it; then it plays full screen in the same line, for at most the Longest seconds from where the link starts. Songs pause while it plays.",
      "Blerp's own video share plays through Blerp's full-screen page in OBS; set that page up on the Sounds screen (Blerp box).",
    ],
    examples: [
      ["Channel points “Video oynat”: gol", "gol sevinci plays full screen; the points are spent when it starts."],
      ["300 KICKs: “helal !video deve dansı”", "Thanked, and deve dansı plays (KICKs price on the Donations screen)."],
      ["Channel points “Video paylaş”: a YouTube link", "It waits for you; Approve plays it, Reject gives the points back."],
    ],
  },
  "Bot Voice": {
    title: "Bot Voice",
    body: [
      "CamelBot's spoken voice: the one it has now and who switched it, what it read aloud (with Skip), the voice menu, and the designer for new voices.",
      "Viewers switch it to a menu voice with channel points, KICKs, a donation or a sub; it holds a few minutes, goes back to CamelBot's own voice when the stream ends, and every change is said aloud in the new voice. You switch or reset it any time.",
    ],
    examples: [
      ["camelbot sesini kazıcı yap", "Switches at once (you never wait for the hold)."],
      ["!stop tts", "Only you: stops what it is reading and goes on with the next message."],
    ],
  },
  "Channel points": {
    title: "Channel points",
    body: [
      "Every channel-point reward on your Kick channel, with how often each was redeemed this stream, and who redeemed what (other apps' rewards too).",
      "CamelBot's own rewards are made, changed, paused and deleted here, and Kick follows at once. Rewards made on kick.com or by another app (Blerp, for one) show here too, but only that app can change them or settle their redemptions: Kick allows nothing else.",
      "New reward makes one of your own: it either waits for you (Done keeps the points, Give points back returns them) or has CamelBot say a line in chat.",
    ],
    examples: [
      ["Deveye sor: “en iyi carry kim?”", "CamelBot answers in chat, even when AI replies are off."],
      ["Kral'a hero seç: “pudge”", "One vote for Pudge; “Oylar: Pudge 3 · Invoker 1”. !oylar shows them."],
      ["Şarkı iste: “tarkan kuzu kuzu”", "Queued; the points are spent when it plays, refunded if it never does."],
      ["CamelBot okusun: “selam Kral”", "Read aloud on stream with CamelBot's voice (after you pick one)."],
    ],
  },
  Events: {
    title: "Events",
    body: [
      "Everyone who followed, subscribed, gifted subs, sent KICKs, donated or raided, with their name, amount and message, so you can see them and thank them yourself. CamelBot's own thank-you in chat happens anyway.",
      "Thank marks an event as thanked by you (press again to undo); Not thanked counts the rest. Replay plays its alert on stream again, even a kind of alert that is switched off. Skip current alert ends the one on screen.",
      "This stream, Today and 30 days pick the span; the buttons on the left pick the kind; Find a name shows one person's. Top ranks who gave the most: donations as they arrived, KICKs and gifted subs at your Earnings rates.",
      "Raids are kept when you play a raid alert from Stream → Overlays (Kick sends no raid event). Events from before this screen came are filled in once from what CamelBot had kept, already marked thanked.",
    ],
  },
  Donations: {
    title: "Donations",
    body: [
      "Every donation and KICKs gift, from every platform you connect, with what CamelBot did for each: the alert, reading the message aloud, a voice switch, a song, a sound.",
      "A paid reward is only done when the message has its command (!sesdeğiştir <voice>, !sr <song>, !efekt <sound>) and the amount reaches its price. Each one is tracked until it happens; one that could not be done waits under Needs you with Retry, so nobody pays and goes without.",
      "Test donation plays like a real one with the amount and message you type: the alert shows, the message is read aloud and !efekt plays its sound. Nothing is thanked or counted; a voice switch or song only shows what would happen.",
      "BynoGame's own Test button always sends ₺10 with BynoGame's text; that comes from BynoGame, not CamelBot. A test follows the same prices as a real donation, so it is read aloud only when ₺10 reaches the read-aloud price. Use CamelBot's Test to try your own amount and message.",
    ],
    examples: [
      ["$5 on Streamlabs: “helal kralım !sesdeğiştir kazıcı”", "Alert, thanks in chat, and the voice becomes Kazıcı (or waits its turn)."],
      ["₺150 on BynoGame: “!sr Duman Bu Akşam”", "Counted in your currency at the day's rate; queued if song requests for donations are on and it reaches their price."],
      ["500 KICKs: “gg”", "KICKs alert and thanks; nothing else asked."],
    ],
  },
  Activity: {
    title: "Activity",
    body: [
      "A log of everything CamelBot did and saw: replies, your orders, moderation, follows, subs, KICKs, rewards, timers, OBS and Dota events, errors.",
      "Click a line for its details (what was said, what it cost).",
    ],
  },
  Settings: {
    title: "Settings",
    body: ["How CamelBot behaves. Each section saves on its own: change things, then Save (or Undo). The chips at the top jump to a section."],
  },
  Help: {
    title: "Help",
    body: [
      "How to set up and use CamelBot: the setup guides, how people talk to it, your orders and the chat commands, and what to do when something does not work. Each screen and setting has its own ? too.",
      "Guides walks you through everything you set up on another site (your Kick app, stream key, AI keys, Discord bot and more), step by step with pictures of each site, and through StreamCamels' own overlay tools: your own alerts, tiers for bigger amounts, sharing a design. Done marks what is already set; To do marks what StreamCamels still needs.",
    ],
  },
};

/** The "?" next to each Settings section (keyed by section id). */
export const SECTION_HELP: Record<string, HelpEntry> = {
  talking: {
    title: "Talking",
    body: [
      "Who CamelBot answers and when. A viewer talks to CamelBot by writing one of its names (camelbot, camel bot, or the words you add), by replying to one of its messages, or by writing again within the follow-up window after it answered them.",
      "You (the streamer) always get an answer, whatever these switches say.",
    ],
    examples: [
      ["camelbot invoker nasıl oynanır?", "CamelBot answers in chat."],
      ["(reply to CamelBot's message) peki ya carry?", "Counts as talking to it, no name needed."],
    ],
  },
  character: {
    title: "Character",
    body: [
      "Who CamelBot is. The core never changes: loyal and professional to you, a cocky, sharp-tongued moderator to everyone else, and it roasts you a little behind your back (if you catch it, it blames Grok).",
      "Here you set its name, the language it chats in, how it addresses you, what it knows about you and the channel, and notes that add to the character.",
    ],
  },
  lines: {
    title: "Chat lines",
    body: [
      "Every fixed line CamelBot writes: command answers, song and sound replies, thanks, the recap, warnings, answers to your orders, the overlay words. Its AI replies are not here; they follow the character.",
      "Turkish and English are written by hand. Any other chat language is translated from English by the AI once (it needs the Claude key); until then those lines stay English. Change any line and it is yours: a new translation never overwrites it.",
      "Words in braces, like {user} or {time}, are filled in by CamelBot; keep the ones the line needs. Lines with several ways to say it have one per line, and CamelBot picks one at random.",
    ],
    examples: [
      ["Reset", "Back to the line written for the language (or, in a translated one, English until it is translated again)."],
      ["Still English", "The lines of a translated language that are not translated yet."],
    ],
  },
  ai: {
    title: "AI and keys",
    body: [
      "Claude writes CamelBot's replies. If Claude fails (no credits, outage) the free Gemini takes over, if it has a key.",
      "Show me how next to a key opens a step-by-step guide with pictures of the site where you get it, a button that opens the right page and a box to paste the key into. Paste the key yourself; it is stored encrypted on this PC and never shown again.",
      "Thinking (effort): Low is fast and cheap, Medium is more careful. Your orders use Medium by default so they are understood right.",
    ],
  },
  moderation: {
    title: "Moderation",
    body: [
      "What CamelBot removes by itself. Links from people below the allowed role, the same message again and again (spam) and too many messages too fast (flood) are deleted, with a warning or a timeout that grows with each strike. Strikes count for an hour.",
      "Slurs and threats (the Banned words list on the Moderation screen) always get a timeout.",
    ],
  },
  repeats: {
    title: "Repeat questions",
    body: [
      "Someone asking CamelBot the same thing on purpose to annoy it gets a warning, then a timeout, then a ban (you set the steps). CamelBot says each step in character. A different question is always fine.",
    ],
    examples: [["camelbot sen kimsin (5 times in a few minutes)", "1st: a warning, 2nd: 10 min timeout, 3rd: ban (with the default steps)."]],
  },
  obs: {
    title: "OBS",
    body: [
      "CamelBot controls OBS through OBS's WebSocket server. Find OBS (next to Connect to OBS) reads the port and password from OBS itself and turns the server on, even before OBS's first start. If OBS is already open with the server off, Find OBS offers Restart OBS: CamelBot closes OBS (it asks first while it records), turns the server on and opens it again. Never while you are live on Kick.",
      "Needed for the Stream screen, scene switching and the stream-health tiles.",
      "Live picture in the panel: how often the picture on Overview and Stream refreshes. OBS makes each one while you stream, so a slower setting is lighter on OBS; Only when the scene changes is the lightest.",
    ],
  },
  shortcuts: {
    title: "Shortcuts",
    body: [
      "Keys that work in every program while the StreamCamels app runs, so you can switch scenes or skip a song without leaving your game. None are set until you set them.",
      "Add shortcut, pick what it does (and the scene, audio source or source), then press the key. Esc cancels. A key your game never uses works best: F13–F24 (a mouse or keyboard's extra keys can send them), the numpad, or Ctrl or Alt with a key. A letter or number on its own is refused, since it would stop typing in every program. While StreamCamels holds a key, your game no longer gets it.",
      "What they can do: switch to a scene, back to the scene before, Be right back on and off (back to the scene before when it is on), show or hide a source in the scene on air, mute or unmute an audio source, skip or pause the songs, skip, pause or replay alerts, start or stop recording, save the replay (the replay buffer must be on in OBS) and add a stream marker.",
      "Pause alerts: new alerts wait and play in order when you press it again, or click Alerts paused at the top of any screen. Test alerts still play. A pause and its waiting alerts survive a restart; alerts older than 12 hours are dropped (they stay in Events).",
      "Each press shows in Activity. A key used twice, or one another program already holds, is marked here. If OBS has a hotkey on the same key for the same thing, remove one: both would flip it, and it would end up as it was.",
      "Shortcuts belong to the PC running StreamCamels: on a phone they are only listed. In a browser without the app they are kept and start working in the app.",
    ],
  },
  dota: {
    title: "Dota",
    body: [
      "CamelBot sees your Dota games live (Game State Integration): which account you are on, your hero, kills and deaths, Roshan and the result. It reacts in chat and answers !rank, !wl, !sonmaç and the others.",
      "Setup once: press Connect Dota, then Add the launch option (StreamCamels closes Steam, adds -gamestateintegration for every Steam account here that has Dota, and opens Steam again). Then start Dota.",
      "Add your accounts (main, smurf) and your friends with a nickname; CamelBot detects who you play with.",
      "Copy settings to another account: Save your hotkeys and options on one account, sign in to the other in Steam, press Apply.",
    ],
    examples: [
      ["!rank", "MAIN: Ancient 3 (or whichever account you are on right now)."],
      ["camelbot falconla oynuyorum", "Sets your party by hand."],
    ],
  },
  stream: {
    title: "Thanks and recap",
    body: [
      "CamelBot thanks people in chat, in character, when they follow, subscribe, gift subs or send KICKs. Several of one kind close together (a follow wave, a gift bomb) get one line that names them all.",
      "When the stream ends it posts a recap: how long, peak viewers, follows, subs, gifts, KICKs, your Dota record, chat activity and the most active chatters, with a goodbye in character. Every recap is kept on Overview → Last stream.",
    ],
    examples: [
      ["(ali and veli follow)", "“Kervan büyüyor: @ali ve @veli, hoş geldiniz.”"],
      ["(stream ends)", "“Yayın özeti: 3 sa 12 dk · zirve 48 izleyici · 12 takip · 1.200 KICKs · Dota 4G 2M …”"],
    ],
  },
  songs: {
    title: "Song requests",
    body: [
      "Viewers request songs with !sr and a name or a YouTube link. Every request is checked: it must exist and be allowed to play outside YouTube, not be a live stream or age-restricted, fit the length limit, not be on the blocked-words list (earrape, 10 hours…), and with “Claude too”, Claude also checks it is fine for the stream.",
      "A link must be to one YouTube video; for a playlist, Spotify or clip link CamelBot says so instead of guessing a song. A song that does not move for 40 seconds is skipped, and its points go back if it never played.",
      "Copyrighted music on stream can bring DMCA claims on Kick; that risk is the streamer's.",
    ],
  },
  voice: {
    title: "Voice",
    body: [
      "How viewers switch CamelBot's voice and what it costs them. Channel points: the “CamelBot'un sesini değiştir” reward (Channel points screen). KICKs and donations: at least the amounts here, with !sesdeğiştir and a menu voice in the message. Subs: a new sub or gifter may use !sesdeğiştir once within a few minutes.",
      "A switched voice holds for a while so nobody undoes it at once; paid switches that come meanwhile wait their turn (KICKs and donations cannot be refunded). You and mods switch any time.",
    ],
  },
  start: {
    title: "Start and close",
    body: [
      "{{Start with Windows starts StreamCamels and CamelBot when you sign in to Windows; it is off until you switch it on. When it starts by itself it waits in the tray, or opens its window if you pick that.|Start when I log in starts StreamCamels and CamelBot when you log in. When it starts by itself it waits in the tray, or opens its window if you pick that.}}",
      "Minimize button and Close button: hidden in the tray, StreamCamels keeps running and CamelBot stays in your chat and Discord; click the tray icon to open the window again. Quit StreamCamels makes the close button end it (while you are live it asks first).",
      "New versions: downloaded in the background and installed when you restart or quit, or, with Ask me first, StreamCamels only says one is out (under Updates in System) and downloads it when you press Download.",
      "Open OBS when StreamCamels starts opens OBS minimized to the tray each time StreamCamels starts; each channel keeps its own.",
    ],
  },
  system: {
    title: "System",
    body: [
      "What is running: StreamCamels' version, the Kick accounts it uses, when Kick last sent an event, the AI keys and CamelBot's kick.com login (for mod tools Kick's bot API lacks: chat modes, clear chat, predictions, polls, pins).",
      "Mod tools (kick.com): press Download the browser once (about 150 MB), then log in in a kick.com window and log in there yourself with CamelBot's Kick account (yours, if CamelBot has none). The window closes by itself once the login is seen. Paste a session does the same by hand.",
      "Your Kick app: the Client ID and secret of your app in Kick's developer settings, stored encrypted (Kick shows its Developer tab only with two-factor authentication on). Open setup walks through the webhook address, the app, signing in, CamelBot (chat language, he or she, the Claude and ElevenLabs keys, CamelBot's voice) and OBS again.",
      "{{Closing or minimizing the StreamCamels window keeps it running as an icon at the bottom right of the taskbar (the tray), so CamelBot stays in your chat. Click the icon to open the window again; its menu opens OBS, restarts CamelBot, turns Start with Windows and Minimize to the tray on or off, and quits. Settings → Start and close changes what closing and minimizing do. If Windows hides the icon under the ^ arrow, drag it out next to the clock.|Closing the StreamCamels window keeps it running as an icon in the tray (the top bar or panel), so CamelBot stays in your chat. The icon's menu opens the window again, opens OBS, restarts CamelBot, turns Start when I log in and Minimize to the tray on or off, and quits. Settings → Start and close changes what closing and minimizing do. No icon? Some desktops need an AppIndicator extension to show it; opening StreamCamels from your apps menu also brings the window back.}}",
      "Sign out (next to log in again): the streamer and CamelBot's account leave Kick on this PC and CamelBot waits on the setup screen. Settings, viewers and points stay; sign in again with the same Kick account to carry on.",
      "Channels: each Kick channel on this PC has its own sign-in, settings, viewers, points and sounds; one is open at a time. Add a channel starts a new one with this PC's keys (Kick app, AI, voice, OBS); Open switches (CamelBot restarts); Remove deletes a channel's data from this PC. The tray icon's Channel menu switches too.",
      "Updates: StreamCamels looks for a new version on its GitHub page (github.com/kaharamamm/StreamCamels) a little after it starts and every six hours, and downloads it in the background. Restart to update closes StreamCamels, shows the installer's progress for a few seconds and opens the new version by itself: no need to open it in between. Quitting from the tray installs it too; open StreamCamels again a little later. While you are live it asks first.",
      "Health check tests every part and repairs what it can. Restart CamelBot when something still seems stuck. Bot log shows problems.",
    ],
  },
};

/** The "?" next to each setting (keyed by the setting's label). */
export const FIELD_HELP: Record<string, HelpEntry> = {
  "Another channel": {
    title: "Another channel",
    body: [
      "For a second Kick channel on this PC (a friend's, a second account): its own sign-in, settings, viewers, points, sounds and history. This PC's keys come along (the Kick app, Claude, Gemini, ElevenLabs, Groq, Steam, the OBS password); Discord and the donation links do not, as they belong to one channel.",
      "One channel is open at a time: CamelBot restarts into the one you open. A channel's data stays tied to its streamer: signing in there with another Kick account is refused.",
    ],
  },
  "Names it answers to": {
    title: "Names it answers to",
    body: [
      "Words that make a message count as talking to CamelBot. Its own name always works. Add nicknames people use.",
      "Who: Anyone, or Only you (a word just for your orders). Where: Anywhere in the message, or only At the start (so a word that also appears in normal talk, like “bot”, does not trigger it by accident).",
    ],
    examples: [
      ["bot ne düşünüyorsun? (with “bot” at the start)", "CamelBot answers."],
      ["bu bot çok iyi (with “bot” at the start only)", "Not for CamelBot: “bot” is not at the start."],
    ],
  },
  "AI replies to viewers": {
    title: "AI replies to viewers",
    body: ["Off: CamelBot stops chatting with viewers (no AI cost). Commands, moderation, timers and your orders keep working. Same as the AI replies switch at the top of every screen."],
  },
  "Viewers get AI replies": {
    title: "When viewers get AI replies",
    body: ["While live: only during your stream (the usual choice; offline chat stays quiet and costs nothing). Always: also when you are offline. Never: only you get AI answers."],
  },
  "Welcome new chatters": {
    title: "Welcome new chatters",
    body: ["Someone's very first message in your channel gets a short, in-character welcome. Several newcomers close together get one welcome together, so chat is not flooded."],
    examples: [["(first message) selam", "“Hoş geldin @ali, Kral'ın çölüne.”"]],
  },
  "Chat commands while offline": {
    title: "Chat commands while offline",
    body: ["Whether !komutlar, !discord, !rank and the rest answer when you are not live. Off keeps the channel quiet between streams."],
  },
  "Moderation while offline": {
    title: "Moderation while offline",
    body: ["Whether CamelBot still deletes slurs, links and spam when you are not live. Leave it on unless you want an unmoderated offline chat."],
  },
  "Follow-up window": {
    title: "Follow-up window",
    body: ["After CamelBot answers someone, their next message within this many seconds counts as talking to it, so a conversation flows without repeating its name. 0 turns it off."],
    examples: [["camelbot en iyi carry kim? … (10 s later) peki offlane?", "The second message is answered too."]],
  },
  "Name in chat": {
    title: "Name in chat",
    body: ["What CamelBot calls itself. It is also always one of its wake words (a name of 5 letters or fewer only as a word of its own, so “Ada” does not wake it in “adam”). Its Kick account name does not change with this."],
  },
  "Chat language": {
    title: "Chat language",
    body: [
      "The language CamelBot chats in: its command answers, thanks, warnings and the words on the overlays. Commands answer to their name in this language and to their English one.",
      "AI replies follow the viewer: someone who writes in another language gets the answer in theirs.",
      "Turkish and English are written by hand. Another language is translated by the AI once when you save it, and every line can be changed under Chat lines.",
    ],
  },
  "CamelBot calls you": {
    title: "CamelBot calls you",
    body: ["How CamelBot's character talks about you to others: he or she. With She, its own words become “she” and “the Queen”, and the default words for you change with it (Kraliçem and Kraliçe in Turkish)."],
  },
  "How it addresses you": {
    title: "How it addresses you",
    body: ["The word CamelBot uses for you when it talks to you. Empty: the chat language's own word."],
    examples: [["Kralım", "“Hemen Kralım, başlığı değiştiriyorum.”"], ["boss", "“On it, boss, changing the title.”"]],
  },
  "How it calls you to others": {
    title: "How it calls you to others",
    body: ["How CamelBot refers to you when talking to viewers. Empty: the chat language's own word."],
    examples: [["Kral", "“Kral yine Pudge'la hook kaçırdı.”"], ["the boss", "“The boss missed another Pudge hook.”"]],
  },
  "Time zone": {
    title: "Time zone",
    body: ["Used for !saat, for what “today” means in the numbers, and for times in the panel. Type a city and pick it from the list."],
  },
  "Weather city": {
    title: "Weather city",
    body: ["The city !hava uses when nobody names one."],
    examples: [["!hava", "Weather in this city."], ["!hava London", "Weather in London."]],
  },
  "Claude model": {
    title: "Claude model",
    body: [
      "Which Claude writes the replies. Opus 5.5 gives the best character and Dota answers; it was measured as fast as the smaller models here (about 2.4 s a reply). Opus 5.6 and Sonnet 5.6 are newer and cost the same as 5.5; they were not compared with this character yet, so try one and keep the one you like.",
      "Opus 5.6 needs an Anthropic account that keeps data for 30 days (the normal setting). With a shorter one Anthropic refuses it and Gemini answers instead.",
      "Other model id… lets you type any model name Anthropic offers.",
    ],
  },
  "Thinking for chat replies": {
    title: "Thinking for chat replies",
    body: ["How long Claude thinks before answering viewers. Low is fast and cheap and fine for chat; Medium/High are slower and cost more."],
  },
  "Thinking for your orders": {
    title: "Thinking for your orders",
    body: ["How long Claude thinks when you tell CamelBot to do something (timeouts, chat modes, gamba…). Medium makes sure orders are understood right; Low was tested and also works, but is not faster."],
  },
  "Daily spending limit": {
    title: "Daily spending limit",
    body: ["A ceiling per day in dollars. When reached, viewers stop getting AI replies until tomorrow (Gemini, when set, goes on free) and Dota pages are not condensed; you still get answers, and commands and moderation keep working. Off: only your Anthropic account's own limits apply."],
  },
  "Search the web when it doesn't know": {
    title: "Search the web",
    body: ["When a Dota or esports question is not in CamelBot's own knowledge, it searches the web, answers, and keeps what it learned (Settings → Dota → Learned). Costs about $0.10 and takes about 10 s per searched answer."],
    examples: [["camelbot TI'yı kim kazandı?", "Searched once, then remembered."]],
  },
  "Gemini model (backup)": {
    title: "Gemini backup",
    body: ["The free Google model that takes over only when Claude fails. Needs a Gemini API key (below). Its answers are simpler."],
  },
  "Links allowed from": {
    title: "Links allowed from",
    body: ["Who may post links. Links from anyone below this role are deleted with a warning, then timeouts (Punishment steps)."],
  },
  Spam: {
    title: "Spam",
    body: ["The same message this many times within these seconds counts as spam: deleted, then a strike."],
  },
  Flood: {
    title: "Flood",
    body: ["Too many messages too fast from one person (any messages): deleted, then a strike."],
  },
  "Punishment steps": {
    title: "Punishment steps",
    body: ["For links, spam and floods. The 1st strike in an hour gets the first step, the 2nd the second, and so on. 0 = delete and warn only; any other number = timeout minutes. + step adds one."],
    examples: [["0 · 10 · 60", "1st: warning, 2nd: 10 min timeout, 3rd and later: 1 hour."]],
  },
  "Slurs and threats": {
    title: "Slurs and threats",
    body: ["Messages with a banned word (Moderation screen → Banned words, in any spelling) are deleted at once. First time: the first number of minutes; every time after: the second."],
  },
  "Counts as repeating after": {
    title: "Counts as repeating",
    body: ["Asking CamelBot the same thing this many times within these minutes starts the steps below."],
  },
  "How alike": {
    title: "How alike",
    body: ["Nearly the same: only the same words (typos and stretched letters ignored). Reworded too: also the same question in different words."],
  },
  Steps: {
    title: "Steps",
    body: ["What happens the 1st, 2nd, 3rd… time someone keeps repeating: Warn, Timeout (minutes) or Ban. CamelBot says it in character."],
  },
  "Steps are remembered for": {
    title: "Steps are remembered for",
    body: ["After this many hours without repeating, the person starts from step 1 again."],
  },
  "Connect to OBS": {
    title: "Connect to OBS",
    body: ["Off: CamelBot leaves OBS alone (no stream health, no scene control)."],
  },
  Address: {
    title: "OBS address",
    body: ["Where OBS's WebSocket server is: 127.0.0.1 and port 4455 when OBS runs on this PC. Find OBS fills this in from OBS's own settings."],
  },
  "Open OBS when StreamCamels starts": {
    title: "Open OBS when StreamCamels starts",
    body: [
      "When StreamCamels starts ({{with Windows|when you log in}} or from its icon), it opens OBS minimized to the tray, so OBS is ready when you are. Restarting CamelBot does not open it again.",
      "If you close OBS later, it stays closed: open it again with Open OBS.",
    ],
  },
  OBS: {
    title: "Open OBS",
    body: [
      "Opens OBS minimized to the tray (look for its icon {{near the clock|in the system tray}}) and connects to it, with OBS's WebSocket server turned on first. When OBS is not on this PC, the button is Download OBS (obsproject.com in your browser); press it again after installing.",
    ],
  },
  "Thank in chat": {
    title: "Thank in chat",
    body: [
      "Off: no thanks in chat (the on-stream alerts still play). Ready lines: free, pre-written lines. Mix: Claude writes thanks for subs, gifts and KICKs (≈ $0.004 each), ready lines welcome followers. All Claude: every thank-you written fresh.",
      "If Claude is unavailable, a ready line is used, so nobody goes unthanked.",
    ],
  },
  "Thank for": {
    title: "Thank for",
    body: ["Which events get a thank-you in chat. Follows are grouped over 20 seconds, subs over 8, gifts and KICKs over 6, so a burst becomes one line."],
  },
  "Thanks only while live": {
    title: "Thanks only while live",
    body: ["Off: also thank people who follow or subscribe while you are offline."],
  },
  "Recap when the stream ends": {
    title: "Recap when the stream ends",
    body: ["Posts the stream's numbers and a goodbye in chat when Kick says the stream ended. Off: the recap is still made and kept on Overview, just not posted."],
  },
  "Song requests": {
    title: "Song requests",
    body: ["Off: !sr answers that requests are closed. The queue and the player stay as they are; you can still add songs from the Songs screen."],
  },
  "Who can request": {
    title: "Who can request",
    body: ["The lowest role that may use !sr. You and mods always can."],
  },
  "Requests only while live": {
    title: "Requests only while live",
    body: ["Requests from chat only while you stream. You can add songs any time."],
  },
  "Longest song": {
    title: "Longest song",
    body: ["Songs longer than this are refused for viewers (you and the panel are not limited). If a search finds a long version first, CamelBot picks the first result that fits."],
  },
  "Songs per person": {
    title: "Songs per person",
    body: ["How many songs one viewer may have waiting at once. When one plays, they may ask again."],
  },
  "Queue size": {
    title: "Queue size",
    body: ["The most songs waiting at once; viewers are told the queue is full beyond it."],
  },
  "Safety check": {
    title: "Safety check",
    body: ["Basic: YouTube's own age limit plus a list of troll words (earrape, 10 hours, nsfw…). Claude too: Claude also reads the title and refuses explicit, hateful or troll songs (≈ $0.002 per request). If Claude is unavailable, the basic check still applies."],
  },
  "Show the card on stream": {
    title: "Show the card on stream",
    body: ["On: the song player shows a small card with the title and who asked (the video itself never shows). Off: the card is invisible too and only the sound reaches the stream."],
  },
  "Deveye sor": {
    title: "Deveye sor (ask the camel)",
    body: ["A viewer pays points and types a question; CamelBot answers it in chat in character, even when AI replies are off or the viewer is not live-chatting. If no AI can answer, the points are refunded. Each answer costs about $0.003."],
  },
  "Kral'a hero seç": {
    title: "Kral'a hero seç (hero vote)",
    body: ["A viewer pays points and types a hero name (nicknames and small typos work: qop, anti mage, pudg). It counts one vote; chat sees the top three. Unknown heroes are refunded. It needs the Dota knowledge: press Update now under Settings → Dota once; until then the reward stays off on Kick. Reset the vote here or say “camelbot hero oylarını sıfırla”."],
  },
  "Şarkı iste": {
    title: "Şarkı iste (song request for points)",
    body: ["Like !sr, but paid with points and open to everyone (the Song requests rules for length, queue size and safety still apply). The redemption stays pending until the song plays, then the points are spent; removed or unplayable songs are refunded."],
  },
  "CamelBot okusun": {
    title: "CamelBot okusun (read aloud)",
    body: ["A viewer pays points and writes a message; CamelBot reads it aloud on stream with its current voice, through the alerts page in OBS. Messages with a banned word (chat or read-aloud list) or a link are refused and refunded. You stop one with !stop tts or Skip on the Bot Voice screen. Needs CamelBot's own voice (Bot Voice screen)."],
  },
  "CamelBot's voice": {
    title: "CamelBot's voice",
    body: ["CamelBot's own voice and the menu are designed on the Bot Voice screen. Once it has its own voice, the read-aloud reward can go on Kick; with menu voices too, the voice-switch reward can."],
  },
  "Speech model": {
    title: "Speech model",
    body: ["ElevenLabs' model for everything CamelBot says with its ElevenLabs voice. Flash v2.5 (the default) costs half the credits per character and answers fastest; Multilingual v2 costs full price and reads Turkish, numbers and dates a little better."],
  },
  "ElevenLabs a month": {
    title: "ElevenLabs a month",
    body: [
      "How many characters CamelBot may send to ElevenLabs in a calendar month for what it reads aloud on its own: the read-aloud channel-point reward, donation read-aloud, the line a new voice says when someone switches it, and Discord talk when it uses ElevenLabs. Each character costs half a credit on Flash, one on Multilingual.",
      "Past the limit those stop until the 1st of next month: the channel points and the donation's read-aloud go back as failed (Retry on the Donations screen once you raise it), and the Activity log says so once. What you press yourself on the Bot Voice screen (samples, Try a line) is counted but never stopped. 0 = CamelBot never uses ElevenLabs on its own.",
    ],
  },
  "Discord talk": {
    title: "Discord talk",
    body: ["How CamelBot answers when someone talks to it in a Discord voice channel, and what it says when you tell it to say something there. Free voice: the voice on this PC, which costs nothing. ElevenLabs: its own designed voice, counted against the monthly limit; past the limit the free voice answers. With neither ready it writes the answer in the channel's chat."],
  },
  "Free voice": {
    title: "Free voice",
    body: ["Piper, a free open-source voice that runs on this PC (Windows and Linux). Download fetches the program and one Turkish and one English voice from their official pages, about 150 MB, checked before use. Nothing is sent anywhere when it speaks."],
  },
  "Free voice, Turkish": {
    title: "Free voice, Turkish",
    body: ["The free voice for Turkish lines (CamelBot picks the language of each line). Hear it plays a sample on this PC. A voice not downloaded yet has its own Download. All voices here are free for any use."],
  },
  "Free voice, English": {
    title: "Free voice, English",
    body: ["The free voice for English lines. Hear it plays a sample on this PC. A voice not downloaded yet has its own Download. All voices here are free for any use."],
  },
  "Longest message read aloud": {
    title: "Longest message read aloud",
    body: ["Longer messages are cut at this many characters before reading. Set it in Channel points → CamelBot okusun → Edit."],
  },
  "A switched voice holds for": {
    title: "A switched voice holds for",
    body: ["After a viewer switches the voice, it stays at least this long. Paid switches that arrive meanwhile wait in line (up to 5) and happen one after another. 0 = no protection."],
  },
  "Back to its own voice when the stream ends": {
    title: "Back to its own voice",
    body: ["When Kick says the stream ended, CamelBot quietly goes back to its own voice and the waiting switches are dropped (channel points refunded)."],
  },
  "Say each change aloud": {
    title: "Say each change aloud",
    body: ["A short line in the new voice, through the alerts page in OBS, so everyone hears the change: “Sesim artık Kazıcı. ali değiştirdi.”"],
  },
  "KICKs and donations": {
    title: "KICKs and donations",
    body: ["KICKs and donations whose message has !sesdeğiştir and a menu voice switch CamelBot's voice when they reach the voice rule's price on the Donations screen. A message that only names a voice does nothing extra."],
  },
  "A sub gives one switch": {
    title: "A sub gives one switch",
    body: ["Someone who subscribes or gifts subs may type !sesdeğiştir <name> once within these minutes. A wrong name does not use it up."],
  },
  "CamelBot'un sesini değiştir": {
    title: "CamelBot'un sesini değiştir (switch the voice)",
    body: ["A viewer pays points and types a menu voice's name. It switches at once, or waits its turn while the last switch holds (the points are spent when it happens, refunded if it is dropped). Unknown names are refunded. Needs CamelBot's own voice and at least one menu voice (Bot Voice screen)."],
  },
  "Dota in CamelBot": {
    title: "Dota in CamelBot",
    body: ["Off: no Dota commands and no game reactions. Your settings below are kept."],
  },
  "Say which account in chat": {
    title: "Say which account",
    body: ["Whether !rank and the others name the account you are on."],
    examples: [["!rank (on)", "SMURF: Legend 3"], ["!rank (off)", "Legend 3"]],
  },
  "React to the game in chat": {
    title: "Game reactions",
    body: [
      "CamelBot comments on your game in chat: kills, deaths, sprees, Roshan, wins and losses, sometimes roasting you.",
      "Free lines: ready-made lines, no cost. Mix: Claude writes the big moments (≈ $0.004 each), free lines for the rest. All Claude: every reaction written fresh (≈ $0.25–0.60 a stream).",
    ],
  },
  "Only while live": {
    title: "Only while live",
    body: ["React to games only while you are streaming, not when you play off stream."],
  },
  "Gap between small reactions": {
    title: "Gap between small reactions",
    body: ["Minimum seconds between small reactions (a death, a spree, a triple kill), so chat is not flooded. Big moments (rampage, Roshan, win/loss) always go through."],
  },
  "Dota folder": {
    title: "Dota folder",
    body: ["Where Dota is installed. Leave it on automatic unless CamelBot cannot find it; then paste the path ending in {{…\\dota 2 beta\\game\\dota|…/dota 2 beta/game/dota}}."],
  },
  "Your accounts": {
    title: "Your accounts",
    body: ["Your Dota accounts with a short name (MAIN, SMURF…). CamelBot picks the one you are logged in to automatically and uses it for !rank and the rest."],
  },
  "Copy settings": {
    title: "Copy settings to another account",
    body: [
      "Save keeps a copy of the Dota settings of the account Steam is signed in to: hotkeys, game options, the chat wheel, hero grids, hero builds and facets. Video settings belong to this PC and stay as they are.",
      "Then sign in to your other account in Steam, keep Dota closed, and press Apply. Start Dota on it to check.",
      "Apply first keeps that account's own settings: Undo puts them back, also after several Applies. One set is saved at a time; saving again replaces it.",
      "If Steam shows a Cloud conflict for Dota after Apply, choose the files on this PC.",
    ],
  },
  Friends: {
    title: "Friends",
    body: [
      "Friends with a nickname. When you queue together, CamelBot sees them in your match (and through Steam when they are in your lobby) and names them: “FALCON (Barış)”. !parti tells chat who you play with.",
      "Their Dota profile must have Expose Public Match Data on (Dota → Settings → Social), or their games stay hidden.",
    ],
  },
  "Playing with now": {
    title: "Playing with",
    body: ["Who you are playing with right now. Detected by itself; pick here or tell CamelBot in chat to set it by hand."],
    examples: [["camelbot falconla oynuyorum", "Party set to Falcon."], ["camelbot tek oynuyorum", "Party cleared."]],
  },
};

/** The "?" next to section titles on the screens (keyed by an id passed to <Help topic=…>). */
export const PANEL_HELP: Record<string, HelpEntry> = {
  events: {
    title: "Events",
    body: [
      "A green bar marks one you have not thanked yet. Thank marks it (press again to undo). Replay plays its alert on stream again, even when that kind of alert is switched off.",
      "Donations show where they came from; KICKs show how many. A sub shows its months, or new.",
    ],
  },
  recentEvents: {
    title: "Recent events",
    body: ["The latest follows, subs, gifts, KICKs, donations and raids of this stream. The round arrow plays the alert again; See all opens Events, where you mark them thanked."],
  },
  donationsFeed: {
    title: "Donations",
    body: [
      "Each donation with its platform, amount (other currencies with their value in yours), message and what CamelBot did. Green is done, amber is waiting its turn (a voice on hold, a song in the queue), orange could not be done, grey was not asked for or not allowed by the rules.",
      "Retry tries a failed one again. Handled marks one you took care of yourself (you played the song by hand, say), so it leaves Needs you.",
      "TEST rows came from a Test button. Reading aloud and sounds really play; a voice switch or song only shows what would happen.",
    ],
  },
  donationRules: {
    title: "Rewards for donations",
    body: [
      "What a donation or KICKs gift gets, and from how much. Each rule has its own price in your currency (any currency counts by its value in yours) and a KICKs price. Off means the command is ignored and the donation is only thanked.",
      "Voice, song and sound need their command in the message; reading aloud needs none. A message is never read when it has a link or a banned word.",
      "On the alert and in the thanks, links are taken out and a message with a slur or a threat (Moderation → Banned words) is left out; this screen keeps it as it was sent. The same goes for what viewers write with a reward.",
    ],
    examples: [
      ["$1 rule, $2 donation: “!sesdeğiştir spiker”", "The voice switches."],
      ["$1 rule, $0.50 donation: “!sesdeğiştir spiker”", "Thanked; the voice stays (Voice: under $1)."],
    ],
  },
  discordSetup: {
    title: "Discord setup",
    body: [
      "CamelBot has its own Discord bot. In the Discord Developer Portal make a New Application called CamelBot, open Bot, press Reset Token and paste the token here (stored encrypted); Show me how walks you through it with pictures. CamelBot turns on the two switches it needs (Server Members and Message Content) itself; if Discord does not let it, the line above says where to click.",
      "Invite CamelBot gives it Administrator on your server, so it can do anything you order. Your Discord account is the one that made the bot (or the server's owner); only that account gives orders. Change it here if that is wrong.",
      "Drag CamelBot's role high in Server Settings → Roles: it cannot kick, ban, time out or rename people whose role is at or above its own. Your own role may stay above it. The screen names anyone it cannot act on.",
      "Add to a server puts CamelBot on another server too. It works on one server at a time, the one picked here, and stays idle on the others. Each server keeps its own live channel and sub role for when you pick it again.",
    ],
  },
  discordVoice: {
    title: "Voice",
    body: [
      "Join puts CamelBot in a voice channel (where you are, or the one you pick); you can also tell it from anywhere: “camelbot come to my channel”. When it joins it writes in the channel's chat that it listens (once an hour per channel).",
      "When you move to another voice channel it follows you, if it was with you. Tell it “camelbot stay here” before you move and it stays; sending it somewhere or Join makes it follow you again. It never follows you into the AFK channel or a stage.",
      "Your Discord moderators (people who can manage messages or time members out) can call it to their own voice channel, send it to another one or send it away: “camelbot come to my channel”. That is all they can order; everything else stays yours.",
      "It hears each person separately. Whoever says its name gets an answer out loud, in the free voice on this PC (Settings → Voice → Discord talk; or its ElevenLabs voice if you pick that); you can go on without the name for a few seconds after it answers. Your spoken orders run like typed ones, and the ones that need your yes wait for “yes” said or typed anywhere.",
      "Speech becomes text with Groq (fast, free plan) or, without a Groq key, with your Gemini key. No audio is kept. Only you limits it to your voice and saves speech-to-text use. It leaves a channel it has been alone in for a few minutes.",
      "A spoken yes counts with its name and a few more words (“CamelBot, evet onaylıyorum”); you have 3 minutes. In voice it only says how many changes wait and writes the list in the channel's chat. Talking to it while it speaks stops it. It does not listen to other bots (a music bot, say). If Groq stops working, your Gemini key takes over when there is one, and Activity says so.",
      "Discord lets an account be in one voice channel per server, so CamelBot is in one at a time; joining another moves it there. Picking another server makes it leave voice on the old one.",
    ],
  },
  discordTalk: {
    title: "Talking and moderation",
    body: [
      "Anyone who writes its name, mentions it or replies to it gets an answer, with the same character and memory as on Kick (people who linked their Kick account share one memory). You get an answer even when this is off, and you can order it in a private message too.",
      "When a name in your order is not exact, CamelBot shows who it found and waits for your yes before a ban, kick, timeout, role, nickname, channel access or deleting someone's messages. When several people match, it does nothing and asks which one. A role with moderator rights always waits for your yes.",
      "Deleting messages, slow mode and posts go to the channel you write in only when you name none; a channel that is not there is told, never guessed. Discord does not let bots delete messages older than 14 days in one go, so CamelBot says when it could delete fewer than you asked.",
      "Moderation uses your Kick rules from Settings → Moderation: banned words, spam and floods. Links are fine on Discord (clips, videos), whoever posts them. The message is deleted, the person warned or timed out on the same ladder. An edited message is checked again. Admins and people who can manage messages are never touched.",
    ],
  },
  discordLive: {
    title: "Live message",
    body: [
      "When your stream goes live CamelBot posts in the channel you pick, with your title, category and link, and pings nobody, @here, @everyone or a role. Write your own text or leave it empty for CamelBot's line in your chat language. A post that fails is tried again every minute for 15 minutes while you are live. Send a test posts it now.",
    ],
  },
  discordTesters: {
    title: "Tester requests",
    body: [
      "Post the button in a channel everyone can see. A person presses Become a tester and picks from two lists: your games and apps (from Games and apps on this screen) and their devices (Android, iPhone or iPad, Windows, Mac, Linux). They may add a note, such as their phone model. Without a games and apps list, they write what they want to test.",
      "The request goes to the channel you picked, with their answers, when they joined Discord and your server, and their linked Kick account. You or a moderator press Approve or Decline.",
      "Approve gives the tester role and welcomes them in the welcome channel; if Discord refuses the role, the request keeps its buttons so you can press again. Decline sends them a kind direct message. Someone whose request nobody answered can ask again after a week. No AI is used.",
    ],
  },
  discordStudio: {
    title: "Games and apps",
    body: [
      "Your studio's games and apps, kept in one list. Save and sync makes a post for each new one in the games or apps forum, and a tag in every forum you picked (test builds, tester bugs), so a new product needs no hand work on Discord.",
      "CamelBot keeps the text of its own posts up to date when you change it. Taking a product off the list does not delete its post.",
      "Post new releases: when a product has a public GitHub repo, each new release there is posted in the releases channel with its notes, at least 10 minutes after it came out, so you can finish the notes first. A pre-release counts as a test build and goes to the test builds forum, tagged with its product; when it becomes a full release, that is posted too. What comes out while this is off is not posted later. A post that fails is tried again on the next look, 15 minutes later. Releases already there when CamelBot first reads a repo are never posted, so add the repo before its first release. Private repos can't be read.",
    ],
  },
  discordAuto: {
    title: "Automatic posts",
    body: [
      "New Kick clips of your channel are posted with their link, and Discord shows the clip's title and picture. Kick's own API has no clips, so CamelBot reads the public clip list of kick.com, the one its clips page shows. Clips made while this was off are not posted. A clip whose post fails is tried again on the next look, 5 minutes later.",
      "Thank Kick subs here too: new subs, renewals and gifted subs get a short thank-you line in the channel you pick, besides CamelBot's thanks in Kick chat.",
      "Posts in: the language of everything CamelBot posts on the server by itself (the /link answer, the live message, tester, release, clip and thanks posts). Your orders and its chat answers stay in the chat language.",
    ],
  },
  discordSubs: {
    title: "Kick sub role",
    body: [
      "Viewers type /link on your server and get a code only they see, then write it in your Kick chat (!bağla 123456 in a Turkish chat, !link elsewhere). Their accounts are linked.",
      "A linked Kick sub gets the role; it goes when the sub ends (Kick's sub events and the sub badge in chat tell CamelBot). Make one creates a Kick Sub role in Kick green. People who have the role without a link keep it.",
      "Linked people who do not sub lose the role, so it must be a plain one: a role with moderator rights, or one above CamelBot's, cannot be the sub role.",
    ],
  },
  donationPlatforms: {
    title: "Platforms",
    body: [
      "CamelBot listens to each platform you connect, at the same time. BynoGame: Read from OBS takes the key from your BynoGame alert source, or Paste link takes the alert link from BynoGame. Change link shows the link and swaps it (OBS's BynoGame source gets it too). When BynoGame's own alert is also in OBS, Donation alert offers Hide it in OBS: it is hidden in every scene and its page stops, so viewers see and hear each donation once, in CamelBot's alert (Show it again brings it back). Streamlabs: paste the Socket API token. StreamElements: paste the JWT token. Open … ↗ goes to the page that has it. KICKs come from Kick itself.",
      "Keys and tokens are stored encrypted on this PC and are never shown again. Disconnect forgets one.",
    ],
  },
  pointsRewards: {
    title: "Rewards on your Kick channel",
    body: [
      "CAMELBOT rewards are CamelBot's: Turn on makes it on Kick, Pause keeps it visible but not redeemable, Edit changes its title, cost, description and colour, and Delete from Kick removes it there. OTHER rewards were made on kick.com or by another app: change them there.",
      "Each redemption of CamelBot's built-in rewards is handled at once: done → the points stay spent; not possible (no such hero, a song that cannot play, a banned word) → Kick gives the points back, and CamelBot says which in chat. A reward of your own that waits for you shows under Redemptions with Done and Give points back.",
      "“Waiting for a voice”: reading aloud and voice switching need CamelBot's voice (and a voice menu) on the Bot Voice screen first.",
      "A reward of your own can also play an effect on stream: switch scenes for a while, show or hide a source, turn a filter on or off, shake or zoom a source. Try it on stream tests it. When OBS is closed, the viewer gets the points back.",
    ],
  },
  yourCommands: {
    title: "Your commands",
    body: [
      "Commands you made: someone types !name and CamelBot posts the text. Mods can add them in chat too. In the text, {user} is who typed it, {target} the name after the command, {count} how many times it was used.",
      "Wait: after it answers, the command stays quiet that long, so ten people typing it get one answer (5 s for a new one; change it with Edit). You never wait.",
    ],
    examples: [
      ["!komut ekle discord Discord: discord.gg/kervan", "Makes !discord."],
      ["!komut sil discord", "Removes it."],
      ["camelbot !sarıl diye komut ekle: {user} {target}'a sarıldı", "The same by order."],
    ],
  },
  timers: {
    title: "Timed messages",
    body: ["Messages CamelBot posts every N minutes, only while you are live and only if people chatted since the last one (so it never talks to an empty room). One that could not reach Kick is tried again a little later, never twice in chat."],
    examples: [
      ["!zamanlayıcı ekle 30 Takip etmeyi unutmayın!", "Every 30 minutes."],
      ["!zamanlayıcı sil 2", "Removes timed message #2."],
    ],
  },
  builtinCommands: {
    title: "CamelBot's commands",
    body: [
      "Commands that come with CamelBot. Switch one off to make it answer nothing, or choose who may use it. The Help page lists each with examples.",
      "Wait is how long the command stays quiet after it answers. “5 s each” means there is no shared wait, but each person waits 5 seconds before using it again. ↺ puts the command's own wait back. You never wait.",
      "× removes one you never use from the list (it answers nothing, and your own command may take its name). Removed commands, at the bottom, brings it back.",
    ],
  },
  chatPoll: {
    title: "Polls",
    body: [
      "Polls up to 5 minutes use Kick's own poll (viewers vote with Kick's buttons) when CamelBot's kick.com login is set. This box starts CamelBot's chat poll: viewers vote by typing the option number; results go to chat at the end.",
      "From chat: !anket soru | seçenek | seçenek. By order: “camelbot anket aç: …”.",
    ],
    examples: [["!anket Hangi hero? | Pudge | Invoker", "Viewers type 1 or 2."]],
  },
  giveaway: {
    title: "Giveaways",
    body: [
      "While a giveaway is open, viewers type !join to enter (once each, no reply). Draw winner picks one fairly and posts it in chat; Draw again picks someone else when the winner does not answer (for 12 hours, also after a restart). Whoever is banned or in a timeout cannot win.",
      "Subs can get extra entries, and the last 12 hours' winners can be left out, so the same people do not win every time. Kick does not let apps give channel points, so the prize is whatever you name.",
      "From chat (mods): !giveaway prize, !giveaway draw, !giveaway redraw, !giveaway cancel. By order: “camelbot start a giveaway for a game key, draw in 5 minutes”.",
    ],
    examples: [
      ["!giveaway Steam gift card", "Opens it; viewers type !join."],
      ["!giveaway draw", "Picks the winner."],
    ],
  },
  markers: {
    title: "Markers",
    body: [
      "Moments marked during the stream, with their time into it, so you can find them in the video. Copy as video chapters gives a list YouTube reads as chapters.",
      "Mark one with the Mark button on the Stream screen, !mark what happened (mods), or “camelbot mark that”. While OBS records, the moment is also a chapter in the recording (Hybrid MP4).",
    ],
    examples: [["!mark clutch Rampage", "Marked at 1:23:45."]],
  },
  goalBar: {
    title: "Goal bar",
    body: [
      "A bar on stream that fills up: new followers, subs (own and gifted), KICKs or donations, counted from the start of each stream or from when you set it; Kick's active subs; or a number you change here.",
      "Kick does not give apps your total followers, so a follower goal counts new follows. CamelBot says it in chat when the goal is reached (switch that off here); if chat did not take it, it tries again a minute later.",
    ],
  },
  sceneScreens: {
    title: "Scene screens",
    body: [
      "Full-screen pages for three OBS scenes: Starting soon (a countdown, your stream title and game, the latest follower and sub, the goal and chat), Be right back (\"Back in\" with a countdown, your line, the song playing and chat) and Ending (thanks, the next stream, this stream's new followers and subs, the top gifter and today's supporters).",
      "Make the scene in OBS builds each scene with its page filling the screen; add your camera on top if you like. A countdown starts when its scene comes on air, or with Start the countdowns again. They follow the design in use, words included.",
      "Each screen has its own look. Background: the design's own (its room, or plain), one colour, or your own picture or video (png, jpg, gif, webp, mp4 or webm under 30 MB; a video plays muted and loops), with Darken so the words stay readable. Shows: the countdown's size (S, M, L or off; the scene still switches when a hidden countdown ends), now playing, the goal, chat, the latest follower and sub, and the bottom line. On the Ending screen the supporters stay even with chat off. Same as Starting soon copies Starting soon's look to the screen you are on.",
      "When a countdown ends the screen says \"Any moment now\" and stays until you change scenes. To have StreamCamels switch for you, pick a scene under When Starting soon ends or When Be right back ends: the screen fades out and OBS goes to that scene. Switching only happens while the scene is still on air.",
      "Each screen has its own music, looping while its scene is on air: relaxed lo-fi for Starting soon, calm rain ambient for Be right back, film strings for Ending. While it plays, song requests and your playlist wait: the song playing pauses and goes on from where it was when you leave the scene. It fades out before a scene switch. Listen to it here, turn it off, change the volume, or use your own: Upload a file or Make one with your ElevenLabs key (a paid plan; about 450 credits for every 30 seconds).",
      "Scenes made with Make the scene in OBS send the music through OBS, so it shows in OBS's audio mixer and you only hear it with monitoring on. A screen added to OBS by hand plays it through your speakers unless you tick Control audio via OBS in its properties.",
    ],
  },
  alertEditor: {
    title: "Alerts",
    body: [
      "Each alert has its own look in the design in use: pick it on the left (or in the list on a phone) and change it on the right. The preview plays every change; Test in OBS sends it to your stream's alerts. StreamCamels' own design can't be changed: Copy and change makes it yours.",
      "Tiers: Add tier makes a bigger look from an amount (money for donations, KICKs, gifted subs, raid viewers, sub months, reward points). The highest tier an alert reaches plays, and it changes only what you set in it; the rest stays as in the first tier. A donation's Big one starts at the big amount under Donations.",
      "Words: the small label, the main line and the second line, empty for StreamCamels' own in the chat language. {name}, {amount}, {count} and {message} are filled in. Comes in with, Place, On screen, Size and Colour start as the design's (or the alert time at the top of this page).",
      "Picture or video: a png, jpg, gif, webp, mp4 or webm under 30 MB, shown at the top of the card, in its tile, or over the whole screen. A video plays at the alert's volume. Sound: StreamCamels' sounds, one you upload, one made with ElevenLabs (Make, with your key), or none.",
      "Reset puts the alert back to the design's own; your uploaded files stay.",
    ],
  },
  designs: {
    title: "Designs",
    body: [
      "A design is how every overlay looks: its colours, fonts, corners and outline, where alerts appear, how big they are, how they come in and leave (ten motions, from a plain drop to Build, which puts the card together piece by piece), and its own words on stream. StreamCamels' own design is the default; Copy it (or New design) to make your own, and Use picks the one on stream.",
      "While you edit, the previews on this tab show the design before you save; Test plays the alert you pick in it, or All alerts, one after another. Words left empty stay in the chat language. Test alerts come from \"Test viewer\" with example words, so nobody mistakes them for real ones.",
      "Save as file puts one of your own designs in a .streamcamels file, with the pictures, videos and sounds its alerts use, to share or keep. Import a design (or drop the file on the list) adds it as a new design of yours; StreamCamels only reads its settings and media from it, and nothing in it runs. StreamCamels' own design is not saved out.",
    ],
  },
  alertPlace: {
    title: "Where alerts show",
    body: [
      "Drag the sample card to where alerts should show on your stream; it is saved when you let go, and OBS shows the next alert there. The lines cut the picture in thirds, and the card snaps to the middle. Arrow keys move it a little (Shift for more). Follow, Sub, KICKs and Donation change the sample, since some cards are taller.",
      "Where also has the fixed spots (top, corners, middle, bottom); Size makes every alert bigger or smaller. Both are yours, over the design in use, so they work on the built-in designs without a copy. Back to the design's puts both back. An alert you gave its own place or size in the alerts editor keeps it.",
    ],
  },
  cameraFrame: {
    title: "Camera frame",
    body: [
      "A frame for your camera, alone or with a strip under it. The strip shows, in turn, what you switch on: the song playing, your latest follower and sub, the goal, your channel or a line of your own. With Only the song while one plays, the rest wait while a song is on.",
      "Put it around my camera adds the frame to the scene that is on now, around your camera (it hides none of the picture), with room for the strip under it. Thickness, Corners and the colour change the frame; Shadow (at the top of this page) sets the shadow under the frame and every other box, or none. Fit to my camera puts the frame around the camera again after you moved or resized the camera in OBS; a new thickness or shadow fits it by itself.",
    ],
  },
  modLog: {
    title: "Mod log",
    body: ["Every delete, warning, timeout, ban and unban: by CamelBot (auto), by you (orders and the panel), by other mods, or on kick.com. Unban or End lifts one that is still running."],
  },
  bannedWords: {
    title: "Banned words",
    body: [
      "Chat: slurs and threats, deleted with a timeout. Read aloud: words CamelBot's voice never reads (swearing, sexual words); chat may still say them, since normal swearing is allowed. Any spelling counts (letters swapped for numbers, spaces, stretched letters); short words match only as whole words. Words in any alphabet work.",
      "Mods can add them in chat with !yasak.",
    ],
    examples: [["!yasak ekle <kelime>", "Adds a slur."], ["!yasak tehdit <ifade>", "Adds a threat."], ["!yasak okuma <kelime>", "Adds a read-aloud word."], ["!yasak sil <kelime>", "Removes it."]],
  },
  talk: {
    title: "Talk to CamelBot",
    body: ["A private line: ask anything or give orders; the answer stays here unless “Also post the answer in Kick chat” is on. Orders that need a yes (bans, long timeouts, removing things) show a card with Do it / Cancel."],
    examples: [["kanalda kaç abone var?", "Answered from the channel's data."], ["chat'i 5 dakika yavaş moda al", "Slow mode on."]],
  },
  memory: {
    title: "What CamelBot remembers",
    body: ["Facts CamelBot learned about this person from chat (their heroes, rank, what they want to be called) and notes you gave it. Edit or delete freely; it uses them when it talks to them. Forget wipes everything and stops remembering them."],
  },
  obsAuto: {
    title: "Set up OBS for Kick",
    body: [
      "Checks the graphics card, processor and memory, and measures your upload speed with Cloudflare's public speed test (it sends random data; nothing about you).",
      "Then it shows what it would change and, when you agree, puts those settings in an OBS profile named CamelBot and switches OBS to it. Your other profiles stay as they are; switch back any time under Profile.",
      "It stays inside Kick's limits: H.264, CBR, keyframes every 2 s, at most 1080p60 and 8000 kbps, and keeps a quarter of your upload free.",
    ],
  },
  liveBitrate: {
    title: "Bitrate while live",
    body: [
      "OBS cannot change the bitrate from outside while live, so CamelBot has a small script inside OBS for it. Load it into OBS (under the bitrate chart, or OBS setup → Network and bitrate) puts it in once: OBS reloads your scenes for a second, so it works only while you are not live.",
      "Then the Control tab can raise or lower this stream's bitrate, and CamelBot lowers it by itself when frames drop on the way to Kick, never under the floor you set, and raises it again once the line has been steady for a while.",
      "The next stream starts again from the bitrate in OBS setup → Encoder. Closing StreamCamels during a stream gives the stream its own bitrate back.",
    ],
  },
  scenes: {
    title: "Scenes",
    body: ["Your OBS scenes; click one to switch to it live. The two small buttons next to a scene rename or delete it."],
  },
  audio: {
    title: "Audio",
    body: ["OBS's audio sources: mute or change volume without opening OBS."],
  },
  lastStream: {
    title: "Last stream",
    body: ["The recap CamelBot made when your last stream ended: length and peak viewers, follows and first-time chatters, subs (gifted included), KICKs and redeemed rewards, chat activity with the most active people, and your Dota record. The line below is what it posted in chat (Settings → Thanks and recap)."],
  },
  voiceNow: {
    title: "Voice now",
    body: ["The voice CamelBot speaks with right now, who switched it and how long it is still protected. Switch picks a menu voice at once (the list is empty until you design a menu voice); Back to its own returns to CamelBot's voice. Switches waiting their turn are listed below."],
  },
  readAloud: {
    title: "Read aloud",
    body: ["The last messages CamelBot read on stream, who paid for them, in which voice and with which side of it (Turkish or English). Skip stops the one playing now and goes on with the next (same as your !stop tts in chat)."],
  },
  voiceDesigner: {
    title: "Design a voice",
    body: [
      "Describe a voice (English works best: age, gender, character, pace, accent) or start from one of the ideas, and write what the English and the Turkish samples say (100 to 1000 characters each; every idea fills in lines in its own character, change them freely). Write the lines the way this voice would talk: ElevenLabs shapes the voice to the line too. Then Make samples: 3 in English and 3 in Turkish, made with the same seed to sound alike (ElevenLabs can still make them different voices). Only one plays at a time. Every voice has a Turkish and an English side: “Keep as English voice” on the best English sample and “Keep as Turkish voice” on the best Turkish one, and CamelBot reads each line with the side for its language (Turkish when it cannot tell). Pick “CamelBot's own voice” or “A menu voice viewers switch to” before making samples; a menu voice gets the name you typed, one entry for both sides. The other samples stay until you discard the try, so “Use this one instead” still changes a side later; a sample you kept before is reused, a new one uses one more voice slot in ElevenLabs.",
      "Each try costs credits for its two lines only (longer lines cost more); keeping one costs nothing more. Voices are our own designs: never a copy of a real person or of the Dota voice actors.",
    ],
  },
  voiceMenu: {
    title: "Voices",
    body: ["CamelBot's own voice and the menu viewers can switch to (up to 12), each with its Turkish and English side and the samples they were kept from. A voice missing a side reads that language with its other side until you keep one. “Try a line” lets you hear it say anything you type with the side CamelBot would use for it (here only, not on stream; costs credits for the letters). × takes a voice off the menu; it stays in your ElevenLabs account."],
  },
  videoLibrary: {
    title: "CamelBot's videos",
    body: [
      "Each video with its first frame, length and how often it played. Click the picture to watch it here with sound; Play on stream plays it full screen for everyone. The switch takes a video out of use without deleting it.",
      "Names are what viewers type after !video; case and Turkish letters do not matter. A sound and a video cannot share a name. Videos can be up to 15 seconds and 40 MB, as mp4 (H.264) or webm.",
    ],
  },
  mediaShare: {
    title: "Media share",
    body: [
      "Viewers send a YouTube link: with the “Video paylaş” channel-point reward, or in the message of a KICKs gift or donation that meets the price. CamelBot checks it first (YouTube knows it, its owner lets it play on other sites, not live, not age-restricted, no banned word in the title) and it waits under Waiting for you.",
      "Approve puts it in line with the sounds and videos; it plays full screen, at most Longest seconds from where the link starts (a link with t= starts there). Reject gives channel points back; KICKs and donations cannot be paid back, so they stay thanked and are marked not played on Donations.",
      "The switch turns the reward and the donations rule on or off together; their prices are set on Channel points and Donations. Kick clips cannot play: Kick's API has no clips. A viewer who sends one is asked for a YouTube link.",
    ],
  },
  videoWays: {
    title: "How viewers play them",
    body: [
      "Paid ways are set on their own screens: the “Video oynat” reward and its cost on Channel points, the KICKs and donation prices on Donations (the video rule). Paid plays always go in line; cooldowns never turn them away.",
      "Subs: a new or gifted sub may play one video for free within the minutes set here. Everyone: anyone may play one with !video for free. Free plays wait out the same cooldowns as the sounds (set on the Sounds screen), since sounds and videos share one line.",
    ],
  },
  soundLibrary: {
    title: "CamelBot's sounds",
    body: [
      "Each sound with its length and how often it played. The switch takes a sound out of use without deleting it. Names are what viewers type after !efekt; case and Turkish letters do not matter, and the start of a name is enough when only one sound starts that way.",
      "Delete removes the file from this PC. Sounds can be up to 10 seconds; trim longer clips first.",
    ],
  },
  soundWays: {
    title: "How viewers play them",
    body: [
      "Paid ways are set on their own screens: the “Ses çal” reward and its cost on Channel points, the KICKs and donation prices on Donations (the sound rule). Paid plays always go in line; cooldowns never turn them away.",
      "Subs: a new or gifted sub may play one sound for free within the minutes set here. Everyone: anyone may play one with !efekt for free. Free plays wait out the cooldowns and are turned away while the line is long.",
    ],
  },
  earnings: {
    title: "Earned",
    body: [
      "Subs (own and gifted) and KICKs priced with your rates, plus donations as they arrived, all in your currency. The ▲/▼ compares with the same span before: the 7 or 30 days before, or the last stream at the same point.",
      "An hour live: earned ÷ hours live. Blerp plays are counted but not priced (Blerp pays from its own dashboard).",
    ],
  },
  kickSteps: {
    title: "Your next steps on Kick",
    body: [
      "Kick's own requirements for opening subs, the verified tick and the partner program, next to what StreamCamels counted. Reaching the numbers lets you apply; Kick still decides.",
      "StreamCamels counts only while it runs, so for the first 30 days it can show less than Kick; the date beside the title is when it started counting. Your Achievements page on Kick has the official count.",
      "Subs: Kick tells apps how many subscribe, not whether subscriptions are on. Once Kick shows a subscriber, the first step shows Subs open by itself; before anyone subscribes, press “My subs are already open”. Kick's numbers are read every 10 minutes; Refresh reads them now.",
      "Followers, VODs, 2-step sign-in and rule breaks are not given to apps: check those on Kick. Viewers or chatters from bots never count there.",
      "Kick can change these numbers. They were last read on its help pages on 12 December 2026.",
    ],
  },
  earningsHeat: {
    title: "When it comes in",
    body: [
      "Each square is a weekday and hour: the average earned per hour you were live then. Brighter earns more; a dashed square means you were never live then.",
      "For one stream it uses the last 30 days, since one stream says little about the best hours.",
    ],
  },
  earningsRates: {
    title: "Rates for the estimate",
    body: [
      "Kick pays the streamer 95% of a $4.99 sub, so about $4.74 a sub (own or gifted). Kick publishes no fixed value for a KICK; about a cent. Change them to match what your payouts show.",
      "The lira rate comes from the European Central Bank and updates by itself. Changing a rate changes every period on this screen at once.",
    ],
  },
  soundQueue: {
    title: "Up next",
    body: [
      "Sounds, videos and the shared videos you approved, waiting to play in one line and in order, with who asked and how. × takes one out; a paid one gets its points back (channel points) or waits under Needs you on Donations.",
      "Played lists the latest plays; “did not play” means the alerts page in OBS could not play it (hover for why). BLERP rows are plays of Blerp's Kick rewards.",
    ],
  },
  soundBlerp: {
    title: "Blerp",
    body: [
      "Blerp is another app: viewers play its sounds with Kick points (Blerp's own rewards) or Beets. It plays them through its own page in OBS, not through CamelBot.",
      "Each Blerp page in OBS has a row (Blerp's sound page, its full-screen video page, any other). Change link shows the link OBS has and takes a new one from Blerp's dashboard (Browser Source, Copy Link); OBS gets it at once, so a mistake is fixed here, not in OBS. Reload reloads the page, or Add here puts it in the current scene.",
      "Add to OBS (or + Add another Blerp page) asks for a link and a name and puts a new page in the current scene, full canvas size.",
      "Kick does not say which app made a reward, so tick Blerp's rewards with Choose; their plays then show in Played with a BLERP mark. Blerp has no way for other apps to read Beets plays, its line or its sound board: Open Blerp for those.",
    ],
  },
  nowPlaying: {
    title: "Now playing",
    body: [
      "The song playing in OBS, who asked for it (or which playlist it comes from) and how far it is. Pause/Play and Skip control the player; the volume slider changes the player's volume (also !ses 0-100 for mods).",
      "Skip on a playlist song goes to the playlist's next song. Stop playlist ends the background music; requests keep playing.",
    ],
  },
  songPlaylists: {
    title: "Background music",
    body: [
      "Save YouTube playlists here (public or unlisted; the first 100 songs are read). Play one and it fills the silence whenever nobody has asked for a song, looping when it reaches the end.",
      "A viewer's request stops the playlist song at once and plays; when the queue is empty again, the playlist goes on with its next song. Playlist songs are not listed under Played and do not count against anyone's limits.",
      "Shuffle plays the list in a random order (a new order every round). Update reads the list again from YouTube after you change it there. Songs that cannot play outside YouTube are skipped. The background music stops when the stream ends.",
    ],
  },
  songQueue: {
    title: "Queue",
    body: ["Songs waiting, in order. ↑ moves one up, Play now plays it at once (the current song is skipped), × removes it. Requests paid with channel points get their points back when removed before playing."],
  },
  songPlayer: {
    title: "Player in OBS",
    body: [
      "The page that plays the songs, as a browser source in OBS. Add to OBS puts it in the current scene (top right, 480×110: only the now-playing card shows, the video plays unseen); or add a Browser source yourself with the address. Once it is open, this only says so.",
      "It counts as open while OBS runs the page. If it shows as not open although it is in OBS, its scene is not showing and the source is set to shut down when hidden, or OBS is closed.",
      "Tick “Control audio via OBS” in the source's settings to give the music its own volume slider in OBS's mixer.",
    ],
  },
  tokens: {
    title: "Tokens, last hour",
    body: ["How much text went to Claude in the last hour. Cached: CamelBot's instructions reused from the cache (10× cheaper). New input: the chat context. Output: the replies."],
  },
};

/**
 * Orders the King gives in his own words, in chat (with CamelBot's name) or in Talk to CamelBot. Each example in
 * Turkish and in English (Help shows the chat language's; any other language reads the English ones). {yes} and {no}
 * are the chat language's confirm and cancel words.
 */
export const ORDERS: Array<{ group: string; items: Array<[tr: string, en: string, what: string]> }> = [
  {
    group: "Moderation",
    items: [
      ["camelbot ali'ye 10 dakika timeout at", "camelbot timeout ali for 10 minutes", "Timeout (1 minute to 7 days). Over an hour asks for “{yes}” first."],
      ["camelbot trolü banla", "camelbot ban the troll", "Ban. Always asks for “{yes}” first; “{no}” cancels."],
      ["camelbot ali'nin banını kaldır", "camelbot unban ali", "Unban; also ends a timeout."],
      ["camelbot ali'nin son 3 mesajını sil", "camelbot delete ali's last 3 messages", "Deletes their latest messages (CamelBot's own too)."],
    ],
  },
  {
    group: "Chat modes",
    items: [
      ["camelbot emote modunu aç / kapat", "camelbot emote-only mode on / off", "Emote-only chat."],
      ["camelbot sohbeti sadece abonelere aç", "camelbot subscribers-only chat", "Subscribers-only."],
      ["camelbot takipçi modunu aç, en az 10 dakika", "camelbot followers-only, at least 10 minutes", "Followers-only (0–600 minutes of following)."],
      ["camelbot yavaş mod 5 saniye", "camelbot slow mode 5 seconds", "Slow mode (1–300 seconds)."],
      ["camelbot bütün sohbet modlarını kapat", "camelbot turn off every chat mode", "Everything off at once."],
      ["camelbot sohbeti temizle", "camelbot clear the chat", "Clears the chat for everyone."],
    ],
  },
  {
    group: "Gamba, polls and giveaways",
    items: [
      ["camelbot gamba aç: maçı kazanır mıyız, evet hayır, 5 dakika", "camelbot start a gamba: do we win this game, yes no, 5 minutes", "A Kick prediction: viewers bet channel points (exactly 2 outcomes, 1–30 minutes)."],
      ["camelbot gambayı kilitle", "camelbot lock the gamba", "Stops new bets."],
      ["camelbot gambada evet kazandı", "camelbot yes won the gamba", "Pays out the winners."],
      ["camelbot gambayı iptal et", "camelbot cancel the gamba", "Cancels and refunds everyone."],
      ["camelbot anket aç: hangi hero, pudge invoker meepo, 2 dakika", "camelbot start a poll: which hero, pudge invoker meepo, 2 minutes", "Kick's own poll (up to 5 minutes, 2–6 options); longer ones run as a chat poll."],
      ["camelbot anketi bitir", "camelbot end the poll", "Ends the open poll."],
      ["camelbot oyun anahtarı için çekiliş başlat, 5 dakika sonra çek", "camelbot start a giveaway for a game key, draw in 5 minutes", "Viewers type !join; CamelBot draws by itself after 5 minutes (or when you say)."],
      ["camelbot kazananı çek", "camelbot draw the winner", "Picks the winner now."],
      ["camelbot yeniden çek", "camelbot draw again", "Picks someone else when the winner is not there."],
    ],
  },
  {
    group: "Pinned messages",
    items: [
      ["camelbot şunu sabitle: turnuva 20:00'de", "camelbot pin this: tournament at 8 pm", "CamelBot posts it and pins it (20 minutes, or say how long, up to 60)."],
      ["camelbot ali'nin son mesajını sabitle", "camelbot pin ali's last message", "Pins their latest message (Kick only pins recent messages)."],
      ["camelbot sabitlenmiş mesajı kaldır", "camelbot unpin the message", "Unpins."],
    ],
  },
  {
    group: "Stream",
    items: [
      ["camelbot başlığı KEKW atan adam yap", "camelbot change the title to road to Immortal", "New stream title (emotes become their names)."],
      ["camelbot kategoriyi Just Chatting yap", "camelbot set the category to Just Chatting", "New category (closest match)."],
      ["camelbot yayını 18+ yap", "camelbot mark the stream 18+", "The 18+ label; Kick allows it only while live."],
      ["camelbot chat'e duyuru yap: …", "camelbot announce in chat: …", "Posts an announcement."],
      ["camelbot şunu işaretle: rampage", "camelbot mark that: rampage", "A marker at this moment (Stats → Markers)."],
      ["camelbot mola sahnesine geç", "camelbot switch to the break scene", "Switches the OBS scene (the closest name)."],
      ["camelbot 5 dakika sonra oyun sahnesine geç", "camelbot switch to the game scene in 5 minutes", "Switches later; “cancel the scene switch” calls it off."],
      ["camelbot sahneyi geri al", "camelbot switch back", "Back to the scene before."],
    ],
  },
  {
    group: "Commands and timers",
    items: [
      ["camelbot !discord komutu ekle: discord.gg/kervan", "camelbot add a !discord command: discord.gg/yourserver", "New command."],
      ["camelbot !discord komutunu sil", "camelbot remove the !discord command", "Removes it (asks for “{yes}”)."],
      ["camelbot her 30 dakikada bir 'takip edin' yaz", "camelbot every 30 minutes write 'follow the channel'", "New timed message."],
    ],
  },
  {
    group: "Memory",
    items: [
      ["camelbot ali'nin Pudge sevdiğini unutma", "camelbot remember that ali loves Pudge", "A note about ali."],
      ["camelbot ali'yi unut", "camelbot forget ali", "Forgets everything about ali (asks for “{yes}”)."],
    ],
  },
  {
    group: "Dota",
    items: [
      ["camelbot falconla oynuyorum", "camelbot I'm playing with falcon", "Sets who you play with."],
      ["camelbot dota bilgini güncelle", "camelbot update your Dota knowledge", "Updates its Dota knowledge (patch, items, win rates, tournaments) in the background."],
    ],
  },
  {
    group: "Voice",
    items: [
      ["camelbot sesini büyücü yap", "camelbot switch your voice to the wizard", "Switches CamelBot's voice at once."],
      ["camelbot kendi sesine dön", "camelbot back to your own voice", "Back to its own voice."],
      ["camelbot sus / okumayı geç", "camelbot quiet / skip the reading", "Stops what it is reading aloud (or type !stop tts)."],
    ],
  },
  {
    group: "Discord",
    items: [
      ["camelbot kanalıma gel / burada kal / çık", "camelbot come to my channel / stay here / leave", "Joins your voice channel; stays when you move; leaves voice."],
      ["camelbot Dire ve Radiant kategorileri aç, her birine bir yazı ve bir ses kanalı", "camelbot make Dire and Radiant categories with a text and a voice channel each", "Makes them, in order."],
      ["camelbot Dire rolü aç, falcon ile ahmet'e ver, Dire kategorisini sadece onlara aç", "camelbot make a Dire role, give it to falcon and ahmet, make the Dire category private to it", "A team room only that team sees."],
      ["camelbot herkesi Lobby'ye taşı", "camelbot move everyone to Lobby", "Moves everyone in voice."],
      ["camelbot Dire ve Radiant'ı sil", "camelbot delete Dire and Radiant", "Deletes both categories with their channels (asks for “{yes}”); people in them go back to your voice channel."],
      ["camelbot Oyun 1'i Games kategorisine taşı, 5 kişilik yap", "camelbot move Oyun 1 into Games and limit it to 5", "Changes a channel: topic, category, place in the list, people limit, slow mode, name."],
      ["camelbot Dire rolünü kırmızı yap / sil", "camelbot make the Dire role red / delete it", "Changes a role (name, colour, listed apart, mentionable) or deletes it (asks first)."],
      ["camelbot Mods rolüne atma ve banlama yetkisi ver", "camelbot give the Mods role kick and ban rights", "Changes what a role may do (asks first)."],
      ["camelbot AFK kanalını Uyuyanlar yap, doğrulamayı orta yap", "camelbot set the AFK channel to Sleepers and verification to medium", "Server settings: name, AFK channel and time, welcome channel, verification, notifications, content filter (asks first)."],
      ["camelbot showcase diye bir forum aç, etiketleri Oyun, Sanat, Uygulama olsun", "camelbot make a showcase forum with the tags Game, Art, App", "Forums (posts with titles and tags), announcement channels people can follow, stage channels."],
      ["camelbot topluluk modunu aç, kurallar #rules, güncellemeler #mod-updates", "camelbot turn on Community with #rules for rules and #mod-updates for updates", "Community mode (forums, announcements, the join screen); asks first."],
      ["camelbot katılma ekranına sor: Neden geldin? Yayınlar -> Stream Pings", "camelbot ask on the join screen: What brings you here? Streams -> Stream Pings", "New members pick answers there and get the roles."],
      ["camelbot sunucuyu toparla", "camelbot tidy up my server", "Looks at the channels, private ones, roles and their rights, and settings, says what it would change, and does it when you say so."],
      ["camelbot ahmet'i discorddan at", "camelbot kick ahmet from Discord", "Kick, ban, time out, mute, nickname (kick and ban ask first, and so does a name that is not exact)."],
    ],
  },
  {
    group: "Rewards",
    items: [["camelbot hero oylarını sıfırla", "camelbot reset the hero votes", "Starts a new hero vote."]],
  },
  {
    group: "Songs",
    items: [
      ["camelbot tarkan kuzu kuzu aç", "camelbot play darude sandstorm", "Requests a song as you (no length limit)."],
      ["camelbot şarkıyı geç", "camelbot skip the song", "Skips the playing song."],
      ["camelbot müziği durdur / devam ettir", "camelbot pause / resume the music", "Pauses or resumes."],
      ["camelbot sesi 30 yap", "camelbot volume 30", "Player volume (0–100)."],
      ["camelbot şarkı sırasını temizle", "camelbot clear the song queue", "Empties the queue."],
    ],
  },
  {
    group: "Other channels",
    items: [["camelbot falcondoto kanalına git selam ver", "camelbot go to falcondoto's channel and say hi", "Posts in that channel's chat as CamelBot (closest channel name). It cannot read the answers there."]],
  },
];

/** Examples for CamelBot's built-in chat commands (keyed by the command's Turkish name), in Turkish and in English. */
export const COMMAND_EXAMPLES: Record<string, Array<[tr: string, en: string, what: string]>> = {
  ping: [["!ping", "!ping", "CamelBot answers if it is running."]],
  komutlar: [["!komutlar", "!commands", "Lists the commands the writer can use."]],
  zar: [["!zar", "!roll", "1–6"], ["!zar 20", "!roll 20", "1–20"], ["!zar 1 6", "!roll 1 6", "between 1 and 6"]],
  "yazıtura": [["!yazıtura", "!coinflip", "Heads or tails."]],
  "8ball": [["!8ball bugün kazanır mıyız?", "!8ball do we win today?", "A magic 8-ball answer."]],
  saat: [["!saat", "!time", "The time in your time zone."]],
  hava: [["!hava", "!weather", "Weather in your city."], ["!hava Ankara", "!weather London", "Weather in that city."]],
  "başlık": [["!başlık", "!title", "Shows the title."], ["!başlık Immortal yolu", "!title Road to Immortal", "Mods: changes it."]],
  kategori: [["!kategori", "!category", "Shows the category."], ["!kategori Dota 2", "!category Dota 2", "Mods: changes it."]],
  uptime: [["!uptime", "!uptime", "How long you have been live."]],
  top: [["!top", "!top", "This week's top KICKs senders."], ["!top ay", "!top month", "This month."], ["!top tüm", "!top all", "All time."]],
  komut: [["!komut ekle discord discord.gg/x", "!command add discord discord.gg/x", "Mods: adds !discord."], ["!komut sil discord", "!command remove discord", "Removes it."], ["!komut liste", "!command list", "Lists them."]],
  "zamanlayıcı": [["!zamanlayıcı ekle 30 Takip edin!", "!timer add 30 Follow the channel!", "Mods: every 30 minutes."], ["!zamanlayıcı liste", "!timer list", "Lists them."], ["!zamanlayıcı sil 2", "!timer remove 2", "Removes #2."]],
  anket: [["!anket Hangi hero? | Pudge | Invoker", "!poll Which hero? | Pudge | Invoker", "Mods: a chat poll; people vote 1 or 2."]],
  anketbitir: [["!anketbitir", "!pollend", "Mods: ends it and posts the results."]],
  katil: [["!katil", "!join", "Enters the open giveaway (no reply, once each)."]],
  cekilis: [
    ["!cekilis Steam kartı", "!giveaway Steam gift card", "Mods: opens a giveaway for that prize."],
    ["!cekilis cek", "!giveaway draw", "Picks the winner."],
    ["!cekilis yeniden", "!giveaway redraw", "Picks someone else."],
    ["!cekilis iptal", "!giveaway cancel", "Closes it without a winner."],
  ],
  isaret: [["!isaret rampage", "!mark rampage", "Mods: marks this moment of the stream."]],
  rank: [["!rank", "!rank", "Rank of the account you are on."], ["!rank smurf", "!rank smurf", "Another of your accounts."], ["!rank falcon", "!rank falcon", "A friend's rank."]],
  wl: [["!wl", "!wl", "Wins and losses this stream (or today)."]],
  "sonmaç": [["!sonmaç", "!lastgame", "Your last match: hero, KDA, result."]],
  parti: [["!parti", "!party", "Which account you are on and who with."]],
  hesap: [["!hesap", "!account", "A Dotabuff link to the account you are on."]],
  yasak: [["!yasak ekle <kelime>", "!banword add <word>", "Mods: bans a word."], ["!yasak sayı", "!banword count", "How many are banned."]],
  unut: [["!unut", "!forget", "CamelBot forgets you."], ["!unut @ali", "!forget @ali", "You: forgets ali."]],
  "hatırla": [["!hatırla", "!remember", "CamelBot remembers you again."]],
  durum: [["!durum", "!status", "Mods: is CamelBot healthy (AI, Kick, OBS)."]],
  sr: [["!sr tarkan kuzu kuzu", "!sr darude sandstorm", "Asks for a song by name."], ["!sr https://youtu.be/…", "!sr https://youtu.be/…", "Asks for that video."]],
  "sıra": [["!sıra", "!queue", "How many songs wait and the next three."]],
  "çalan": [["!çalan", "!np", "The playing song, who asked, and its link."]],
  "şarkımısil": [["!şarkımısil", "!wrongsong", "Takes your newest waiting request back."]],
  atla: [["!atla", "!skip", "Mods: skips the playing song."]],
  duraklat: [["!duraklat", "!pause", "Mods: pauses the music."]],
  devam: [["!devam", "!resume", "Mods: resumes it."]],
  ses: [["!ses 30", "!volume 30", "Mods: player volume 0–100."]],
  oylar: [["!oylar", "!votes", "The hero vote's standings."]],
  sesler: [["!sesler", "!voices", "The voice now, the menu, and how to switch it."]],
  "sesdeğiştir": [["!sesdeğiştir kazıcı", "!voice wizard", "Mods, you, or someone who just subscribed: switches the voice."]],
  "sessıfırla": [["!sessıfırla", "!voicereset", "Mods: back to CamelBot's own voice."]],
  stop: [["!stop tts", "!stop tts", "Only you: stops what CamelBot is reading aloud."]],
};

/** The built-in commands' Turkish names → their English ones: a chat in any language but Turkish uses the English. */
const COMMAND_EN: Record<string, string> = {
  komutlar: "commands",
  "bağla": "link",
  komut: "command",
  zar: "roll",
  "yazıtura": "coinflip",
  saat: "time",
  hava: "weather",
  "başlık": "title",
  kategori: "category",
  "zamanlayıcı": "timer",
  anket: "poll",
  anketbitir: "pollend",
  katil: "join",
  cekilis: "giveaway",
  isaret: "mark",
  "sonmaç": "lastgame",
  parti: "party",
  hesap: "account",
  yasak: "banword",
  unut: "forget",
  "hatırla": "remember",
  durum: "status",
  "sıra": "queue",
  "çalan": "np",
  "şarkımısil": "wrongsong",
  atla: "skip",
  duraklat: "pause",
  devam: "resume",
  ses: "volume",
  oylar: "votes",
  sesler: "voices",
  "sesdeğiştir": "voice",
  "sessıfırla": "voicereset",
  efektler: "sounds",
  efekt: "sfx",
  videolar: "videos",
};
const VERB_EN: Record<string, string> = { ekle: "add", sil: "remove", liste: "list", "sayı": "count" };

/** Help text as the chat knows it: in a chat that is not Turkish, the commands go by their English names. */
export function inChat(text: string, lang: string): string {
  if (lang === "tr") return text;
  return text.replace(/!([\p{L}\p{N}]+)(?![\p{L}\p{N}])(\s+(ekle|sil|liste|sayı)(?![\p{L}\p{N}]))?/gu, (all, name: string, verbPart?: string, verb?: string) => {
    const en = COMMAND_EN[name];
    if (!en) return all;
    return `!${en}${verbPart && verb ? verbPart.replace(verb, VERB_EN[verb] ?? verb) : ""}`;
  });
}

/** Words that differ by the PC's system are written "{{on Windows|on Linux}}"; this keeps the PC's side. */
export function forPc(text: string, system: "windows" | "linux"): string {
  return text.replace(/\{\{([^|{}]*)\|([^{}]*)\}\}/g, (_all, win: string, lin: string) => (system === "linux" ? lin : win));
}

/** A help entry with its command names as the chat knows them, and the words for the PC's system. */
export function entryInChat(e: HelpEntry, lang: string, system: "windows" | "linux" = "windows"): HelpEntry {
  const t = (s: string) => inChat(forPc(s, system), lang);
  return { ...e, title: t(e.title), body: e.body.map(t), ...(e.examples ? { examples: e.examples.map(([a, b]) => [t(a), t(b)] as [string, string]) } : {}) };
}

/** When something does not work. */
export const TROUBLE: Array<[string, string]> = [
  ["Something does not work and you do not know why", "Open Health check (Settings → System, or the tray icon's menu): it tests every part, says what is wrong and repairs it with one button where it can."],
  ["Kick has no Developer tab", "Turn on two-factor authentication first: kick.com → Settings → Security → Enable 2FA. The Developer tab shows after that."],
  ["Funnel does not turn on", "Tailscale asks once to allow Funnel for your account: press Allow Funnel on the setup screen, allow it on Tailscale's page, then press Turn on Funnel again."],
  ["“These settings belong to …” after signing in", "That channel belongs to another streamer. Add a channel for the new one (Settings → System → Channels, or the tray icon → Channel), then sign in there."],
  ["The window is closed but CamelBot still answers", "On purpose: StreamCamels keeps running in the {{taskbar tray|tray}}. Quit it from the tray icon's menu."],
  ["StreamCamels says its port is in use", "Another CamelBot is already running (an open StreamCamels, or npm start). Close that one, then open StreamCamels again."],
  ["Dota is not detected", "Settings → Dota: Connect Dota and Add the launch option, then restart Dota."],
  ["A donation shows or sounds twice", "BynoGame's own alert is still in OBS next to CamelBot's: Donations → Donation alert → Hide it in OBS (or Turn it off, when it is hidden but still running)."],
  ["Donations are not thanked", "Donations → Platforms: the platform must say Connected (BynoGame: Read from OBS), and Settings → Thanks and recap → Donations must be on."],
  ["CamelBot does not speak", "On stream it needs its own voice (Bot Voice screen), the ElevenLabs key, the alerts page in OBS, and room in Settings → Voice → ElevenLabs a month. In Discord voice it needs the free voice downloaded (Settings → Voice)."],
];
