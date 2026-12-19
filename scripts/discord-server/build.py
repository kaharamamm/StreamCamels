"""Builds out/plan.json (CamelBot's orders) and out/review.html (a picture of the planned server) from spec.py.

python -X utf8 scripts/discord-server/build.py [out/layout.json]
python -X utf8 scripts/discord-server/build.py settings out/layout-after.json   (out/settings.json from AUTOMATIC)

layout.json is GET /api/discord/layout with fields added by hand (see plan()). With it, the plan first deletes every
channel and every other role. Without it, the plan only builds. See README.md here.
"""
import html, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from spec import *  # noqa

HERE = Path(__file__).parent / "out"
HERE.mkdir(exist_ok=True)
def act(type, target=None, text=None, options=None):
    return {"type": type, "target": target, "text": text, "minutes": None, "options": options}

def plan(layout=None):
    """The orders, in a safe order. layout = GET /api/discord/layout plus, by hand: "reuse" {role name in the spec:
    id of an existing role that becomes it, keeping its members}, "keep" [ids of other roles to leave alone] and
    "owner" ("king": give the streamer the team role). With a layout, every channel and every other role goes first."""
    out = []
    reuse = (layout or {}).get("reuse", {})
    if layout:
        # Old channels: categories (their channels go with them), then loose ones, by id (names repeat).
        cats = [c for c in layout["channels"] if c["type"] == "GuildCategory"]
        cat_ids = {c["id"] for c in cats}
        for c in cats: out.append(act("discord_delete_channel", c["id"]))
        for c in layout["channels"]:
            if c["type"] != "GuildCategory" and c["parent"] not in cat_ids: out.append(act("discord_delete_channel", c["id"]))
        for r in layout["roles"]:
            # Bot roles and roles above CamelBot's cannot be deleted by it.
            if r["managed"] or not r["editable"] or r["id"] in reuse.values() or r["id"] in layout.get("keep", []): continue
            out.append(act("discord_delete_role", r["id"]))
    # Roles: each new one is made at the bottom, so making them top-down keeps their order. A reused role keeps its id
    # and members (the Kick sub role: CamelBot's settings and the linked subs point at it); it gets the new name.
    for r in ROLES:
        if r["name"] in reuse: out.append(act("discord_edit_role", r["name"], None, [f"name: {r['name']}"]))
        elif not r.get("existing"): out.append(act("discord_create_role", r["color"], r["name"]))
        opts = [f"separate: {'on' if r['hoist'] else 'off'}"] + ([f"color: {r['color']}"] if (r.get("existing") or r["name"] in reuse) and r["color"] else [])
        out.append(act("discord_edit_role", r["name"], None, opts))
        # New roles start with Discord's default rights, which include mentioning @everyone.
        rights = r["rights"] + (["-Administrator", "-ManageGuild", "-ManageRoles", "-MentionEveryone"] if r["name"] in reuse and r["name"] != TEAM else []) + (["-MentionEveryone"] if not r["rights"] and r["name"] not in reuse else [])
        if rights: out.append(act("discord_role_rights", r["name"], None, rights))
    out.append(act("discord_edit_role", TEAM, None, [f"position: above {MODS}"]))
    out.append(act("discord_edit_role", SUB, None, [f"position: below {MODS}"]))
    for r in (PINGS, GAMENEWS, APPNEWS): out.append(act("discord_edit_role", r, None, ["mention: on"]))
    out.append(act("discord_role_rights", "everyone", None, ["-MentionEveryone", "-Administrator", "-ManageGuild", "-ManageRoles", "-ManageChannels"]))
    # Categories first, in order; then the plain text channels Community needs (and those above them); then Community.
    for c in CATEGORIES: out.append(act("discord_create_channel", "category", c["name"]))
    first = {"👋・welcome": "📌 START HERE", "📜・rules": "📌 START HERE", "🛡️・mod-chat": "🛡️ STAFF", "📒・mod-updates": "🛡️ STAFF"}
    # Read-only on a voice channel: everyone may join and listen, the roles named may talk.
    for name, cat in first.items(): out.append(act("discord_create_channel", "text", name, [cat]))
    out.append(act("discord_server_settings", None, None, SETTINGS_1))
    # Every other channel, in order (each is added at the bottom of its category), with its topic and tags.
    for c in CATEGORIES:
        for ch in c["channels"]:
            if ch["name"] not in first: out.append(act("discord_create_channel", ch["kind"], ch["name"], [c["name"]]))
            opts = ([f"topic: {ch['topic']}"] if ch.get("topic") and ch["kind"] in ("text", "announcement", "forum") else []) + ([f"tags: {', '.join(ch['tags'])}"] if ch.get("tags") else [])
            if opts: out.append(act("discord_edit_channel", ch["name"], None, opts))
    # Discord puts new announcement and stage channels at the top of their list: move each under the channel before it.
    for c in CATEGORIES:
        for before, ch in zip(c["channels"], c["channels"][1:]):
            if ch["kind"] in ("announcement", "stage"): out.append(act("discord_edit_channel", ch["name"], None, [f"position: below {before['name']}"]))
    # Who sees what: the category first (it sets its channels too), then single channels.
    for c in CATEGORIES:
        if c["access"]: out.append(act("discord_channel_access", c["name"], "private", c["access"]))
        for ch in c["channels"]:
            if ch.get("private"): out.append(act("discord_channel_access", ch["name"], "private", ch["private"]))
            if ch.get("readonly"): out.append(act("discord_channel_access", ch["name"], "readonly", ch["readonly"]))
    # Posts, once every channel exists (<#name> links need them).
    for c in CATEGORIES:
        for ch in c["channels"]:
            for p in ch.get("posts", []):
                if "title" in p: out.append(act("discord_say", ch["name"], p["text"], [f"title: {p['title']}"] + ([f"tags: {p['tags']}"] if p.get("tags") else [])))
                else: out.append(act("discord_say", ch["name"], p["text"], ["pin"] if p.get("pin") else None))
    out.append(act("discord_server_settings", None, None, SETTINGS_2))
    out.append(act("discord_onboarding", None, ONBOARDING[0], ONBOARDING[1]))
    if layout and layout.get("owner"): out.append(act("discord_give_role", layout["owner"], TEAM))
    # Reused roles are named by id in the whole plan: they still have their old names when the plan is checked.
    def by_id(v):
        if v in reuse: return reuse[v]
        for name, rid in reuse.items():
            v = re.sub(rf"((?:above|below) |-> ){re.escape(name)}$", rf"\g<1>{rid}", v)
            if v.endswith(f"{name}: read"): v = v.replace(f"{name}: read", f"{rid}: read")
        return v
    for x in out:
        if x["type"] in ("discord_edit_role", "discord_role_rights", "discord_delete_role"): x["target"] = by_id(x["target"])
        if x["type"] == "discord_give_role": x["text"] = by_id(x["text"])
        if x["options"] and x["type"] in ("discord_channel_access", "discord_onboarding", "discord_edit_role"): x["options"] = [by_id(o) for o in x["options"]]
    return out

