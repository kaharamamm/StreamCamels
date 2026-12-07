/**
 * Valve's KeyValues text ("VDF": Steam's localconfig.vdf, loginusers.vdf). Read with the positions of every key,
 * value and brace, so CamelBot can change one value or add one entry and leave the rest of the file byte for byte.
 */

export interface VdfNode {
  key: string;
  /** Raw text between the value's quotes (escapes kept), for a key with a value. */
  value?: string;
  valueStart?: number;
  valueEnd?: number;
  children?: VdfNode[];
  /** Positions of the "{" and "}" of a block. */
  open?: number;
  close?: number;
  /** Where the line holding the key starts. */
  lineStart: number;
}

interface Token {
  kind: "str" | "open" | "close";
  text: string;
  start: number;
  end: number;
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "{" || c === "}") {
      out.push({ kind: c === "{" ? "open" : "close", text: c, start: i, end: i + 1 });
      i++;
    } else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out.push({ kind: "str", text: text.slice(i + 1, j), start: i + 1, end: j });
      i = j + 1;
    } else if (c === "[") {
      // Platform conditions like [$WIN32] belong to the entry before them; skip.
      while (i < text.length && text[i] !== "]") i++;
      i++;
    } else if (/\s/.test(c)) {
      i++;
    } else {
      let j = i;
      while (j < text.length && !/[\s{}"]/.test(text[j]!)) j++;
      out.push({ kind: "str", text: text.slice(i, j), start: i, end: j });
      i = j;
    }
  }
  return out;
}

const lineStartOf = (text: string, pos: number) => text.lastIndexOf("\n", pos - 1) + 1;

/** The top-level entries of a VDF text. Throws on text that is not VDF. */
export function parseVdf(text: string): VdfNode[] {
  const tokens = tokenize(text);
  let p = 0;
  const block = (depth: number): VdfNode[] => {
    const nodes: VdfNode[] = [];
    while (p < tokens.length) {
      const t = tokens[p]!;
      if (t.kind === "close") {
        if (depth === 0) throw new Error("Unexpected } in VDF");
        return nodes;
      }
      if (t.kind !== "str") throw new Error("Expected a key in VDF");
      p++;
      const v = tokens[p];
      if (!v) throw new Error("Key without value in VDF");
      const node: VdfNode = { key: t.text, lineStart: lineStartOf(text, t.start - 1) };
      if (v.kind === "str") {
        node.value = v.text;
        node.valueStart = v.start;
        node.valueEnd = v.end;
        p++;
      } else if (v.kind === "open") {
        node.open = v.start;
        p++;
        node.children = block(depth + 1);
        const close = tokens[p];
        if (!close || close.kind !== "close") throw new Error("Missing } in VDF");
        node.close = close.start;
        p++;
      } else throw new Error("Unexpected } in VDF");
      nodes.push(node);
    }
    if (depth > 0) throw new Error("Missing } in VDF");
    return nodes;
  };
  return block(0);
}

/** The child with this key (Steam's keys are not case-sensitive). */
export function child(nodes: VdfNode[] | undefined, key: string): VdfNode | undefined {
  const k = key.toLowerCase();
  return nodes?.find((n) => n.key.toLowerCase() === k);
}

/** Follows a path of keys from the top. */
export function find(nodes: VdfNode[], path: string[]): VdfNode | undefined {
  let cur: VdfNode | undefined;
  let list: VdfNode[] | undefined = nodes;
  for (const key of path) {
    cur = child(list, key);
    if (!cur) return undefined;
    list = cur.children;
  }
  return cur;
}

const indentAt = (text: string, lineStart: number) => /^[\t ]*/.exec(text.slice(lineStart))?.[0] ?? "";

const APPS_PATH = ["UserLocalConfigStore", "Software", "Valve", "Steam", "apps"];

/** Does this launch option (a whole word) appear in the game's launch options? null when the account has no entry for the game. */
export function hasLaunchOption(text: string, appId: string, option: string): boolean | null {
  const app = child(find(parseVdf(text), APPS_PATH)?.children, appId);
  if (!app) return null;
  const lo = child(app.children, "LaunchOptions")?.value ?? "";
  return lo.split(/\s+/).includes(option);
}

/** The text with `option` added to the game's launch options, or null when it is already there (or the file has no apps list). */
export function withLaunchOption(text: string, appId: string, option: string): string | null {
  const apps = find(parseVdf(text), APPS_PATH);
  if (!apps || apps.open === undefined || apps.close === undefined) return null;
  const app = child(apps.children, appId);
  if (!app) {
    // No entry for the game yet: add one at the end of the apps list, in Steam's own layout.
    const ind = `${indentAt(text, lineStartOf(text, apps.close))}\t`;
    const entry = `${ind}"${appId}"\n${ind}{\n${ind}\t"LaunchOptions"\t\t"${option}"\n${ind}}\n`;
    const at = lineStartOf(text, apps.close);
    return text.slice(0, at) + entry + text.slice(at);
  }
  if (app.open === undefined) return null;
  const lo = child(app.children, "LaunchOptions");
  if (lo && lo.valueStart !== undefined && lo.valueEnd !== undefined) {
    const cur = lo.value ?? "";
    if (cur.split(/\s+/).includes(option)) return null;
    const next = cur.trim() ? `${cur.trimEnd()} ${option}` : option;
    return text.slice(0, lo.valueStart) + next + text.slice(lo.valueEnd);
  }
  const ind = `${indentAt(text, lineStartOf(text, app.open))}\t`;
  const at = app.open + 1;
  return `${text.slice(0, at)}\n${ind}"LaunchOptions"\t\t"${option}"${text.slice(at)}`;
}

/** Steam accounts that signed in on this PC (config/loginusers.vdf): 32-bit account id, name, most recent. */
export function loginUsers(text: string): Array<{ accountId: string; name: string; mostRecent: boolean }> {
  const users = (child(parseVdf(text), "users")?.children ?? [])
    .filter((u) => /^\d{17}$/.test(u.key))
    .map((u) => ({
      accountId: String(BigInt(u.key) - 76561197960265728n),
      name: child(u.children, "PersonaName")?.value ?? child(u.children, "AccountName")?.value ?? u.key,
      flagged: child(u.children, "MostRecent")?.value === "1",
      at: Number(child(u.children, "Timestamp")?.value ?? 0) || 0,
    }));
  // Newer Steam versions may leave MostRecent out; then the newest sign-in time tells.
  const newest = users.some((u) => u.flagged) ? null : users.reduce<(typeof users)[number] | null>((best, u) => (!best || u.at > best.at ? u : best), null);
  return users.map((u) => ({ accountId: u.accountId, name: u.name, mostRecent: u.flagged || u === newest }));
}
