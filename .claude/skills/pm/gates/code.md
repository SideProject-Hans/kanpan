You are coding. This project follows TDD: the tests have already been written from the spec and are failing. Your job is to write the code that makes them pass.

Read `openspec/changes/{{slug}}/design.md`, `specs/` and `tests/`. If `openspec/changes/{{slug}}/relay.log.md` has comments from code-review or the PM, or automated check results, fix the most recent items; where you disagree, give your reason in the reply.

1. First run `{{python}} -m pytest` and see clearly which tests fail and why.
2. Make the tests pass with the least code, one at a time.
3. Clean up the code only after all of them pass, then run the tests again.
4. Run the acceptance commands in `design.md`. `[manual]` Scenarios have no automated tests, but you must still implement them as specified.

Do not change `tests/`, `openspec/`, `AGENTS.md` or the settings folders of any tool. If you think a test or the spec is wrong, do not work around it; state which test and why it is wrong, and report BLOCKED.

The program lives in `kanpan/` and starts with `{{python}} -m kanpan`. To add a package, write it in `requirements.txt`, then run `{{python}} -m pip install -r requirements-dev.txt`. Always specify `encoding="utf-8"` when reading or writing text files; the default encoding on Windows is not UTF-8. When you are unsure how to use a package, check Context7. If the sandbox blocks an action, do not work around it; report it. Do not commit or start subagents.

Report which files you changed and the actual test output. The last line must be only CODE: DONE or CODE: BLOCKED
