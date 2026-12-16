# Working with the upstream fork

Zenobox started as a fork of [Regards](https://github.com/lucienPochon/regards) and is used in production under its own name, with features of its own. Upstream keeps moving. This document is how we take upstream work in without losing either side.

The short version: **sync in small, thematic steps; merge, never rebase; run the local gate before pushing.**

## Why

The fork differs from upstream for two reasons only: a small brand contract (data directory, bundle identity, binary and sidecar names, link schemes, icons, and the words the system shows) in thirty-eight files, and Zenobox-only features and infrastructure (`scripts/`, `website/`, `docs/fork-workflow.md`). Every upstream commit that touches those files can conflict. The later a sync is left, the more conflicts pile up at once. At the end of 2026 the merge base was a month behind and upstream was 97 commits ahead — a single merge of that size is hard to review and hard to untangle.

Syncing one theme at a time (CI, then dependencies, then a feature) keeps each pull request to a few dozen files and keeps conflicts at a theme boundary instead of everywhere.

## Branches

Three long-lived tracks and three kinds of short-lived branch:

| Track | Role | Rule |
|---|---|---|
| `upstream/main` | Read-only mirror of the upstream repo. | Never commit here. Only `git fetch upstream`. |
| `main` | Integration branch for the fork. | Where short-lived branches land, via pull request. |
| `release/x.y.z` | A production release. | Cut from `main` at release time; see [releasing.md](releasing.md). |

| Short-lived | Created from | Merged back into |
|---|---|---|
| `feat/<name>` | `main` | `main` |
| `fix/<name>` | `main` | `main` |
| `sync/<theme>` | `main` | `main` |

The remotes: `origin` is the fork (`F4NNIU/zenobox`), `upstream` is Regards (`lucienPochon/regards`), and `regards` is an optional intermediate mirror (`F4NNIU/regards`). Both `origin` and `upstream` are already configured in this clone; on a fresh clone add the upstream one:

```
git remote add upstream https://github.com/lucienPochon/regards.git
```

### Merge, do not rebase

This fork is already pushed and used in production, with its own history. `git rebase` rewrites commit hashes and breaks traceability of what shipped. Always merge upstream into a short-lived `sync/<theme>` branch: both histories stay intact, and a conflict is resolved once at the theme boundary.

## The sync loop

Do one theme at a time. For a theme T:

1. **Fetch** — `git fetch upstream --prune`. Work from a current `upstream/main`.
2. **Find the commits** — list what is new since the merge base and keep only the ones about T:
   ```
   BASE=$(git merge-base HEAD upstream/main)
   git log --oneline "$BASE..upstream/main" | grep -i <theme>
   ```
3. **Branch** — `git switch main && git pull && git switch -c sync/<theme>`.
4. **Bring the work in** — either `git merge upstream/<branch>` for a coherent upstream branch, or `git cherry-pick <sha>...` for a handful of commits. Prefer a whole branch when it exists: it carries its own tests and commit messages.
5. **Resolve conflicts in two passes** — first the brand contract, then any real feature changes (see below).
6. **Run the local gate** — `node scripts/check.mjs --all`. This is the same set of checks CI will run (fmt, clippy with `-D warnings`, tests, version consistency, npm audit, `cargo deny`). A green local run is what should be pushed.
7. **Push and open a PR** into `main`, one theme per PR. Let CI confirm.

If CI fails on something the local gate did not catch, that is a signal to improve the gate, not just to fix the line. The `ptr_arg` clippy error in December 2026 was exactly the "local Rust older than CI" case that [`check.mjs`](../scripts/check.mjs) is built to flag.

## Conflicts and the brand contract

Turn on `rerere` once, in the fork clone:

```
git config rerere.enabled true
git config rerere.autoUpdate true
```

The first time a "upstream change + Zenobox name" conflict is resolved by hand, Git records the resolution. The next time the same hunk conflicts, Git applies the previous resolution automatically. This is the single most useful setting for a long-lived fork with a brand contract.

## The brand is a contract

Zenobox differs from upstream in thirty-eight files (plus the icon set), and [`scripts/brand.json`](../scripts/brand.json) lists every one of them with the values that must not move: the folder a database lives in and the variable that moves it, the identity the system knows (bundle id, product name, window title, update source, link schemes), the sidecar and binary names, the command an agent runs, the icons, and the few words a menu, tray, notification or update shows. `node scripts/brand.mjs` proves each promise, `node scripts/check.mjs` runs it first, and CI runs the same script.

Everything else is upstream's text, word for word — including the sentences that happen to name the product, the tests, the documents, the environment variables the live tests read, and `Cargo.lock`. That is the point: a file with no fork text cannot conflict, so the surface a merge can break stays at thirty-eight files instead of two hundred.

Two commands keep it that way:

```
node scripts/brand.mjs --plan     # files that differ only in the name — the drift a merge leaves behind
node scripts/brand.mjs --apply    # put them back to upstream's text
```

Run `--plan` after every sync. A file on that list has no fork work in it: its diff is upstream's text with the name swapped, so it belongs to upstream's copy.

When a conflict does land in one of the thirty-eight, keep the contract value (the identifier, the endpoint, `ZENOBOX_DATA_DIR`, the scheme, the words the system shows) and take upstream's change to everything else in the file. `rerere` records those resolutions, so the same hunk resolves itself next time.

What is deliberately *not* branded, and why: prose in the interface (an English sentence is the translation key, so renaming one costs a key, two translations and a conflict every time upstream edits it), crate names, `docs/`, `README`, tests, CI variable names, lock files, and the version number (a release sets that, below). None of them is what makes the app recognisable; the icon, the window title, the installer and the menu are.

Feature code is the other kind of file: compose/sync/search and what the fork added to them. That is where Zenobox features and new upstream features meet, so review both sides by hand and never accept either side wholesale.

Infrastructure files — workflows, `deny.toml`, lock files, scripts — should carry no fork text at all. If one does, the merge is telling you the name leaked into a place nobody looks.

Before merging, check whether a file has fork-local changes at all:

```
BASE=$(git merge-base HEAD upstream/main)
git diff --numstat "$BASE" HEAD -- <file>
```

If it is empty, the file can be taken wholesale. If not, merge by hand.

### Database migrations are positions, not names

`crates/regards-store/src/migrate.rs` lists every migration in order, and `rusqlite_migration` records progress in SQLite's `user_version` as a **count**, not a checksum. A released build that applied N migrations leaves `user_version = N`, and the next build runs only what sits after position N.

So a sync that brings upstream migrations under numbers already used by a release is the most dangerous kind of conflict here:

- **Never** renumber, remove, or reorder a migration that a released build has applied. Every later migration would be skipped on those databases, and the app would fail later on a missing column instead of at startup.
- Renumber only the **incoming** upstream ones to the next free numbers, and append them after the fork's last one.
- A migration no code reads any more still stays in the list (as `0047`-`0049` do after the sync optimizations were dropped), with a comment saying why: the positions are load-bearing.
- Cover the upgrade with a test that builds a database from the released prefix and asserts the later columns arrive — see `a_database_written_by_the_fork_release_still_gets_every_later_migration`.

## Local gate before pushing

[`CONTRIBUTING.md`](../CONTRIBUTING.md) documents the checks. In practice, run before every push:

```
node scripts/check.mjs --all
```

It compares the working tree against `main` and runs only the checks the diff touches. Two dependencies are worth installing so the local run matches CI exactly:

- **Rust at the version CI installs** — a local toolchain older than CI is the classic "passes here, fails there". `check.mjs` flags the mismatch.
- **cargo-deny 0.20.2** — the version pinned in CI's `cargo-deny-action`. Install with `cargo install cargo-deny --version 0.20.2 --locked`. Without it, the `cargo deny check bans licenses sources` and `cargo deny check advisories` steps are skipped locally. With it, a local run reproduces CI's deny jobs.

Advisories are intentionally handled apart from ordinary PR checks ([CONTRIBUTING.md](../CONTRIBUTING.md#7-advisories)): a vulnerability notice appears on a given day, for everyone, and is not caused by a pull request. Do not expect the local gate to catch a notice published after it was last run — check the `advisories` issue before a release.

A note on `npm`: `npm install --package-lock-only` with a different npm version can rewrite unrelated parts of `package-lock.json` (for example optional-package `libc` fields). If that happens, revert the file and re-apply only the intended change; do not commit the incidental rewrite.

## Release branches are cut, not prepared

A `release/x.y.z` branch is a freeze line cut from `main` **at release time**, not a place to develop the next version. Upstream syncs, fixes and features all land on `main` first. When that content is ready and the full gate is green, cut the branch and set the version there:

```
git switch main && git pull
git switch -c release/x.y.z
cd apps/desktop && npm run set-version -- x.y.z
```

After release, keep the branch as the hot-fix line for that version: land the fix on `main`, cherry-pick it onto `release/x.y.z`, bump the patch with `set-version`, and tag that. Do not delete it — a released build has nowhere else to go for a fix.

### Numbering

The updater reads only our own `latest.json` and compares semver, so our number need not equal upstream's. But two builds sharing a number while differing in content are impossible to discuss in issues and logs. Use:

> **next release = `max(upstream's current version, our last released version)` + one patch**

Upstream at `0.6.0` with our last release `0.5.1` → ship `0.6.1`. Upstream at `0.5.0` with our last release `0.5.1` → ship `0.5.2`. We stay one patch above everything merged in: never equal to upstream, never behind it, and not tied to upstream's release calendar.

Use plain `x.y.z`, never `-fork.N`: rpm treats `-` as its Version/Release separator and the suffix breaks packaging. `set-version.mjs` keeps the five version-carrying files (`Cargo.toml`, `Cargo.lock`, `apps/desktop/package.json`, `package-lock.json`, `tauri.conf.json`) in step.

### Keep `main` on upstream's version

Version files are upstream's text. Leave upstream's number on `main` so an upstream bump merges without a conflict, and set our release number only on the release branch. If `main` is carrying a number left over from an earlier release branch, bring it back to upstream's at the next sync.

### Publishing

Tag the release branch (`git tag v<x.y.z>`), push it, and let `release.yml` check the tag against the version, create a draft, and wait for approval of the `release` environment. Publish the draft only after CI and a smoke test on an upgraded copy of a production database. After publishing, check that `latest.json` names our version and that the `Zenobox_<version>_*` assets exist: an update that resolves to the upstream repo is worse than one that finds nothing.

## Day-to-day commands

```
# Start a theme sync
git fetch upstream --prune
git switch main && git pull
git switch -c sync/<theme>
git merge upstream/<branch>          # or: git cherry-pick <sha>...
node scripts/check.mjs --all
git push origin sync/<theme>         # open a PR into main

# Develop a fork feature
git switch main && git pull
git switch -c feat/<name>
# ... work; run node scripts/check.mjs ...
# open a PR into main

# Cut a release (from main, on release day; keep main on upstream's version)
git switch main && git pull
git switch -c release/x.y.z
cd apps/desktop && npm run set-version -- x.y.z
git tag v<version> && git push origin release/x.y.z --tags
# keep release/x.y.z as the hot-fix line; do not develop on it
```

See [releasing.md](releasing.md) for the full release procedure.

## Pace

Sync roughly every one to two weeks, one theme per pull request. Do not let the merge base drift for a month: the cost of conflict resolution grows faster than linearly with the number of commits behind. A small sync now is cheaper than a large one later, and a reviewable PR is more likely to get a careful review.
