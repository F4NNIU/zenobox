# Working with the upstream fork

Zenobox started as a fork of [Regards](https://github.com/lucienPochon/regards) and is used in production under its own name, with features of its own. Upstream keeps moving. This document is how we take upstream work in without losing either side.

The short version: **sync in small, thematic steps; merge, never rebase; run the local gate before pushing.**

## Why

The fork carries a rename layer (branding, binary name, icons, French strings) across roughly 200 files, plus Zenobox-only features. Every upstream commit that touches those files can conflict. The later a sync is left, the more conflicts pile up at once. At the end of 2026 the merge base was a month behind and upstream was 97 commits ahead — a single merge of that size is hard to review and hard to untangle.

Syncing one theme at a time (CI, then dependencies, then a feature) keeps each pull request to a few dozen files and keeps conflicts at a theme boundary instead of everywhere.

## Branches

Three long-lived tracks and three kinds of short-lived branch:

| Track | Role | Rule |
|---|---|---|
| `upstream/main` | Read-only mirror of the upstream repo. | Never commit here. Only `git fetch upstream`. |
| `main` | Integration branch for the fork. | Where short-lived branches land, via pull request. |
| `release/x.y.z-fork.N` | A production release. | Cut from `main` at release time; see [releasing.md](releasing.md). |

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
5. **Resolve conflicts in two passes** — first the rename layer, then any real feature changes (see below).
6. **Run the local gate** — `node scripts/check.mjs --all`. This is the same set of checks CI will run (fmt, clippy with `-D warnings`, tests, version consistency, npm audit, `cargo deny`). A green local run is what should be pushed.
7. **Push and open a PR** into `main`, one theme per PR. Let CI confirm.

If CI fails on something the local gate did not catch, that is a signal to improve the gate, not just to fix the line. The `ptr_arg` clippy error in December 2026 was exactly the "local Rust older than CI" case that [`check.mjs`](../scripts/check.mjs) is built to flag.

## Conflicts and the rename layer

Turn on `rerere` once, in the fork clone:

```
git config rerere.enabled true
git config rerere.autoUpdate true
```

The first time a "upstream change + Zenobox rename" conflict is resolved by hand, Git records the resolution. The next time the same hunk conflicts, Git applies the previous resolution automatically. This is the single most useful setting for a long-lived fork with a rename layer.

Then treat files by kind:

- **Rename files** — crate `name` fields, `set-version.mjs`, icons, i18n strings, branding. Keep the Zenobox name; take only the upstream's substantive logic change. Never let a merge silently rename them back.
- **Feature files** — compose/sync/search and other business logic. This is where Zenobox features and new upstream features meet. Review both sides by hand; do not accept either side wholesale.
- **Infrastructure files** — workflows, `deny.toml`, lock files, scripts. If the fork has no local changes, take the upstream version whole (`git checkout upstream/main -- <file>`). If it does (a fork version string, a local override), merge the specific hunk only and leave the fork's own lines alone.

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

# Cut a release (from main)
git switch main && git pull
git switch -c release/x.y.z-fork.N
cd apps/desktop && npm run set-version -- x.y.z-fork.N
git tag v<version> && git push origin release/x.y.z-fork.N --tags
```

See [releasing.md](releasing.md) for the full release procedure.

## Pace

Sync roughly every one to two weeks, one theme per pull request. Do not let the merge base drift for a month: the cost of conflict resolution grows faster than linearly with the number of commits behind. A small sync now is cheaper than a large one later, and a reviewable PR is more likely to get a careful review.
