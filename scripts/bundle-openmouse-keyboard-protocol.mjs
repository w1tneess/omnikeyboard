// Reproducible bundler for @openmouse/keyboard-protocol (AGPL-3.0-or-later)
// into a single offline browser IIFE for OmniKeyboard's WebView2 shell.
//
// Usage:
//   node scripts/bundle-openmouse-keyboard-protocol.mjs <path-to-keyboard-protocol-repo>

import fs from "node:fs";
import path from "node:path";

const rawRepoDir = process.argv[2];
if (!rawRepoDir || !fs.existsSync(path.join(rawRepoDir, "package.json"))) {
  console.error("Usage: node scripts/bundle-openmouse-keyboard-protocol.mjs <path-to-OpenMouse-keyboard-protocol>");
  process.exit(1);
}
const repoDir = path.resolve(rawRepoDir);

const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8"));
const aliasMap = new Map();
for (const [k, v] of Object.entries(pkg.exports || {})) {
  const imp = typeof v === "string" ? v : v.import;
  if (!imp) continue;
  const spec = k === "." ? "@openmouse/keyboard-protocol" : "@openmouse/keyboard-protocol/" + k.slice(2);
  const tsPath = path.resolve(repoDir, imp.replace(/^\.\/dist\//, "src/").replace(/\.js$/, ".ts"));
  if (fs.existsSync(tsPath)) aliasMap.set(spec, tsPath);
}

let esbuild;
try {
  esbuild = (await import("esbuild")).default;
} catch {
  const npxDir = path.join(process.env.LOCALAPPDATA || "", "npm-cache", "_npx");
  let found = null;
  if (fs.existsSync(npxDir)) {
    for (const d of fs.readdirSync(npxDir)) {
      const cand = path.join(npxDir, d, "node_modules", "esbuild", "lib", "main.js");
      if (fs.existsSync(cand)) { found = cand; break; }
    }
  }
  if (!found) {
    console.error("esbuild not found. Run: npx --yes esbuild --version");
    process.exit(1);
  }
  esbuild = (await import("file:///" + found.replace(/\\/g, "/"))).default;
}

const outFile = path.resolve("ui/protocol/om-keyboard-protocol.js");
fs.mkdirSync(path.dirname(outFile), { recursive: true });

await esbuild.build({
  entryPoints: [path.resolve(repoDir, "src/drivers/index.ts")],
  bundle: true,
  format: "iife",
  globalName: "OpenMouseKeyboardProtocol",
  platform: "browser",
  target: "es2022",
  minify: true,
  banner: {
    js: "/* Bundled from OpenMouse-Project/keyboard-protocol — AGPL-3.0-or-later */",
  },
  outfile: outFile,
  plugins: [{
    name: "om-kb-self-alias",
    setup(build) {
      build.onResolve({ filter: /^@openmouse\/keyboard-protocol/ }, (args) => {
        const hit = aliasMap.get(args.path);
        return hit ? { path: hit } : null;
      });
    },
  }],
});

console.log(`Wrote ${outFile} (${fs.statSync(outFile).size.toLocaleString()} bytes)`);
