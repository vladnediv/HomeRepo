import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./run-ticket.mjs', import.meta.url));

function reviewedSlice() {
  const project = mkdtempSync(join(tmpdir(), 'homerepo-integration-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim();
  const queue = join(project, 'tickets.md');
  const run = (...args) => spawnSync(process.execPath, [runner, ...args], { cwd: project, encoding: 'utf8' });
  const sliceBranch = 'homerepo/ticket-01-reviewed';
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'HomeRepo Test');
  git('config', 'user.email', 'homerepo@example.invalid');
  git('config', 'core.autocrlf', 'false');
  writeFileSync(join(project, 'slice.txt'), 'original\n');
  git('add', '.');
  git('commit', '-qm', 'Fixture');
  const main = git('rev-parse', 'HEAD');
  git('checkout', '-qb', sliceBranch);
  writeFileSync(join(project, 'slice.txt'), 'reviewed\n');
  git('commit', '-qam', 'Reviewed slice');
  const reviewed = git('rev-parse', 'HEAD');
  git('checkout', '-qb', 'feature', 'main');
  writeFileSync(join(project, 'feature.txt'), 'independent slice\n');
  git('add', '.');
  git('commit', '-qm', 'Advance feature independently');
  const feature = git('rev-parse', 'HEAD');
  const status = (value, includeDependent = true) => writeFileSync(queue, `# Queue

## 01 — First slice
**Mode** — AFK
**Blocked by** — None
**Status** — ${value}
**Feature branch** — refs/heads/feature
**Slice branch** — refs/heads/${sliceBranch}
**Reviewed commit** — ${reviewed}
${includeDependent ? `
## 02 — Dependent slice
**Mode** — AFK
**Blocked by** — 01
**Status** — Blocked
` : ''}`);
  status('Ready for review');
  return { project, git, queue, run, status, sliceBranch, reviewed, main, feature };
}

test('approval advances only the feature branch after the combined check and releases its dependent', () => {
  const { git, queue, run, status, reviewed, main, feature } = reviewedSlice();
  const waiting = run();
  assert.equal(waiting.status, 0, waiting.stderr);
  assert.match(waiting.stdout, /No eligible AFK ticket/);
  assert.equal(git('rev-parse', 'HEAD'), feature);
  status('Approved');
  const check = `
    const assert = require('node:assert/strict');
    const { readFileSync } = require('node:fs');
    const { execFileSync } = require('node:child_process');
    assert.equal(readFileSync('slice.txt', 'utf8').trim(), 'reviewed');
    assert.equal(readFileSync('feature.txt', 'utf8').trim(), 'independent slice');
    assert.equal(execFileSync('git', ['rev-parse', 'feature'], { encoding: 'utf8' }).trim(), ${JSON.stringify(feature)});
    assert.match(readFileSync(${JSON.stringify(queue)}, 'utf8'), /Status\\*\\* — Approved/);
  `;
  const integrated = run('--check', process.execPath, '-e', check);
  assert.equal(integrated.status, 0, integrated.stderr + integrated.stdout);
  assert.match(integrated.stdout, /Ticket 01: Done/);
  assert.match(readFileSync(queue, 'utf8'), /Status\*\* — Done/);
  assert.equal(git('rev-parse', 'HEAD^1'), feature);
  assert.equal(git('rev-parse', 'HEAD^2'), reviewed);
  assert.equal(git('rev-parse', 'main'), main);

  const next = run();
  assert.equal(next.status, 1);
  assert.match(next.stderr, /Supply the project check/);
});

test('a failed integration check preserves the slice and blocks dependents until reapproval', () => {
  const { git, queue, run, status, sliceBranch, reviewed, feature } = reviewedSlice();
  status('Approved');
  const failed = run('--check', process.execPath, '-e', 'throw new Error("Combined check failed")');
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stdout, /Ticket 01: Needs attention/);
  const report = readFileSync(failed.stdout.match(/^Report: (.+)$/m)[1].trim(), 'utf8');
  assert.match(report, /## Failure[\s\S]*Combined check failed/);
  const worktree = report.match(/^Integration worktree: (.+)$/m)[1].trim();
  assert.equal(readFileSync(join(worktree, 'slice.txt'), 'utf8').trim(), 'reviewed');
  assert.equal(git('rev-parse', 'HEAD'), feature);
  assert.equal(git('rev-parse', sliceBranch), reviewed);
  assert.match(readFileSync(queue, 'utf8'), /Status\*\* — Blocked/);
  assert.match(run().stdout, /No eligible AFK ticket/);

  status('Approved');
  const retried = run('--check', process.execPath, '--version');
  assert.equal(retried.status, 0, retried.stderr);
  assert.match(retried.stdout, /Ticket 01: Done/);
});

test('a merge conflict leaves the feature checkout and dependent intact', () => {
  const { project, git, queue, run, status, sliceBranch, reviewed, main } = reviewedSlice();
  writeFileSync(join(project, 'slice.txt'), 'conflicting change\n');
  git('commit', '-qam', 'Conflicting feature change');
  const feature = git('rev-parse', 'HEAD');
  status('Approved');
  const failed = run('--check', process.execPath, '-e', 'throw new Error("Check should not run")');
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stdout, /Ticket 01: Needs attention/);
  const report = readFileSync(failed.stdout.match(/^Report: (.+)$/m)[1].trim(), 'utf8');
  assert.match(report, /CONFLICT/);
  assert.doesNotMatch(report, /Check should not run/);
  assert.match(report, /Integration worktree:/);
  assert.equal(git('rev-parse', 'HEAD'), feature);
  assert.equal(git('rev-parse', sliceBranch), reviewed);
  assert.equal(git('rev-parse', 'main'), main);
  assert.equal(readFileSync(join(project, 'slice.txt'), 'utf8').trim(), 'conflicting change');
  assert.match(readFileSync(queue, 'utf8'), /Status\*\* — Blocked/);
  assert.match(run().stdout, /No eligible AFK ticket/);
});

