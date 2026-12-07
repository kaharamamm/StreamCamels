/**
 * Builds the installer and publishes it as a release on kaharamamm/StreamCamels, where the installed apps find their
 * updates and people download StreamCamels. Raise "version" in package.json first: an app only takes a newer version.
 *   npm run app:release
 * Needs the GitHub CLI signed in (gh auth login). The installer is built first (npm run app:dist), then one
 * `gh release create` makes the release with all three files the updater reads: the installer, its blockmap and
 * latest.yml. (electron-builder's own publishing raced with itself on a new version and left latest.yml out.)
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const repo = "kaharamamm/StreamCamels";
const win = process.platform === "win32";

if (spawnSync("gh", ["auth", "status"], { stdio: "ignore" }).status !== 0) {
  console.error("Sign in to the GitHub CLI first: gh auth login");
  process.exit(1);
}

// The same version published twice would not reach anyone: stop before building.
if (spawnSync("gh", ["release", "view", `v${version}`, "--repo", repo], { stdio: "ignore" }).status === 0) {
  console.error(`v${version} is already released. Raise "version" in package.json first.`);
  process.exit(1);
}

// Only npm needs a shell (npm.cmd on Windows). A shell joins the arguments unquoted, so gh runs without one: through
// a shell `--title "StreamCamels 0.3.0"` became two arguments and gh took "0.3.0" for a file to upload.
const run = (cmd, args, shell = false) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run("npm", ["run", "app:dist"], win);

const installer = join("release", `StreamCamels-Setup-${version}.exe`);
const files = [installer, `${installer}.blockmap`, join("release", "latest.yml")];
for (const f of files) {
  if (!existsSync(f)) {
    console.error(`${f} is missing after the build.`);
    process.exit(1);
  }
}
if (!readFileSync(join("release", "latest.yml"), "utf8").includes(`version: ${version}`)) {
  console.error(`release/latest.yml is not for ${version}.`);
  process.exit(1);
}

run("gh", ["release", "create", `v${version}`, ...files, "--repo", repo, "--title", `StreamCamels ${version}`, "--notes", `StreamCamels ${version}`]);
console.log(`StreamCamels ${version} is on https://github.com/${repo}/releases`);
