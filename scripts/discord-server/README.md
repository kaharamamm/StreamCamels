# Building a Discord server with CamelBot (no AI)

A whole server (roles, categories, channels, forums and their tags, who sees what, pinned posts, Community, the join
screen) written as one list of CamelBot's own Discord orders and run by the app without the AI, so it costs no AI
tokens. The orders are the same ones the AI gives when the streamer asks by voice or text, so whatever a plan does,
CamelBot can also do on request. Decision: docs/DECISIONS.md, 19 Dec 2026 ("Voice yes, big orders, and building a whole
server without the AI").

| File | What |
|---|---|
| `spec.py` | The server: roles (top to bottom), categories and their channels, topics, forum tags, posts, settings and the join-screen question. This one is the MCVC Games server (owner-approved 19 Dec 2026). |
| `build.py` | Turns the spec into `out/plan.json` (the orders, in a safe order) and `out/review.html` (a picture of the planned server to show before building). |
| `out/` | Generated, not in git. |

## Steps

The app must run (`http://127.0.0.1:3000`, every request with the header `x-camelbot: panel`) and CamelBot must be on
the server with its role at the top of the role list.

1. Read the server: `curl -H "x-camelbot: panel" http://127.0.0.1:3000/api/discord/layout > scripts/discord-server/out/layout.json`.
   It gives `text` (the server as CamelBot sees it), `channels` (id, name, type, parent) and `roles` (id, name, member
   count, `managed` for bot roles, `editable` = below CamelBot's role).
2. Only when the old server should be cleared, add to that file:
   - `"reuse": {"Kick Sub": "<id>", "Moderator": "<id>"}`: existing roles that become a role of the spec, keeping their
     id and members. Always reuse the Kick sub role (Settings → Discord's sub role; linked subs and CamelBot's settings
     point at it). Reuse any role people already have that maps to a new one (the MCVC Games server reused its 18-member
     mod role as Moderator).
   - `"keep": [role ids]`: roles left as they are (other bots' roles).
   - `"owner": "king"`: gives the streamer the team role.
   Every channel and every other role CamelBot can manage is deleted (bot roles and roles above CamelBot's stay). The
   messages are gone for good, and people lose deleted roles: list the roles with their member counts (from the layout)
   and get the streamer's yes for exactly that first.
3. `python -X utf8 scripts/discord-server/build.py scripts/discord-server/out/layout.json` (leave the file out to only build).
4. Show `out/review.html` and get the streamer's OK on the layout.
5. Check without changing anything: `POST /api/discord/plan` with `{"actions": <plan.json's actions>, "apply": false}`.
   Each step comes back `ok` or with the reason (a missing channel or role). Fix the spec until every step is ok.
6. Run it: the same with `"apply": true`. Steps run in order; a failed step is reported and the rest go on. Read the
   result's `failed` list, then `GET /api/discord/layout` again to check.
7. What the app does by itself (spec.py's `AUTOMATIC`: tester requests, the games and apps, release, clip and sub
   thanks posts, the posts' language): save the new layout as `out/layout-after.json`, run
   `python -X utf8 scripts/discord-server/build.py settings scripts/discord-server/out/layout-after.json`, then send
   `out/settings.json` with `PATCH /api/settings/discord` (each nested object is whole, so nothing else is reset; the
   live message is not in it), `POST /api/discord/studio/sync` (posts and tags; with the spec's texts it changes
   nothing), and `POST /api/discord/testers/button` with `out/button.json` (the "Become a tester" button). Send curl
   bodies with `--data-binary @file`: emoji in a command line get mangled on Windows.

## Order inside a plan (why build.py sorts it so)

- Roles first, top to bottom: Discord puts each new role at the bottom, so making them in order keeps the order.
- All categories, then the plain text channels Community needs (rules and an updates channel) and the ones that must
  stay above them, then `community: on`. Announcement and stage channels need Community; forums come after it too.
- Every other channel in order, each followed by its topic and forum tags (channels are added at the bottom of their
  category, so no moving is needed).
- Who sees what after a category's channels exist: a private category sets its channels too; single channels after.
  `Role: read` lets a role see and read but not write (forum replies stay open).
- Posts last, when every channel exists: `<#channel name>` in a post becomes a link to that channel.
- Reused roles are named by their id in the whole plan, because they still have their old names when the plan is checked.

## Orders a plan can use

`discord_create_channel` (text, voice, category, forum, announcement, stage), `discord_delete_channel`,
`discord_edit_channel` (name, topic, tags, limit, slowmode, category, position), `discord_channel_access` (private,
readonly, public), `discord_create_role`, `discord_edit_role` (name, color, separate, mention, position),
`discord_role_rights`, `discord_delete_role`, `discord_give_role`, `discord_say` (pin, forum posts with title and tags),
`discord_server_settings` (name, afk, system, verification, notifications, filter, rules, updates, description,
community) and `discord_onboarding`. Their exact options are in `src/brain/persona.ts` (the order list the AI reads);
the code is `DiscordBot.run` and `DiscordBot.check` in `src/discord/discord.ts`.