test('approval cannot advance main even when main is recorded as the target', () => {
  const { git, queue, run, status, main } = reviewedSlice();
  git('checkout', '-q', 'main');
  status('Approved');
  writeFileSync(queue, readFileSync(queue, 'utf8').replace('refs/heads/feature', 'refs/heads/main'));
  const rejected = run('--check', process.execPath, '--version');
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stdout, /Ticket 01: Needs attention/);
  assert.equal(git('rev-parse', 'main'), main);
  assert.match(run().stdout, /No eligible AFK ticket/);
});

test('a project with only HITL, unapproved and blocked work launches no agent', () => {
  const project = mkdtempSync(join(tmpdir(), 'homerepo-queue-test-'));
  execFileSync('git', ['init', '-q', project]);
  writeFileSync(join(project, 'tickets.md'), `# Example queue

## 01 — Human decision
**Mode** — HITL
**Blocked by** — None
**Status** — Ready

## 02 — Unapproved change
**Mode** — AFK
**Blocked by** — None
**Status** — Pending approval

## 03 — Dependent change
**Mode** — AFK
**Blocked by** — 01
**Status** — Ready
`);
  const result = spawnSync(process.execPath, [runner], { cwd: project, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No eligible AFK ticket/);

  appendFileSync(join(project, 'tickets.md'), `
## 04 — Approved independent change
**Mode** — AFK
**Blocked by** — None
**Status** — Ready
`);
  const ready = spawnSync(process.execPath, [runner], { cwd: project, encoding: 'utf8' });
  assert.equal(ready.status, 1);
  assert.match(ready.stderr, /Supply the project check/);
});

test('an AFK ticket gets Ponytail instructions for the failing test and the passing change', () => {
  const { project, queue, status } = reviewedSlice();
  writeFileSync(join(project, 'spec.md'), 'Expose a visible slice marker.\n');
  status('Ready', false);

  const fakeCodex = join(project, 'fake-codex.cjs');
  writeFileSync(fakeCodex, `
    const assert = require('node:assert/strict');
    const { readFileSync, writeFileSync } = require('node:fs');
    const sandbox = process.argv[2];
    const prompt = readFileSync(0, 'utf8');
    assert.match(prompt, /Expose a visible slice marker/);
    if (sandbox === 'workspace-write') {
      assert.match(prompt, /Ponytail[\\s\\S]*test[\\s\\S]*fails[\\s\\S]*change[\\s\\S]*passes/);
      writeFileSync('marker.txt', 'ready\\n');
      writeFileSync(process.argv[3], 'Implemented the marker.');
    } else {
      assert.equal(sandbox, 'read-only');
      assert.doesNotMatch(prompt, /# Ponytail/);
      assert.equal(readFileSync('marker.txt', 'utf8'), 'ready\\n');
      writeFileSync(process.argv[3], 'PASS\\nThe marker is present.');
    }
  `);

  const preload = join(project, 'replace-codex.cjs');
  writeFileSync(preload, `
    const childProcess = require('node:child_process');
    const { execFile, spawnSync } = childProcess;
    childProcess.spawnSync = (command, args, options) => command === 'codex'
      ? { status: 0, stdout: 'Logged in using ChatGPT', stderr: '' }
      : spawnSync(command, args, options);
    childProcess.execFile = (command, args, ...rest) => {
      if (command !== 'codex') return execFile(command, args, ...rest);
      const sandbox = args[args.indexOf('--sandbox') + 1];
      const output = args[args.indexOf('-o') + 1];
      return execFile(process.execPath, [${JSON.stringify(fakeCodex)}, sandbox, output], ...rest);
    };
    require('node:module').syncBuiltinESMExports();
  `);

  const result = spawnSync(process.execPath, ['--require', preload, runner, '--check', process.execPath, '--version'], {
    cwd: project, encoding: 'utf8',
  });
  const report = result.stdout.match(/^Report: (.+)$/m)?.[1].trim();
  assert.equal(result.status, 0, report ? readFileSync(report, 'utf8') : result.stderr);
  assert.match(readFileSync(queue, 'utf8'), /Status\*\* — Ready for review/);
});

test('watch mode integrates on approval and a completed queue can be restarted', { timeout: 15000 }, async t => {
  const { project, queue, git, status, reviewed, feature } = reviewedSlice();
  status('Ready for review', false);
  const child = spawn(process.execPath, [runner, '--watch', '--check', process.execPath, '--version'], { cwd: project });
  t.after(() => child.kill());
  const closed = once(child, 'close');
  const firstOutput = Promise.race([
    once(child.stdout, 'data'),
    closed.then(([code]) => { throw new Error(`Runner exited early: ${code}`); }),
  ]);
  assert.match(String((await firstOutput)[0]), /Waiting/);
  assert.equal(child.exitCode, null);
  status('Approved', false);
  assert.deepEqual(await closed, [0, null]);
  assert.match(readFileSync(queue, 'utf8'), /Status\*\* — Done/);
  assert.equal(git('rev-parse', 'HEAD^1'), feature);
  assert.equal(git('rev-parse', 'HEAD^2'), reviewed);

  const restart = spawnSync(process.execPath, [runner, '--watch', '--check', process.execPath, '--version'], { cwd: project, encoding: 'utf8' });
  assert.equal(restart.status, 0, restart.stderr);
  assert.match(restart.stdout, /All discovered tickets are Done/);
  assert.doesNotMatch(restart.stdout, /Starting ticket/);
});
