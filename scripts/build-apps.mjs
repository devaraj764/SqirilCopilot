// Builds the apps list (apps-index.json) that Sqiril's Apps page reads. It holds:
// - the apps in their own repos, listed in packages/core/apps/external.json (each entry is the index-entry.json of that app's GitHub
//   release, with the zip's address and SHA-256: File tools lives in devaraj764/sqiril-file-tools);
// - any app folder in the catalog (packages/core/apps, or SQIRIL_APPS_CATALOG): a self-contained program (its code and the libraries it
//   uses bundled into one file, so it runs with nothing installed), zipped with app.json and the icon. The catalog is empty today.
// Usage: node scripts/build-apps.mjs <out folder> [--flat]
// --flat puts every zip beside the list and names it apps-index.json, which is how the release workflow attaches them to a GitHub release;
// without it each zip goes in its own folder and the list is index.json (for any static web host).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";
import { zip } from "../packages/core/lib/brain/office.js";
import { readManifest } from "../packages/core/lib/sites/apps.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APPS = process.env.SQIRIL_APPS_CATALOG ? path.resolve(process.env.SQIRIL_APPS_CATALOG) : path.join(ROOT, "packages", "core", "apps");
const EXTERNAL = path.join(ROOT, "packages", "core", "apps", "external.json");
const flat = process.argv.includes("--flat");
const out = path.resolve(process.argv.slice(2).find((a) => !a.startsWith("--")) || "dist-apps");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const index = [];
for (const d of fs.existsSync(APPS) ? fs.readdirSync(APPS, { withFileTypes: true }) : []) {
  if (!d.isDirectory() || d.name.startsWith("_")) continue;
  const src = path.join(APPS, d.name), m = readManifest(src), raw = JSON.parse(fs.readFileSync(path.join(src, "app.json"), "utf8"));
  const stage = fs.mkdtempSync(path.join(out, ".stage-"));
  const bundle = await rolldown({ input: m.entry, platform: "node", logLevel: "warn" });
  await bundle.write({ file: path.join(stage, "server.mjs"), format: "esm", banner: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" });
  await bundle.close();
  const files = [{ name: "app.json", data: Buffer.from(JSON.stringify({ ...raw, run: { command: "node", args: ["server.mjs"] } }, null, 2) + "\n") }, { name: "server.mjs", data: fs.readFileSync(path.join(stage, "server.mjs")) }];
  if (raw.icon) files.push({ name: raw.icon, data: fs.readFileSync(path.join(src, raw.icon)) });
  const buf = zip(files), sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const rel = flat ? `${m.id}-${m.version}.zip` : `${m.id}/${m.id}-${m.version}.zip`;
  fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true });
  fs.writeFileSync(path.join(out, rel), buf);
  fs.rmSync(stage, { recursive: true, force: true });
  index.push({ id: m.id, name: m.name, version: m.version, description: m.description, author: m.author, license: m.license, homepage: m.homepage, minSqirilVersion: m.minSqirilVersion, icon: m.icon, url: rel, sha256, size: buf.length });
  console.log(`${m.id} ${m.version}: ${(buf.length / 1024).toFixed(0)} KB  sha256 ${sha256.slice(0, 12)}…`);
}
const external = fs.existsSync(EXTERNAL) ? JSON.parse(fs.readFileSync(EXTERNAL, "utf8")).apps ?? [] : [];
for (const e of external) {
  if (!/^https:\/\//.test(e.url) || !/^[0-9a-f]{64}$/.test(e.sha256) || index.some((a) => a.id === e.id)) throw new Error(`external.json: ${e.id} needs an https url, a SHA-256, and an id no other app uses.`);
  index.push(e);
  console.log(`${e.id} ${e.version}: from ${e.url}`);
}
fs.writeFileSync(path.join(out, flat ? "apps-index.json" : "index.json"), JSON.stringify({ apps: index }, null, 2) + "\n");
console.log(`Wrote ${index.length} apps to ${out}`);