KIND = {"text": "#", "announcement": "📣", "forum": "▤", "voice": "🔊", "stage": "🎙"}
def esc(s): return html.escape(s)
def md(s):
    s = esc(s)
    s = re.sub(r"^# (.+)$", r"<b class=h>\1</b>", s, flags=re.M)
    s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
    s = re.sub(r"`(.+?)`", r"<code>\1</code>", s)
    s = re.sub(r"&lt;#([^&]+)&gt;", r"<span class=ment>#\1</span>", s)
    s = re.sub(r"&lt;(https?://[^&]+)&gt;", r"<span class=lnk>\1</span>", s)
    return s.replace("\n", "<br>")

def review():
    side = []
    for c in CATEGORIES:
        lock = " 🔒" if c["access"] else ""
        side.append(f'<div class=cat>{esc(c["name"])}{lock}</div>')
        for ch in c["channels"]:
            k = ch["kind"]
            name = ch["name"].split("・", 1)[-1]
            emoji = ch["name"].split("・", 1)[0] if "・" in ch["name"] else ""
            badge = []
            if ch.get("private"): badge.append("🔒")
            if ch.get("readonly"): badge.append("read-only")
            side.append(f'<div class=ch><span class=k>{KIND[k]}</span>{esc(emoji)}・{esc(name)}<span class=b>{" · ".join(badge)}</span></div>')
    roles = "".join(f'<div class=role><i style="background:{r["color"] or "#80848e"}"></i><span style="color:{r["color"] or "#dbdee1"}">{esc(r["name"])}</span><em>{esc(r["about"])}</em></div>' for r in ROLES)
    forums = []
    for c in CATEGORIES:
        for ch in c["channels"]:
            if ch["kind"] == "forum":
                forums.append(f'<div class=forum><b>{esc(ch["name"])}</b><div class=tags>{"".join(f"<span>{esc(t)}</span>" for t in ch["tags"])}</div></div>')
    q, answers = ONBOARDING
    join = "".join(f'<div class=ans>{esc(a.split(" -> ")[0])}<em>gives {esc(a.split(" -> ")[1])}</em></div>' for a in answers)
    css = """
*{box-sizing:border-box}body{margin:0;background:#1e1f22;color:#dbdee1;font:14px/1.45 "Segoe UI",system-ui,sans-serif}
header{padding:28px 32px 8px}header h1{margin:0;font-size:22px;color:#f2f3f5;font-weight:600}header p{margin:6px 0 0;color:#949ba4}
.grid{display:grid;grid-template-columns:300px 1fr 1fr;gap:20px;padding:20px 32px 40px;align-items:start}
.panel{background:#2b2d31;border-radius:8px;padding:14px 10px}.panel h2{margin:2px 8px 10px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#E4322B}
.server{display:flex;align-items:center;gap:10px;padding:4px 8px 12px;border-bottom:1px solid #1f2023;margin-bottom:6px}.server b{color:#f2f3f5}.logo{width:32px;height:32px;border-radius:8px;background:#0F0F0F;color:#F4F2EC;font:700 10px/32px "Segoe UI";text-align:center;text-shadow:1px 1px 0 #E4322B}
.cat{margin:14px 8px 4px;font-size:11.5px;font-weight:700;letter-spacing:.03em;color:#949ba4}
.ch{display:flex;align-items:center;gap:4px;padding:3px 8px;border-radius:4px;color:#b5bac1;white-space:nowrap}.ch:hover{background:#35373c}
.k{width:18px;color:#80848e;text-align:center;font-size:13px}.b{margin-left:auto;font-size:10.5px;color:#80848e}
.role{display:grid;grid-template-columns:14px 140px 1fr;align-items:center;gap:8px;padding:5px 8px}.role i{width:12px;height:12px;border-radius:50%}.role span{font-weight:600}.role em{font-style:normal;color:#949ba4;font-size:12.5px}
.post{background:#313338;border-radius:6px;padding:12px 14px;margin:0 6px 12px;font-size:13.5px;overflow-wrap:anywhere}.grid>*{min-width:0}.post .h{font-size:16px;color:#f2f3f5}
code{background:#1e1f22;padding:1px 4px;border-radius:3px;font-size:12.5px}.ment{color:#c9cdfb;background:#3c4270;padding:0 3px;border-radius:3px}.lnk{color:#00a8fc}
.forum{padding:8px;border-bottom:1px solid #1f2023}.forum b{color:#f2f3f5;font-weight:600}.tags{margin-top:5px;display:flex;flex-wrap:wrap;gap:5px}.tags span{background:#3f4147;border-radius:10px;padding:1px 8px;font-size:12px;color:#dbdee1}
.join{margin:0 6px 12px}.join .q{color:#f2f3f5;font-weight:600;margin-bottom:8px}.ans{display:flex;justify-content:space-between;background:#313338;border:1px solid #3f4147;border-radius:6px;padding:9px 12px;margin-bottom:6px}.ans em{font-style:normal;color:#949ba4;font-size:12px}
.note{margin:4px 8px 10px;color:#949ba4;font-size:12.5px}
@media(max-width:900px){.grid{grid-template-columns:1fr;padding:12px}header{padding:18px 14px 0}}
"""
    welcome = next(p["text"] for c in CATEGORIES for ch in c["channels"] if ch["name"] == "👋・welcome" for p in ch["posts"])
    return f"""<!DOCTYPE html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>MCVC Games server plan</title><style>{css}</style></head><body>
<header><h1>MCVC Games: the new server</h1><p>{sum(len(c["channels"]) for c in CATEGORIES)} channels in {len(CATEGORIES)} categories, {len(ROLES)} roles, Community on. 🔒 = only some roles see it.</p></header>
<div class=grid>
<div class=panel><div class=server><div class=logo>MCVC</div><b>MCVC Games</b></div>{"".join(side)}</div>
<div><div class=panel><h2>Roles</h2>{roles}<p class=note>Testers see 🧪 TESTING; Kick subs see 💎 kick-subs; the team and mods see 🛡️ STAFF. The four bottom roles are picked on the join screen.</p></div>
<div class=panel style="margin-top:20px"><h2>Join screen</h2><div class=join><div class=q>{esc(q)} <span style="color:#949ba4;font-weight:400">(pick any)</span></div>{join}</div></div>
<div class=panel style="margin-top:20px"><h2>Forums and their tags</h2>{"".join(forums)}</div></div>
<div class=panel><h2>👋 welcome (pinned)</h2><div class=post>{md(welcome)}</div><h2>📜 rules (pinned)</h2><div class=post>{md(RULES)}</div><h2>🧰 apps: one post each</h2><div class=post>{md(next(p for c in CATEGORIES for ch in c["channels"] if ch["name"]=="🧰・apps" for p in ch["posts"])["text"])}</div></div>
</div></body></html>"""

