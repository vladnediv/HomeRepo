import { execFile, spawnSync } from 'node:child_process';
import {
  mkdtempSync, readFileSync, renameSync, writeFileSync, existsSync, unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function run(command, args, cwd, options = {}) {
  const result = spawnSync(command, args, {
    cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with ${result.status ?? result.signal}\n${result.stderr}${result.stdout}`);
  }
  return result.stdout.trim();
}

const git = (cwd, ...args) => run('git', args, cwd);
const headings = /^## (\d+) [—-] .+$/gm;
const statusLine = /^(\*\*Status\*\* [—-] )([^\r\n]+)/m;
const reviewFields = { feature: 'Feature branch', branch: 'Slice branch', commit: 'Reviewed commit' };
const reviewLine = label => new RegExp(`^\\*\\*${label}\\*\\* [—-] ([^\\r\\n]+)(?:\\r?\\n|$)`, 'm');

function readQueue(path) {
  const content = readFileSync(path, 'utf8');
  const sections = [...content.matchAll(headings)];
  const tickets = sections.map((heading, index) => {
    const start = heading.index;
    const end = sections[index + 1]?.index ?? content.length;
    const body = content.slice(start, end);
    const blockers = body.match(/^\*\*Blocked by\*\* [—-] (.+)$/m)?.[1].trim();
    return {
      id: heading[1], start, end, body,
      status: body.match(statusLine)?.[2].trim(),
      afk: /^\*\*Mode\*\* [—-] AFK(?:[.\s]|$)/m.test(body),
      blockers: /^None\b/i.test(blockers ?? '') ? [] : blockers?.split(',').map(id => id.trim()),
    };
  });
  return { content, tickets };
}

function setStatus(path, ticket, from, to, review) {
  const { content, tickets } = readQueue(path);
  const current = tickets.find(item => item.id === ticket.id);
  if (!current || current.status !== from || tickets.filter(item => item.id === ticket.id).length !== 1 ||
      (from === 'Approved' && current.body !== ticket.body)) {
    throw new Error(`Ticket ${ticket.id} changed state in ${path}`);
  }
  let updated = current.body;
  const newline = updated.includes('\r\n') ? '\r\n' : '\n';
  let status = to;
  if (review) {
    for (const [key, label] of Object.entries(reviewFields)) {
      updated = updated.replace(reviewLine(label), '');
      status += `${newline}**${label}** — ${review[key]}`;
    }
  }
  updated = updated.replace(statusLine, (_, label) => label + status);
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, content.slice(0, current.start) + updated + content.slice(current.end), { flag: 'wx' });
  try {
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

function queueTickets(path) {
  const { tickets } = readQueue(path);
  if (new Set(tickets.map(ticket => ticket.id)).size !== tickets.length) {
    throw new Error(`Duplicate ticket IDs in ${path}`);
  }
  return tickets;
}

function eligibleTickets(tickets) {
  return tickets.filter(ticket =>
    ticket.afk && ['Ready', 'Blocked'].includes(ticket.status) &&
    ticket.blockers?.every(id => tickets.some(blocker => blocker.id === id && blocker.status === 'Done')),
  );
}

function runAsync(command, args, cwd, { input, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      cwd, maxBuffer: 8 * 1024 * 1024, ...options,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${error.message}\n${stderr}${stdout}`));
      else resolve(stdout.trim());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function checkProject(check, worktree, revision) {
  const isCleanRevision = () =>
    git(worktree, 'rev-parse', 'HEAD') === revision && !git(worktree, 'status', '--porcelain');
  if (!isCleanRevision()) throw new Error('The worktree changed before the project check.');
  const output = await runAsync(check[0], check.slice(1), worktree, { timeout: 10 * 60 * 1000 });
  if (!isCleanRevision()) throw new Error('The project check changed the worktree or its HEAD.');
  return output || 'Passed.';
}

async function executeTicket(root, queue, ticket, check) {
  const spec = readFileSync(join(dirname(queue), 'spec.md'), 'utf8');
  const ponytail = readFileSync(new URL('../.agents/skills/ponytail/SKILL.md', import.meta.url), 'utf8').trim();
  const base = git(root, 'rev-parse', 'HEAD');
  const feature = git(root, 'rev-parse', '--symbolic-full-name', 'HEAD');
  const folder = mkdtempSync(join(tmpdir(), 'homerepo-ticket-'));
  const worktree = join(folder, 'worktree');
  const branch = `homerepo/ticket-${ticket.id}-${folder.split(/[\\/]/).at(-1)}`;
  const report = join(folder, 'report.md');
  const output = join(folder, 'agent-output.txt');
  const env = { ...process.env };
  delete env.CODEX_API_KEY;
  delete env.OPENAI_API_KEY;
  const login = spawnSync('codex', ['login', 'status'], { cwd: root, env, encoding: 'utf8' });
  if (login.error) throw login.error;
  if (login.status !== 0 || !/logged in using chatgpt/i.test(login.stdout + login.stderr)) {
    throw new Error('Sign in with ChatGPT in the Codex CLI before running an AFK ticket.');
  }
  const context = `Feature spec:\n${spec}\n\nApproved ticket:\n${ticket.body}`;
  const notes = [`# Ticket ${ticket.id}`, `Branch: ${branch}`, `Worktree: ${worktree}`];
  const agent = async (sandbox, prompt) => {
    if (existsSync(output)) unlinkSync(output);
    await runAsync('codex', ['exec', '--ephemeral', '--sandbox', sandbox, '-o', output, '-'], worktree, {
      env, input: prompt, timeout: 30 * 60 * 1000,
    });
    return readFileSync(output, 'utf8').trim();
  };

  setStatus(queue, ticket, ticket.status, 'Running');
  writeFileSync(report, notes.join('\n\n') + '\n');
  console.log(`Starting ticket ${ticket.id} from ${queue}\nWorktree: ${worktree}`);
  let finalStatus = 'Needs attention';
  let reviewedSlice;
  try {
    git(root, 'worktree', 'add', '-b', branch, worktree, base);
    const implementation = await agent('workspace-write', `Implement this slice in the current worktree. Follow the target repository's rules and use TDD with the Ponytail instructions below for behavior changes. Use the public test interface agreed in the ticket or spec. If an older ticket leaves it implicit, use the existing public interface that exposes the requested behavior.
Leave staging, commits and integration to the runner. Do not edit the planning queue. Report how to try the result and which checks you ran, including the failing and passing test results for behavior changes.

${ponytail}

${context}`);
    notes.push('## Implementation', implementation);
    git(worktree, 'add', '--all');
    git(worktree, 'commit', '-m', `Implement ticket ${ticket.id}`);
    const revision = git(worktree, 'rev-parse', 'HEAD');
    const review = await agent('read-only',
      `Independently review git diff ${base}..${revision} against project conventions and the requirements below. Begin your final reply with exactly PASS if there are no blocking findings, or FAIL otherwise. Explain your verdict.\n\n${context}`);
    notes.push('## Independent review', review);
    if (review.split(/\r?\n/, 1)[0].trim() !== 'PASS') {
      throw new Error('Independent review did not pass.');
    }
    notes.push('## Project check', await checkProject(check, worktree, revision));
    reviewedSlice = { feature, branch: `refs/heads/${branch}`, commit: revision };
    finalStatus = 'Ready for review';
  } catch (error) {
    notes.push('## Failure', error.message);
    process.exitCode = 1;
  } finally {
    writeFileSync(report, notes.join('\n\n') + '\n');
    setStatus(queue, ticket, 'Running', finalStatus, reviewedSlice);
    console.log(`Ticket ${ticket.id}: ${finalStatus}\nReport: ${report}`);
  }
}

async function integrateTicket(root, queue, ticket, check) {
  const { feature, branch, commit } = Object.fromEntries(Object.entries(reviewFields).map(([key, label]) =>
    [key, ticket.body.match(reviewLine(label))?.[1].trim()]));
  const folder = mkdtempSync(join(tmpdir(), 'homerepo-integration-'));
  const worktree = join(folder, 'worktree');
  const report = join(folder, 'report.md');
  const notes = [`# Integrate ticket ${ticket.id}`, `Feature branch: ${feature}`, `Slice branch: ${branch}`, `Reviewed commit: ${commit}`];
  const merge = (cwd, ...args) => git(cwd, 'merge', '--no-edit', '--no-autostash', '--no-overwrite-ignore', ...args);
  let status = 'Needs attention';
  console.log(`Integrating ticket ${ticket.id} from ${queue}`);
  try {
    if (!branch?.startsWith(`refs/heads/homerepo/ticket-${ticket.id}-`) || !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(commit)) {
      throw new Error('The ticket has no recorded reviewed slice. Run it through review before approving it.');
    }
    const currentBranch = () => git(root, 'rev-parse', '--symbolic-full-name', 'HEAD');
    if (!feature?.startsWith('refs/heads/') || /^refs\/heads\/(main|master)$/i.test(feature) || currentBranch() !== feature) {
      throw new Error('Integration requires the recorded feature branch to be checked out. Start slices from a local feature branch.');
    }
    if (git(root, 'rev-parse', '--verify', `${branch}^{commit}`) !== commit) {
      throw new Error('The slice branch changed after review. Run it through review before approving it.');
    }
    const base = git(root, 'rev-parse', 'HEAD');
    git(root, 'worktree', 'add', '--detach', worktree, base);
    merge(worktree, '--ff', commit);
    const candidate = git(worktree, 'rev-parse', 'HEAD');
    notes.push(`Integration commit: ${candidate}`);
    const queuePath = relative(root, queue).split(sep).join('/');
    if (git(worktree, '--literal-pathspecs', 'diff', '--name-only', base, candidate, '--', queuePath)) {
      throw new Error('The slice changes its own planning queue.');
    }
    notes.push('## Project check', await checkProject(check, worktree, candidate));
    if (queueTickets(queue).find(item => item.id === ticket.id)?.body !== ticket.body) {
      throw new Error('The ticket changed while integration was being checked.');
    }
    if (currentBranch() !== feature || git(root, 'rev-parse', 'HEAD') !== base) {
      throw new Error('The feature checkout changed while integration was being checked.');
    }
    merge(root, '--ff-only', candidate);
    status = 'Done';
  } catch (error) {
    if (existsSync(worktree)) notes.push(`Integration worktree: ${worktree}`);
    notes.push('## Failure', error.message);
    process.exitCode = 1;
  }
  writeFileSync(report, notes.join('\n\n') + '\n');
  setStatus(queue, ticket, 'Approved', status);
  console.log(`Ticket ${ticket.id}: ${status}\nReport: ${report}`);
  if (status === 'Done') {
    try {
      git(root, 'worktree', 'remove', worktree);
    } catch (error) {
      console.error(`Could not remove integration worktree ${worktree}\n${error.message}`);
    }
  }
}

function discoverQueues(root) {
  const queues = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')
    .split('\0').filter(path => /(^|\/)tickets\.md$/.test(path)).sort();
  return [...new Set(queues)].map(path => resolve(root, path)).filter(existsSync)
    .map(path => ({ path, tickets: queueTickets(path) }));
}

function readyWork(queues) {
  return queues.flatMap(({ path, tickets }) => eligibleTickets(tickets).map(ticket => ({ path, ticket })));
}

function nextApproval(queues) {
  for (const { path, tickets } of queues) {
    const ticket = tickets.find(item => item.afk && item.status === 'Approved');
    if (ticket) return { path, ticket };
  }
}

async function watchQueues(root, check) {
  const jobs = new Set();
  let integration;
  let stopping = false;
  let waiting = false;
  const stop = () => {
    if (!stopping) console.log('Stopping dispatch. Waiting for active tickets to finish.');
    stopping = true;
  };
  const onError = error => {
    console.error(error.message);
    process.exitCode = 1;
    stop();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    while (!stopping) {
      const queues = discoverQueues(root);
      if (queues.every(queue => queue.tickets.every(ticket => ticket.status === 'Done'))) {
        console.log('All discovered tickets are Done.');
        return;
      }
      const approval = nextApproval(queues);
      if (!integration && approval) {
        integration = integrateTicket(root, approval.path, approval.ticket, check)
          .catch(onError).finally(() => { integration = undefined; });
      }
      for (const { path, ticket } of readyWork(queues).slice(0, 2 - jobs.size)) {
        const job = executeTicket(root, path, ticket, check).catch(onError).finally(() => jobs.delete(job));
        jobs.add(job);
      }
      const idle = jobs.size === 0 && !integration;
      if (idle && !waiting) console.log('Waiting for review, HITL work, or an eligible AFK ticket.');
      waiting = idle;
      const active = integration ? [...jobs, integration] : [...jobs];
      await Promise.race([delay(1000), ...active]);
    }
  } finally {
    await Promise.all([...jobs, integration]);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

try {
  const root = git(process.cwd(), 'rev-parse', '--show-toplevel');
  const args = process.argv.slice(2);
  const watch = args[0] === '--watch';
  const [flag, ...check] = watch ? args.slice(1) : args;
  const queues = watch ? [] : discoverQueues(root);
  if (watch || nextApproval(queues) || readyWork(queues).length) {
    if (flag !== '--check' || !check.length) throw new Error('Supply the project check as --check <executable> [arguments].');
    const lock = join(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'homerepo-ticket.lock');
    writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' });
    try {
      if (watch) {
        await watchQueues(root, check);
      } else {
        const current = discoverQueues(root);
        const approval = nextApproval(current);
        const candidate = readyWork(current)[0];
        if (approval) await integrateTicket(root, approval.path, approval.ticket, check);
        else if (candidate) await executeTicket(root, candidate.path, candidate.ticket, check);
      }
    } finally {
      unlinkSync(lock);
    }
  } else {
    console.log('No eligible AFK ticket.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
