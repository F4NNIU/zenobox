// Every command the WebView invokes must be registered in the Tauri handler.
//
//   node scripts/commands.mjs
//
// The desktop calls the daemon through `invoke("name", ...)`. Tauri resolves
// that name against `generate_handler![...]`; a name it does not know fails at
// runtime with "Command <name> not found", which no compile or type check
// catches. This is that missing check: it reads the two sources of truth and
// reports any command the WebView can ask for but the handler cannot answer.
//
// Used by check.mjs as one of the fork's own rules.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "apps", "desktop", "src");
const main = join(root, "apps", "desktop", "src-tauri", "src", "main.rs");

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

// The names the WebView can invoke. Literal first arguments only: a computed
// name cannot be checked here, and is rare enough to name in a comment when used.
const invoked = new Map();
for (const path of walk(src)) {
  if (!/\.tsx?$/.test(path)) continue;
  const text = readFileSync(path, "utf8");
  const re = /\binvoke\s*(?:<[^>]*>)?\s*\(\s*["']([a-z_][a-z0-9_]*)["']/g;
  for (const match of text.matchAll(re)) {
    if (!invoked.has(match[1])) invoked.set(match[1], relative(root, path));
  }
}

// The names Tauri registered. `generate_handler![...]` lists bare names and
// `module::name` paths; the last segment is what the WebView invokes.
const rust = readFileSync(main, "utf8");
const block = rust.slice(rust.indexOf("generate_handler!["), rust.indexOf("])", rust.indexOf("generate_handler![")));
const registered = new Set();
for (const match of block.matchAll(/\b([a-z_][a-z0-9_]*)\s*(?:,|$)/g)) {
  registered.add(match[1]);
}

const missing = [...invoked].filter(([name]) => !registered.has(name));
for (const [name, file] of missing) console.log(`commands: ${name} is invoked in ${file} but not registered in main.rs`);
console.log(
  `commands: ${invoked.size} invoked, ${registered.size} registered, ${missing.length} not registered`,
);
process.exit(missing.length ? 1 : 0);
