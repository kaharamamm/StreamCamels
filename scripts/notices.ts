/**
 * Writes THIRD-PARTY-NOTICES.txt: every open-source package the app ships (the bot's packages, what the panel bundles,
 * and Electron), with its licence text. Help → About shows it; the installer ships it.
 *   npm run notices
 */
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
/** Packages the panel build puts into panel-dist, and the loading screen's fonts (scripts/build-app.mjs copies them into dist/desktop/fonts); devDependencies, so `npm ls --omit=dev` misses them. */
const BUNDLED_IN_PANEL = ["react", "react-dom", "scheduler", "@fontsource/inter", "@fontsource/jetbrains-mono", "@fontsource/space-grotesk", "@fontsource/montserrat", "@fontsource/bebas-neue", "@fontsource/rubik", "@fontsource/poppins", "@fontsource/barlow", "@fontsource/barlow-semi-condensed"];

interface Part {
  name: string;
  version: string;
  license: string;
  text: string | null;
}

function readPart(dir: string): Part | null {
  const file = join(dir, "package.json");
  if (!existsSync(file)) return null;
  const p = JSON.parse(readFileSync(file, "utf8")) as { name?: string; version?: string; license?: string | { type?: string }; licenses?: Array<{ type?: string }> };
  if (!p.name || !p.version) return null;
  const license = typeof p.license === "string" ? p.license : (p.license?.type ?? p.licenses?.map((l) => l.type).join(" OR ") ?? "see the package");
  const found = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|-|$)/i.test(f));
  const notice = readdirSync(dir).find((f) => /^notice(\.|$)/i.test(f));
  const text = [found, notice]
    .filter((f): f is string => Boolean(f))
    .map((f) => readFileSync(join(dir, f), "utf8").trim())
    .join("\n\n");
  return { name: p.name, version: p.version, license, text: text || null };
}

const paths = execSync("npm ls --omit=dev --all --parseable", { cwd: root, encoding: "utf8" })
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && l !== root);
for (const name of [...BUNDLED_IN_PANEL, "electron"]) paths.push(join(root, "node_modules", name));

const parts = new Map<string, Part>();
for (const dir of paths) {
  const part = readPart(dir);
  if (!part || part.name === "streamcamels") continue;
  parts.set(`${part.name}@${part.version}`, part);
}

const rule = "-".repeat(72);
const sorted = [...parts.values()].sort((a, b) => a.name.localeCompare(b.name));
const out = [
  "Open-source parts of StreamCamels",
  "=================================",
  "",
  `StreamCamels itself is under the ${readFileSync(join(root, "LICENSE"), "utf8").split("\n")[0]!.trim()} (see LICENSE). It is built with the software below, each part`,
  "under its own licence. Electron also ships Chromium and Node.js; their licences are in LICENSES.chromium.html next",
  "to StreamCamels.exe.",
  "",
  `Parts: ${sorted.length}`,
  "",
  ...sorted.flatMap((p) => [rule, `${p.name} ${p.version} (${p.license})`, "", p.text ?? `Licence: ${p.license}. The package has no licence file.`, ""]),
];
writeFileSync(join(root, "THIRD-PARTY-NOTICES.txt"), out.join("\n"));
console.log(`THIRD-PARTY-NOTICES.txt: ${sorted.length} parts`);
