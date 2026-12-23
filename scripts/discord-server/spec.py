"""The MCVC Games Discord server: one spec, two outputs (the review page and the bot's plan of orders)."""

TEAM, MODS, SUB, TESTER = "MCVC Team", "Moderator", "Kick Sub", "Tester"
PINGS, GAMENEWS, APPNEWS, DEV = "Stream Pings", "Game News", "App News", "Developer"

# Roles from highest to lowest (each new role is made below the ones before it).
ROLES = [
    {"name": TEAM, "color": "#E4322B", "hoist": True, "about": "The studio team",
     "rights": ["+KickMembers", "+BanMembers", "+ModerateMembers", "+ManageMessages", "+ManageThreads", "+ManageChannels", "+MoveMembers", "+MuteMembers", "+DeafenMembers", "+ManageNicknames", "+MentionEveryone", "+ViewAuditLog", "+ManageEvents"]},
    {"name": MODS, "color": "#B3202A", "hoist": True, "about": "Keeps chat and voice friendly",
     "rights": ["+KickMembers", "+BanMembers", "+ModerateMembers", "+ManageMessages", "+ManageThreads", "+MoveMembers", "+MuteMembers", "+ManageNicknames", "+ViewAuditLog"]},
    {"name": SUB, "color": "#53FC18", "hoist": True, "about": "Kick subs (given by CamelBot after /link)", "rights": [], "existing": True},
    {"name": TESTER, "color": "#F4F2EC", "hoist": True, "about": "Plays and uses our builds before release", "rights": []},
    {"name": PINGS, "color": None, "hoist": False, "about": "Pinged when Kaharamamm goes live", "rights": []},
    {"name": GAMENEWS, "color": None, "hoist": False, "about": "Pinged for game news", "rights": []},
    {"name": APPNEWS, "color": None, "hoist": False, "about": "Pinged for app news", "rights": []},
    {"name": DEV, "color": None, "hoist": False, "about": "Makes games, apps or art", "rights": []},
]

LINKS = """**MCVC Games**
🌐 Website: <https://mcvcgames.com>
🔴 Kaharamamm on Kick: <https://kick.com/mcvckaharamamm>
▶️ YouTube: <https://www.youtube.com/@MCVCGames>
𝕏 X: <https://x.com/MCVCGames>
📷 Instagram: <https://www.instagram.com/mcvcgames/>
🐪 StreamCamels (free, Windows and Linux): <https://github.com/kaharamamm/StreamCamels/releases>
🔗 Invite a friend: <https://discord.gg/7mhvsmBcZa>"""

WELCOME = """# Welcome to MCVC Games 🐪
The home of **MCVC Games** (our games and apps) and **Kaharamamm's stream** on Kick.

**Start here**
📜 Read the rules in <#rules>
🎭 Pick what you want to hear about under **Channels & Roles** (stream pings, game news, app news)
🔴 Watch live: <https://kick.com/mcvckaharamamm>
💎 Kick sub? Type `/link` in any chat channel and follow what CamelBot says: you get the **Kick Sub** role and the subs' channel
🤖 Talk to CamelBot: say its name in any channel

**Find your way**
🔴 **Stream**: stream chat, clips, schedule, ideas
💬 **Community**: general chat, media, gaming, discussions
🕹️ **MCVC Games**: devlog, our games and apps, suggestions, bug reports, help
🧑‍💻 **Creators**: show your work, share code and apps, get dev help
🧪 **Testing**: for testers of our builds

🌐 <https://mcvcgames.com>"""

RULES = """# Rules
**1. Be kind.** No harassment, hate, slurs or personal attacks. Disagree with ideas, not people.
**2. Keep it safe.** No NSFW, gore or illegal content. No sharing anyone's private information.
**3. No spam.** No floods, repeated messages, mass pings or unrelated ads. Your own work goes in **Creators**.
**4. Right place.** Use the channel that fits; bugs go in bug reports, questions in help.
**5. English** in the shared channels so everyone can follow.
**6. No cheats, cracks or stolen work.** Share only what you made or have the right to share.
**7. Spoilers** go behind spoiler tags (||like this||).
**8. Mods have the last word.** Problems with someone? Message a Moderator instead of arguing in public.
Discord's own rules apply too: <https://discord.com/terms> and <https://discord.com/guidelines>"""

