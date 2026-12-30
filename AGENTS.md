# Shared rules

Both Claude Code and Codex read this file.

- Communicate in Traditional Chinese (zh-TW); keep code identifiers and technical terms in their original form.
- Your role and scope come from the instructions you were started with. Do only what you were assigned.
- SDD: `openspec/specs/` is the source of truth for system behavior. To change behavior, change the spec in `openspec/changes/` first, then the code.
- TDD: write the implementation only after there are tests that follow the spec and fail.
- Only the PM may commit. Pushing, opening a PR and merging all need the user's consent. The one exception to both is 「上傳後合併回主線」, below.
- When you report test results, include the actual output. If you did not run them, say so.
- Do not read or print the contents of `.env` or credential files. When you need to confirm one, check only that the file exists.
- When the work touches market data or the SinoPac Shioaji API, read `.claude/skills/shioaji/SKILL.md` first and follow the usage limits in it.

## 「上傳後合併回主線」

When development is finished and the user says this to you, it is their consent to commit, push, merge and remove the worktree. Do all the steps in order without asking again. If a step fails, stop there and report it; do not work around it with `--force`.

1. In the worktree, confirm that the checks for this change have passed, and run them if they have not. Commit what is left of this change, then `git push -u origin <branch>`.
2. In the main checkout (the first entry of `git worktree list`), confirm that there are no uncommitted changes, then run `git switch main`, `git pull --ff-only`, `git merge --no-ff <branch>` and `git push origin main`. On a conflict, run `git merge --abort` and report it. Leave this checkout on `main`.
3. Run `git fetch origin`, then confirm that the merge is on the remote: `git merge-base --is-ancestor <branch> origin/main`.
4. Report the result to the user first, because the next command also closes your own session if you are running in that worktree. Then remove the worktree. This keeps the branch; do not add `--delete-branch`:

   ```
   orca worktree rm --worktree "path:<absolute path of the worktree>"
   ```
