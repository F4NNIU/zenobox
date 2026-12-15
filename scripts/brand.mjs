// The fork's name is a contract, not a habit.
//
//   node scripts/brand.mjs            check the contract holds
//   node scripts/brand.mjs --plan     say what differed only by the name
//   node scripts/brand.mjs --plan --out <file>   and write the list there
//   node scripts/brand.mjs --apply    put those files back to upstream's words
//
// Only the files named in scripts/brand.json may speak the fork's name: the
// data folder, the identity the system knows, the icons, and the few words a
// notification, menu or update shows. Everything else follows upstream word
// for word, so an upstream merge meets no conflict there — and when one of
// those thirty-eight files does drift, `--check` says which value moved and why it
// matters, instead of a person remembering.
//
// `--plan` reads the same rule from the other side: a file whose diff is
// upstream's text with only the name swapped has no fork work in it, so it can
// go back. That list is what keeps the fork's diff small; run it after a merge.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const contract = JSON.parse(readFileSync(join(root, "scripts", "brand.json"), "utf8"));
const asked = process.argv.slice(2);
const flag = (name) => asked.includes(name);
const value = (name) => (asked.includes(name) ? asked[asked.indexOf(name) + 1] : undefined);

if (asked.some((one) => !["--check", "--plan", "--apply", "--out"].includes(one) && !one.startsWith("/"))) {
  console.error("usage: node scripts/brand.mjs [--check|--plan|--apply] [--out <file>]");
  process.exit(2);
}

const git = (...args) => {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 << 20 });
  } catch {
    return null;
  }
};

const read = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : null);
const at = (object, path) =>
  path.split(".").reduce((held, step) => {
    const [key, index] = step.replace(/\]$/, "").split("[");
    const next = held == null ? undefined : held[key];
    return index === undefined || next == null ? next : next[Number(index)];
  }, object);

// --- Which paths are the brand's --------------------------------------------

const under = (path, prefix) => path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
const covered = (path) =>
  contract.files.some((one) => one.path === path) ||
  contract.icons.some((one) => under(path, one)) ||
  contract["only-in-the-fork"].some((one) => under(path, one));

// --- The check: every promised value is still there -------------------------

const failures = [];
for (const file of contract.files) {
  const text = read(file.path);
  if (text === null) {
    failures.push(`${file.path}: gone — ${file.why}`);
    continue;
  }
  for (const needle of file.require ?? []) {
    if (!text.includes(needle)) failures.push(`${file.path}: no ${JSON.stringify(needle)} — ${file.why}`);
  }
  if (!file.json) continue;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    failures.push(`${file.path}: not JSON any more — ${file.why}`);
    continue;
  }
  for (const [path, want] of Object.entries(file.json)) {
    const got = at(parsed, path);
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      failures.push(`${file.path}: ${path} is ${JSON.stringify(got)}, not ${JSON.stringify(want)} — ${file.why}`);
    }
  }
}
for (const icon of contract.icons) if (!existsSync(join(root, icon))) failures.push(`${icon}: gone — the mark`);

// --- What still differs from upstream ---------------------------------------

// CI clones one remote and has no upstream to compare with; the promises above
// still hold, so a check there says so and moves on. Only the plan needs it.
const hasUpstream = git("rev-parse", "--verify", "--quiet", contract.upstream) !== null;
if (!hasUpstream && (flag("--plan") || flag("--apply"))) {
  console.error(`brand: no ${contract.upstream}; fetch it first (git fetch upstream)`);
  process.exit(2);
}

const differing = hasUpstream
  ? (git("diff", "--name-only", `${contract.upstream}..HEAD`) ?? "").split("\n").filter(Boolean)
  : [];
const drifted = differing.filter((path) => !covered(path));

// --- A file that differs only in the name -----------------------------------

const names =
  /f4nniu\/zenobox|lucienpochon\/regards|zenobox-two\.vercel\.app|regards-two\.vercel\.app|zenobox|regards/gi;
const straight = (text) => text.replace(names, "BRAND");

/** Whether a file's diff is upstream's own text with only the name swapped. */
const nameOnly = (path) => {
  const diff = git("diff", "-U0", `${contract.upstream}..HEAD`, "--", path);
  if (diff === null || /^Binary files .* differ$/m.test(diff) || diff.includes("GIT binary patch")) return false;
  const added = new Map();
  const removed = new Map();
  const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const line of diff.split("\n")) {
    if (line.length === 0 || line.startsWith("+++") || line.startsWith("---") || line.startsWith("\\")) continue;
    const tag = line[0];
    if (tag !== "+" && tag !== "-") continue;
    bump(tag === "+" ? added : removed, straight(line.slice(1).trim()));
  }
  if (added.size === 0 || added.size !== removed.size) return false;
  for (const [key, times] of added) if (removed.get(key) !== times) return false;
  return true;
};

if (flag("--plan") || flag("--apply")) {
  const back = drifted.filter(nameOnly);
  const groups = new Map();
  for (const path of back) {
    const group = path.split("/").slice(0, 2).join("/");
    groups.set(group, [...(groups.get(group) ?? []), path]);
  }
  console.log(`brand: ${differing.length} files differ from ${contract.upstream} today`);
  console.log(`brand: ${back.length} of them differ only in the name (${drifted.length - back.length} keep real work)`);
  for (const [group, paths] of [...groups].sort(([a], [b]) => b.length - a.length)) {
    console.log(`  ${String(paths.length).padStart(3)}  ${group}/`);
  }
  const out = value("--out");
  if (out) {
    const body = [...groups]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([group, paths]) => `## ${group} (${paths.length})\n\n${paths.map((one) => `- ${one}`).join("\n")}`)
      .join("\n\n");
    writeFileSync(out, `# Files that differ only in the name\n\n${body}\n`);
    console.log(`brand: the list is in ${out}`);
  }
  if (!flag("--apply")) {
    console.log(back.length === 0 ? "brand: nothing to put back." : "brand: --apply puts them back to upstream's text.");
    process.exit(0);
  }
  if (back.length > 0) {
    const done = git("checkout", contract.upstream, "--", ...back);
    if (done === null) {
      console.error("brand: git checkout failed; nothing changed");
      process.exit(1);
    }
    console.log(`brand: put ${back.length} files back to ${contract.upstream}'s text`);
    console.log("brand: next — node scripts/check.mjs --all, then read what broke (tests that expect the name)");
  }
} else {
  // --- The check's answer ---------------------------------------------------
  for (const line of failures) console.error(`brand: ${line}`);
  if (!hasUpstream) {
    console.log(`brand: no ${contract.upstream} here; the promises were checked, the drift report was not.`);
  } else if (drifted.length > 0) {
    console.log(
      `brand: ${drifted.length} files differ from ${contract.upstream} outside the contract — real fork work, or a merge that left the name somewhere (--plan names the ones that differ only in the name)`,
    );
  }
  if (failures.length > 0) {
    console.error(`brand: ${failures.length} broken promises — see scripts/brand.json`);
    process.exit(1);
  }
  console.log("brand: the contract holds.");
}