def settings(layout):
    """The PATCH /api/settings/discord body for AUTOMATIC, with the ids of the built server (GET /api/discord/layout)."""
    ch = {c["name"]: c["id"] for c in layout["channels"]}
    role = {r["name"]: r["id"] for r in layout["roles"]}
    a = AUTOMATIC
    posts = [(ch_["kind"], p) for c in CATEGORIES for ch_ in c["channels"] if ch_["name"] in (a["games_forum"], a["apps_forum"]) for p in [dict(x, forum=ch_["name"]) for x in ch_.get("posts", [])]]
    products = [{"name": p["title"], "kind": "game" if p["forum"] == a["games_forum"] else "app", "text": p["text"], "link": "", "repo": REPOS.get(p["title"], "")} for _, p in posts]
    t = a["testers"]
    return {
        "language": a["language"],
        "testers": {"enabled": True, "roleId": role[t["role"]], "requestsChannelId": ch[t["requests"]], "welcomeChannelId": ch[t["welcome"]]},
        "studio": {"products": products, "gamesForumId": ch[a["games_forum"]], "appsForumId": ch[a["apps_forum"]], "tagForumIds": [ch[n] for n in a["tag_forums"]],
                   "releases": True, "releasesChannelId": ch[a["releases"]], "gamesMention": role[a["games_ping"]], "appsMention": role[a["apps_ping"]], "testBuildsForumId": ch[a["test_builds"]]},
        "clips": {"enabled": True, "channelId": ch[a["clips"]]},
        "thanks": {"enabled": True, "channelId": ch[a["thanks"]]},
    }, ch[t["button"]]

if __name__ == "__main__" and len(sys.argv) > 2 and sys.argv[1] == "settings":
    body, button = settings(json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")))
    (HERE / "settings.json").write_text(json.dumps(body, ensure_ascii=False, indent=1), encoding="utf-8")
    (HERE / "button.json").write_text(json.dumps({"channelId": button}), encoding="utf-8")
    print(f"{len(body['studio']['products'])} products; out/settings.json and out/button.json written")
    sys.exit(0)

if __name__ == "__main__":
    layout = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")) if len(sys.argv) > 1 else None
    p = plan(layout)
    (HERE / "plan.json").write_text(json.dumps({"actions": p}, ensure_ascii=False, indent=1), encoding="utf-8")
    (HERE / "review.html").write_text(review(), encoding="utf-8")
    print(len(p), "steps")