OPENING = """# The new MCVC Games server is open 🎉
Everything in one place: Kaharamamm's stream, our games, our apps, devlogs, and a home for people who make things.
🎭 Pick your pings under **Channels & Roles** · 💎 Kick subs: `/link` · 🌐 <https://mcvcgames.com>"""

TESTING = """# How testing works 🧪
Testers try our games and apps before release.
📥 New builds and how to get them: <#test-builds>
🐞 Found a problem? A post in <#tester-bugs> with what you did, what happened and what you expected.
🤫 Builds and what you see here stay here until we announce them.
A friend wants to test too? Send them to <#become-a-tester>."""

# (kind, name, options) per category; "access" applies to the category and every channel in it.
CATEGORIES = [
    {"name": "📌 START HERE", "access": None, "channels": [
        {"kind": "text", "name": "👋・welcome", "readonly": [TEAM], "topic": "Start here: what this server is and how to find your way.", "posts": [{"text": WELCOME, "pin": True}]},
        {"kind": "text", "name": "📜・rules", "readonly": [TEAM], "topic": "The server's rules.", "posts": [{"text": RULES, "pin": True}]},
        {"kind": "announcement", "name": "📢・announcements", "readonly": [TEAM], "topic": "Studio and stream news. Follow it to get it in your own server.", "posts": [{"text": OPENING}]},
        {"kind": "text", "name": "🔗・links", "readonly": [TEAM], "topic": "Our site, stream, socials and apps.", "posts": [{"text": LINKS, "pin": True}]},
    ]},
    # The streamer's own voice channel, first among the voice channels (owner, 19 Dec 2026: "where is my throne ? i do
    # not want live Live with Kaharamamm stuff"; picked "👑・The Throne" in its own category on top). Everyone may join
    # and listen; the team, mods and Kick subs may talk (owner: "Keep team, mods, subs").
    {"name": "👑 THRONE", "access": None, "channels": [
        {"kind": "text", "name": "👑・throne-chat", "topic": "Chat with whoever is in The Throne."},
        {"kind": "voice", "name": "👑・The Throne", "readonly": [TEAM, MODS, SUB]},
    ]},
    {"name": "🔴 KAHARAMAMM'S STREAM", "access": None, "channels": [
        {"kind": "announcement", "name": "🔴・live-now", "readonly": [TEAM], "topic": "CamelBot posts here when Kaharamamm goes live on Kick."},
        {"kind": "text", "name": "💬・stream-chat", "topic": "Talk about the stream, live or not."},
        {"kind": "text", "name": "🎬・clips", "topic": "Your best clips and moments from the stream."},
        {"kind": "text", "name": "📅・schedule", "readonly": [TEAM], "topic": "When the next streams are."},
        {"kind": "forum", "name": "💡・stream-ideas", "tags": ["Game", "Event", "Format", "Planned", "Done"], "topic": "Ideas for the stream: games to play, events, formats. One idea per post."},
        {"kind": "text", "name": "💎・kick-subs", "private": [SUB, TEAM, MODS], "topic": "For Kick subs. Link your account with /link to get in."},
    ]},
    {"name": "💬 COMMUNITY", "access": None, "channels": [
        {"kind": "text", "name": "💬・general", "topic": "Anything goes (within the rules)."},
        {"kind": "text", "name": "🖼️・media", "topic": "Pictures, videos and memes."},
        {"kind": "text", "name": "🎮・gaming", "topic": "What are you playing?"},
        {"kind": "forum", "name": "🗣️・discussions", "tags": ["Games", "Tech", "Dev", "Stream", "Off-topic"], "topic": "Longer talks on one subject, one post each."},
        {"kind": "text", "name": "🤖・camelbot", "topic": "Talk to CamelBot: say its name. It remembers you."},
    ]},
    {"name": "🕹️ MCVC GAMES", "access": None, "channels": [
        {"kind": "announcement", "name": "🛠️・devlog", "readonly": [TEAM], "topic": "What we are building, as we build it."},
        # The "Become a tester" button is posted here by the app (AUTOMATIC below), not by the plan.
        {"kind": "text", "name": "🧪・become-a-tester", "readonly": [TEAM], "topic": "Want to try our games and apps before everyone else? Press the button."},
        {"kind": "forum", "name": "🎮・games", "readonly": [TEAM], "tags": ["Released", "In testing", "In development", "Android", "PC"], "topic": "One post per MCVC game. Reply with your thoughts.",
         "posts": [{"title": "Arcanomaly", "tags": "In testing, Android", "text": "**Arcanomaly**: survive the horde, bend time, and hunt the one who killed your kingdom.\nThe closed test is live on Google Play, with online leaderboards and Tower seasons.\n🌐 <https://mcvcgames.com/arcanomaly>"}]},
        {"kind": "forum", "name": "🧰・apps", "readonly": [TEAM], "tags": ["Windows", "Linux", "Free", "In testing", "In development"], "topic": "One post per MCVC app. Reply with questions and ideas.",
         "posts": [
             {"title": "StreamCamels", "tags": "Windows, Linux, Free", "text": "**StreamCamels**: an app for Kick streamers, with CamelBot, an AI chat bot that talks, moderates and runs your stream.\n⬇️ <https://github.com/kaharamamm/StreamCamels/releases>"},
             {"title": "Lore-Forge", "tags": "Free", "text": "**Lore-Forge**: write your game worlds and catch the contradictions. A free, offline desktop app for the worlds, lore and stories of your games.\n🌐 <https://mcvcgames.com>"},
             {"title": "SpectraStage", "tags": "", "text": "**SpectraStage**: run, automate and watch interactive livestream experiences across streaming platforms, from one local app.\n🌐 <https://mcvcgames.com>"},
             {"title": "Conclavier", "tags": "Windows, Free", "text": "**Conclavier**: Claude, ChatGPT and Gemini in one room: brainstorm with all of them, then let one lead the others while they build it. On your own plans.\n⬇️ <https://github.com/kaharamamm/Conclavier/releases>"},
         ]},
        {"kind": "forum", "name": "💡・suggestions", "tags": ["Game", "App", "Server", "Planned", "Done"], "topic": "One idea per post. Search first, then upvote with a reaction."},
        {"kind": "forum", "name": "🐞・bug-reports", "tags": ["Arcanomaly", "StreamCamels", "Lore-Forge", "SpectraStage", "Conclavier", "Other", "Fixed"], "topic": "One bug per post: what you did, what happened, what you expected, your version and device."},
        {"kind": "forum", "name": "❓・help", "tags": ["Install", "Setup", "Account", "Other", "Solved"], "topic": "Stuck? Ask here, one question per post."},
    ]},
    {"name": "🧑‍💻 CREATORS", "access": None, "channels": [
        {"kind": "forum", "name": "🏆・showcase", "tags": ["Game", "Art", "3D", "Music", "Video", "App"], "topic": "Show what you made. One project per post; updates go in its post."},
        {"kind": "forum", "name": "💻・code-sharing", "tags": ["C#", "Unity", "TypeScript", "Python", "Other"], "topic": "Snippets, tools and tricks. Use code blocks."},
        {"kind": "forum", "name": "📦・app-sharing", "tags": ["Windows", "Linux", "Android", "Web", "Tool"], "topic": "Apps and tools you made. Say what it does and link it."},
        {"kind": "forum", "name": "🧠・dev-help", "tags": ["Unity", "Code", "Art", "Audio", "Solved"], "topic": "Ask other makers. Show what you tried."},
        {"kind": "text", "name": "🎨・art-and-design", "topic": "Art, design and works in progress."},
    ]},
    {"name": "🧪 TESTING", "access": [TESTER, TEAM, MODS], "channels": [
        {"kind": "text", "name": "📋・tester-info", "private": [f"{TESTER}: read", TEAM, MODS], "topic": "How testing works.", "posts": [{"text": TESTING, "pin": True}]},
        {"kind": "forum", "name": "📥・test-builds", "private": [f"{TESTER}: read", TEAM, MODS], "tags": ["Arcanomaly", "StreamCamels", "Lore-Forge", "SpectraStage", "Conclavier"], "topic": "One post per build: what to test and how to get it. Reply with what you found."},
        {"kind": "text", "name": "🧪・tester-chat", "topic": "Talk with other testers and the team."},
        {"kind": "forum", "name": "🐞・tester-bugs", "tags": ["Arcanomaly", "StreamCamels", "Lore-Forge", "SpectraStage", "Conclavier", "Fixed"], "topic": "Bugs in test builds, one per post."},
        {"kind": "voice", "name": "🧪・Tester Voice"},
    ]},
    {"name": "🔊 VOICE", "access": None, "channels": [
        {"kind": "voice", "name": "🛋️・Lounge"},
        {"kind": "voice", "name": "🎮・Gaming 1"},
        {"kind": "voice", "name": "🎮・Gaming 2"},
        {"kind": "voice", "name": "⚔️・Dota 2"},
        {"kind": "stage", "name": "🎤・Stage"},
        {"kind": "voice", "name": "💤・AFK"},
    ]},
    {"name": "🛡️ STAFF", "access": [TEAM, MODS], "channels": [
        {"kind": "text", "name": "🛡️・mod-chat", "topic": "Team and moderators only."},
        {"kind": "text", "name": "📒・mod-updates", "topic": "Discord's own news for server staff."},
        {"kind": "text", "name": "🧪・tester-requests", "topic": "Tester requests: Approve or Decline."},
        {"kind": "voice", "name": "🛡️・Staff Voice"},
    ]},
]

