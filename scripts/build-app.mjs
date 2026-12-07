/**
 * Builds what the desktop app runs: the bot (src/index.ts → dist/server.mjs, one file; packages stay in node_modules)
 * and the app itself (desktop/*.ts → dist/desktop/*.cjs). The panel is built separately (npm run panel:build).
 *   node scripts/build-app.mjs
 */
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/server.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  packages: "external",
  sourcemap: true,
  logLevel: "warning",
});

await build({
  entryPoints: { main: "desktop/main.ts", preload: "desktop/preload.ts" },
  outdir: "dist/desktop",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  // electron-updater stays a package (it ships in the app's node_modules like the bot's packages).
  external: ["electron", "electron-updater"],
  sourcemap: true,
  logLevel: "warning",
});

console.log("dist/server.mjs, dist/desktop/main.cjs, dist/desktop/preload.cjs");
