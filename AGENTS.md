# Shared rules

Both Claude Code and Codex read this file.

- Communicate in Traditional Chinese (zh-TW); keep code identifiers and technical terms in their original form.
- Your role and scope come from the instructions you were started with. Do only what you were assigned.
- SDD: `openspec/specs/` is the source of truth for system behavior. To change behavior, change the spec in `openspec/changes/` first, then the code.
- TDD: write the implementation only after there are tests that follow the spec and fail.
- Only the PM may commit. Pushing, opening a PR and merging all need the user's consent.
- When you report test results, include the actual output. If you did not run them, say so.
- Do not read or print the contents of `.env` or credential files. When you need to confirm one, check only that the file exists.
- When the work touches market data or the SinoPac Shioaji API, read `.claude/skills/shioaji/SKILL.md` first and follow the usage limits in it.
