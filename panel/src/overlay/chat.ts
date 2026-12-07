import "@fontsource/inter/500.css";
import "@fontsource/inter/700.css";
import "@fontsource/space-grotesk/700.css";
import "./overlay.css";
import { connect, el, messageNodes, type ChatLine, type OverlayConfig } from "./common";

const list = document.getElementById("chat") as HTMLElement;
let cfg: OverlayConfig | undefined;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const BADGE: Record<string, string> = { patron: "YAYINCI", moderator: "MOD", vip: "VIP", og: "OG", subscriber: "SUB" };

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
  const row = el("div", `line${line.bot ? " bot" : ""}`);
  row.dataset.id = String(line.id);
  const badge = line.role ? BADGE[line.role] : undefined;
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

function applyTheme(): void {
  document.body.classList.toggle("sand", cfg?.theme === "sand-banner");
}

connect({
  settings: (c) => {
    const first = !cfg;
    cfg = c;
    applyTheme();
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
