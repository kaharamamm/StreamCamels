import "./fonts";
import "./overlay.css";
import { connect, el, messageNodes, say, type ChatLine, type OverlayConfig } from "./common";

const list = document.getElementById("chat") as HTMLElement;
let cfg: OverlayConfig | undefined;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
/** The streamer's badge is a word in the chat language; the others read the same in both. */
const BADGE: Record<string, string> = { moderator: "MOD", vip: "VIP", og: "OG", subscriber: "SUB" };

function remove(id: number): void {
  const node = list.querySelector<HTMLElement>(`[data-id="${id}"]`);
  clearTimeout(timers.get(id));
  timers.delete(id);
  if (!node) return;
  node.classList.add("out");
  setTimeout(() => node.remove(), 400);
}

function add(line: ChatLine): void {
  if (line.deleted || !cfg) return;
  // A line that came live while the history was loading is in both: shown once.
  if (list.querySelector(`[data-id="${line.id}"]`)) return;
  const row = el("div", `line${line.bot ? " bot" : ""}`);
  row.dataset.id = String(line.id);
  const badge = line.role === "patron" ? say(cfg, "overlay.chat.streamer") : line.role ? BADGE[line.role] : undefined;
  if (badge && !line.bot) row.append(el("span", `badge b-${line.role}`, badge));
  row.append(el("span", "who", line.username), " ");
  const text = el("span", "text");
  text.append(...messageNodes(line.content));
  row.append(text);
  list.append(row);
  // Keep the newest lines only.
  const rows = list.querySelectorAll<HTMLElement>(".line:not(.out)");
  for (let i = 0; i < rows.length - cfg.chatLines; i++) remove(Number(rows[i]?.dataset.id));
  if (cfg.chatSeconds > 0) timers.set(line.id, setTimeout(() => remove(line.id), cfg.chatSeconds * 1000));
}

connect({
  settings: (c) => {
    const first = !cfg;
    cfg = c;
    if (first) {
      void fetch(`/api/overlay/chat?limit=${c.chatLines}`)
        .then((r) => r.json() as Promise<ChatLine[]>)
        .then((lines) => {
          for (const l of lines) add(l);
        })
        .catch(() => undefined);
    }
  },
  chat: ({ change, entry }) => {
    if (change === "add") add(entry);
    else if (entry.deleted) remove(entry.id);
  },
});