SETTINGS_1 = ["rules: rules", "updates: mod-updates", "verification: medium", "community: on"]
SETTINGS_2 = ["afk: AFK", "afk timeout: 900", "system: welcome", "notifications: mentions", "filter: all",
              "description: MCVC Games and Kaharamamm's stream: our games and apps, devlogs, showcases and a home for makers."]
ONBOARDING = ("What brings you here?", ["Kaharamamm's streams -> Stream Pings", "MCVC games -> Game News", "Our apps -> App News", "I make games, apps or art -> Developer"])

# What the app does on this server by itself (Settings → Discord), by channel and role name; `build.py settings
# out/layout-after.json` turns it into the PATCH /api/settings/discord body with ids. Owner, 19 Dec 2026: testers
# "Apply, team approves"; release posts, new products added, Kick clips posted, sub thanks on Discord. The products'
# texts are the forum posts above, word for word, so syncing changes nothing; links are inside the texts.
REPOS = {"StreamCamels": "kaharamamm/StreamCamels", "Lore-Forge": "kaharamamm/Lore-Forge"}
AUTOMATIC = {
    "language": "en",
    "testers": {"role": TESTER, "requests": "🧪・tester-requests", "welcome": "🧪・tester-chat", "button": "🧪・become-a-tester"},
    "games_forum": "🎮・games", "apps_forum": "🧰・apps",
    "tag_forums": ["📥・test-builds", "🐞・tester-bugs", "🐞・bug-reports"],
    "releases": "🛠️・devlog", "games_ping": GAMENEWS, "apps_ping": APPNEWS, "test_builds": "📥・test-builds",
    "clips": "🎬・clips", "thanks": "💬・stream-chat",
}
