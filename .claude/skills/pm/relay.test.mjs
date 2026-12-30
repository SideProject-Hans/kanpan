// 執行：node --test .claude/skills/pm/relay.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { changed, command, greenProblem, inScope, next, redProblem, scenariosIn, snapshot, verdictOf } from './relay.mjs';

test('通過就往下一關，要求修改就退回並加一輪', () => {
  assert.deepEqual(next('plan', 1, 'PLAN: READY'), ['plan-review', 1]);
  assert.deepEqual(next('plan-review', 1, 'VERDICT: CHANGES_REQUESTED'), ['plan', 2]);
  assert.deepEqual(next('test', 1, 'TEST: READY'), ['code', 1]);
  assert.deepEqual(next('code', 2, 'CODE: DONE'), ['code-review', 2]);
  assert.deepEqual(next('code-review', 2, 'VERDICT: CHANGES_REQUESTED'), ['code', 3]);
  assert.deepEqual(next('code-review', 1, 'VERDICT: TESTS_REQUESTED'), ['test', 2]);
});

test('自動檢查沒過就重做同一關', () => {
  for (const gate of ['plan', 'test', 'code']) assert.deepEqual(next(gate, 1, 'CHECK: FAILED'), [gate, 2]);
  assert.equal(next('code', 3, 'CHECK: FAILED'), null);
});

test('需要人決定時停下來交給 PM', () => {
  assert.equal(next('plan', 1, 'PLAN: NEEDS_INPUT'), null);
  assert.equal(next('plan-review', 1, 'VERDICT: APPROVED'), null);
  assert.equal(next('test', 1, 'TEST: BLOCKED'), null);
  assert.equal(next('code', 1, 'CODE: BLOCKED'), null);
  assert.equal(next('code-review', 1, 'VERDICT: APPROVED'), null);
  assert.equal(next('code-review', 1, 'VERDICT: BLOCKED'), null);
  assert.equal(next('plan-review', 3, 'VERDICT: CHANGES_REQUESTED'), null);
  assert.equal(next('code', 1, '執行失敗 (exit 1)'), null);
  assert.equal(next('code', 1, 'PLAN: READY'), null);
  assert.equal(next('code', 1, 'CHECK: OUT_OF_SCOPE'), null);
});

test('只認最後一行的結論', () => {
  assert.equal(verdictOf('問題一\r\n\r\nVERDICT: APPROVED\r\n'), 'VERDICT: APPROVED');
  assert.equal(verdictOf('**PLAN: READY**'), 'PLAN: READY');
  assert.equal(verdictOf('TEST: READY'), 'TEST: READY');
  assert.equal(verdictOf('VERDICT: APPROVED\n不過還有一點'), undefined);
  assert.equal(verdictOf('最後一行只寫 VERDICT: APPROVED 或 VERDICT: CHANGES_REQUESTED'), undefined);
  assert.equal(verdictOf('CHECK: FAILED'), undefined);
  assert.equal(verdictOf(''), undefined);
});

test('每一關都有自己的提示詞，而且換掉了 slug', () => {
  for (const gate of ['plan', 'plan-review', 'test', 'code', 'code-review']) {
    const prompt = command(gate, 'demo').args.at(-1);
    assert.match(prompt, /openspec\/changes\/demo\//, gate);
    assert.doesNotMatch(prompt, /\{\{/, gate);
  }
  assert.throws(() => command('nope', 'demo'), /沒有這一關/);
});

test('每一關只能改自己負責的檔案', () => {
  const allowed = {
    plan: ['openspec/changes/demo/design.md', 'openspec/changes/demo/specs/todo/spec.md'],
    'plan-review': [],
    test: ['tests/test_app.py', 'tests/conftest.py'],
    code: ['kanpan/app.py', 'requirements.txt', 'pyproject.toml', '.gitignore', 'README.md'],
    'code-review': [],
  };
  const files = [...Object.values(allowed).flat(), 'openspec/changes/demo/proposal.md', 'openspec/changes/other/design.md',
    'openspec/specs/todo/spec.md', 'AGENTS.md', 'CLAUDE.md', '.mcp.json', '.claude/settings.json', '.codex/config.toml', '.agents/skills/demo/SKILL.md'];
  for (const [gate, own] of Object.entries(allowed)) {
    assert.deepEqual(files.filter((f) => inScope(gate, 'demo', f)), own, gate);
  }
});

test('列出要自動測試的 Scenario，略過 [手動]', () => {
  assert.deepEqual(
    scenariosIn('#### Scenario: 空白標題被拒絕\r\n- **WHEN** x\r\n#### Scenario: [手動] 收到真的報價\r\n#### Scenario:  改名 \n'),
    ['空白標題被拒絕', '改名'],
  );
});

const pytest = (result) => `collected 3 items\r\n\r\n===== ${result} in 0.12s =====\r\n`;

test('紅燈：測試真的執行而且失敗才算數', () => {
  assert.equal(redProblem(pytest('1 failed, 2 passed')), undefined);
  assert.equal(redProblem(pytest('1 error')), undefined);
  assert.equal(redProblem(pytest('2 errors')), undefined);
  assert.match(redProblem(pytest('3 passed')), /通過/);
  assert.match(redProblem(pytest('no tests ran')), /沒有跑起來/);
  assert.match(redProblem('spawn codex ENOENT'), /沒有跑起來/);
});

test('綠燈：全部通過，而且沒有略過任何測試', () => {
  assert.equal(greenProblem(pytest('3 passed')), undefined);
  assert.equal(greenProblem(pytest('3 passed, 1 warning')), undefined);
  assert.equal(greenProblem('===== 3 passed in 75.32s (0:01:15) =====\n'), undefined);
  for (const bad of ['1 failed', '1 skipped', '1 xfailed', '1 xpassed', '1 deselected', '1 error']) {
    assert.match(greenProblem(pytest(`${bad}, 2 passed`)), new RegExp(bad.split(' ').reverse().join(' ')));
  }
  assert.match(greenProblem(pytest('no tests ran')), /沒有跑起來/);
  assert.match(greenProblem('spawn codex ENOENT'), /沒有跑起來/);
});

test('測試自己印出假的總結時，以最後一行為準', () => {
  assert.match(greenProblem(`=== 99 passed in 0.01s ===\n${pytest('1 failed')}`), /failed 1/);
});

test('快照找得出新增、修改、刪除的檔案，不動到 git index', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'relay-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const write = (file, text) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  git('init');
  write('.gitignore', '*.log.md\n');
  write('src/a.js', '1');
  write('src/b.js', '1');
  const before = snapshot(cwd);
  write('src/a.js', '2');
  rmSync(join(cwd, 'src/b.js'));
  write('test/中文.test.js', '1');
  write('relay.log.md', '1');
  assert.deepEqual(changed(cwd, before, snapshot(cwd)), ['src/a.js', 'src/b.js', 'test/中文.test.js']);
  assert.equal(git('ls-files'), '');
});
