# Brainlings — working agreements

## Worktrees — mandatory for agents

**Every agent works in its own git worktree. No exceptions.** Agents running concurrently in the
same working directory collide — files overwritten mid-edit, test caches shared, builds stepped
on. This is a hard rule, not a preference.

- Create a worktree before touching any code: `git worktree add <path> <branch>` (or `-b` for a
  new branch). Name the branch after the ticket, e.g. `aw-1234-fix-expression-metric`.
- Never edit, build, or run tests inside the repo's primary checkout.
- Push and open the PR from your own worktree; leave the primary checkout untouched.
- **Remove your worktree directories when you are finished — required, not optional.** When the
  PR merges (or is closed, or the work is abandoned): `git worktree remove <path>` (this deletes
  the directory), delete the branch in the primary checkout (`git branch -d <branch>`), and run
  `git worktree prune`. Leftover sibling directories (`../<repo>-<something>`) pile up next to
  the repos, go stale, and get mistaken for live checkouts.
- Before you report a task done, run `git worktree list` in every repo you touched and remove
  anything you created that is still there. A task that leaves worktrees behind is not done.
- If a task spans several repos, use a separate worktree per repo.

## Todo lists — mandatory for agents

**Every agent must use the opencode or Claude Code todo list and keep it up to date as it works. Must.** Start
one at the beginning of any multi-step task, keep exactly one item `in_progress`, and update
statuses as steps complete — not in batches at the end. This is session-level execution tracking
and does not replace the GitHub board below.

## Shipping

- **Never push to `main`.** Branch, PR, merge — even for a one-line hotfix.
- Put the *why* in the commit message and PR body, not just the what. The interesting part is
  usually the constraint that forced the approach.

---

*Claude Code auto-loads `CLAUDE.md`, not `AGENTS.md`. To make this file load automatically:
`ln -s AGENTS.md CLAUDE.md` in this directory.*
