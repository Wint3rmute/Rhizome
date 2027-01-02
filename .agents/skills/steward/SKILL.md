---
name: steward
description: Conventions for opening and stewarding Rhizome PRs in a linear merge train - finding the stack tip, rebasing onto the base branch, CI fixes, review comments, changelog and shallow-clone gotchas.
---

# Stewarding a Rhizome PR

Applies on top of `AGENTS.md`; that file's workflow still holds. All agent PRs
join a single linear merge train (`main -> PR 1 -> PR 2 -> …`) by default unless
the user explicitly asks to target `main` or another specific branch.

## Before opening a PR — find the train tip

1. Query open PRs, excluding drafts and bots (such as Dependabot):

   ```bash
   gh pr list --state open --json number,headRefName,baseRefName,isDraft,author \
     --jq '[.[] | select((.isDraft | not) and (.author.is_bot | not) and (.author.login | test("dependabot|\\[bot\\]"; "i") | not))]'
   ```

2. Walk the `baseRefName -> headRefName` chain starting from `main`:
   - **No qualifying open PRs:** the tip is `main`.
   - **Single linear chain (`main -> … -> <tip>`) with one leaf and no other qualifying open PRs:** stack on `<tip>`.
   - **Fork or multiple leaves** (two open PRs share the same `baseRefName`, or disconnected chains exist): **stop and ask the user** which branch to stack on instead of guessing or creating another parallel branch.

3. Create your branch from `origin/<tip>` and open the PR against `<tip>`:

   ```bash
   git fetch origin "<tip>"
   git checkout -b "<my-branch>" "origin/<tip>"
   # ... implement, verify, commit, refresh changelog ...
   git push -u origin "<my-branch>"
   gh pr create --base "<tip>" --head "<my-branch>" --title "..." --body "..."
   ```

   If you already made local commits before checking the train, rebase them onto
   `origin/<tip>` before refreshing `CHANGELOG.md` and pushing.

## Before every push

- Resolve the PR's current base branch (`BASE`): before the PR exists this is
  `<tip>`; once opened, read it with
  `BASE=$(gh pr view --json baseRefName --jq .baseRefName)` so retargets after
  an upstream merge are picked up automatically.
- Bring the branch up to date with `origin/$BASE` (see "Keeping the branch current").
- Make the clone full first: `git rev-parse --is-shallow-repository`, and if
  `true` (or `git tag` is empty), `git fetch --unshallow --tags origin`
  (otherwise `git fetch --tags origin`). A shallow clone or missing tags makes
  `just changelog` silently drop entries while exiting `0`.
- Validate commits against the PR's base: `just lint-commit "origin/$BASE"`
  (`commitizen.yml` checks `origin/${{ github.base_ref }}`..`HEAD`, so stacked
  PRs pass when the parent PR's `CHANGELOG.md` is current and this PR refreshes
  `CHANGELOG.md` on top).
- Run `just changelog` after committing, and commit any change as
  `docs: refresh changelog`. Repeat after every follow-up commit, since CI fails
  a PR whose `CHANGELOG.md` differs from what `cz changelog` generates.
- Run the fast check for what you changed (`just lint`, `just test`), not the
  whole suite repeatedly. CI is the full pass.

## Keeping the branch current

Applies to branches you opened. On someone else's branch, merge `origin/$BASE`
in and never rewrite history. Look up `BASE=$(gh pr view --json baseRefName --jq .baseRefName)`
instead of hardcoding `main`. A rebase changes the head and restarts CI, so do
not rebase on every CI notification; rebase at these moments only:

- **Before every push:** `git fetch origin "$BASE"`. If
  `git rev-list --count "HEAD..origin/$BASE"` is above 0, run
  `git rebase "origin/$BASE"` first, then push with `--force-with-lease`. CI
  restarts on the push anyway.
- **When CI turns green:** re-query `BASE` and `git fetch origin "$BASE"`. A
  green PR that is behind `origin/$BASE` is not done: rebase onto
  `origin/$BASE`, push, and wait for the new run.
- **On a merge conflict or stale-base failure:** rebase straight away.
- **On red CI that is this PR's own bug:** fix it first and rebase onto
  `origin/$BASE` in the same push.

### Cascading updates down the train

Rhizome only allows rebase-style merges, so amending, rebasing, or merging a
parent PR always rewrites its commit SHAs:

- When a parent PR is amended, rebased, or merged, cascade-rebase downstream PRs
  you opened in train order onto the updated parent (or onto `main` / the new
  `baseRefName` GitHub retargets the child PR to; if GitHub has not retargeted a
  merged parent's child yet, update it with `gh pr edit --base main`).
- When the parent's history was rewritten or rebase-merged (for example, its
  `docs: refresh changelog` commit changed), prefer
  `git rebase --onto "origin/$BASE" <old-parent-sha>` so stale parent commits
  are dropped cleanly rather than replayed, then refresh `CHANGELOG.md`.

### After a rebase

- `CHANGELOG.md` conflicts: never merge by hand. During a rebase conflict on
  `CHANGELOG.md`, take the base branch's version (`git checkout --ours CHANGELOG.md`),
  finish the rebase, then regenerate with `just changelog` and commit any diff
  as `docs: refresh changelog`.
- VRT baseline conflicts (LFS PNGs): take the base branch's side
  (`git checkout --ours <paths>`), run `git lfs checkout`, then regenerate with
  `just vrt` and `just vrt-accept` (never re-accept an unexplained diff).
- Run `git lfs checkout`: a rebase can leave baselines as pointer text, which
  makes VRT report every screenshot as an error.
- Stop and tell the user when a source-file conflict is more than trivial.

## CI failures

- Read the failing job's log before changing anything; fix the root cause.
- Every frontend change needs a VRT refresh: `git lfs pull`, then `just vrt`
  (rebuilds Storybook, so baselines never come from a stale build). Look
  through every diff and ping the user if any change is unexpected; never
  re-accept to silence an unexplained diff. If all look as intended, run
  `just vrt-accept` and push the baselines to the PR, so the user can review
  the new UI in its screenshot diff. Do this proactively, not only after CI
  fails.
- `assets-verify` failures mean generated assets are stale: run `just assets`
  and commit the result.
- Do not skip, disable or quarantine a test to get green.

## Review comments

- Do small asks directly and reply on the thread.
- Answer larger asks (multi-file refactors, design changes) with a proposal
  rather than pushing.
- Leave nits unless they ride along with a push you are making anyway.

## Merging

- The repo only allows rebase-style merging, so every commit lands on `main`
  individually: keep messages conventional (`feat`, `fix`, `ci`, `docs`, ...).
- Merge only when the user explicitly asks: "merge now", or "merge once CICD
  succeeds" (then wait for CI to be green on the PR's current head, confirm its
  `baseRefName` is `main` and current with `origin/main`, and merge with the
  rebase method; afterwards cascade-rebase any downstream PR you manage).
  Without such an ask, stop at "green and approved".
