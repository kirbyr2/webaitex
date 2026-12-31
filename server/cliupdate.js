// Updating a CLI with one tap (phones, which have no Terminal): the server
// runs the update command itself, in the background, whatever becomes of the
// page. Pages name only the CLI; the command is made here (cliinstall.js).
// One update of a CLI at a time; its state is part of what every device reads
// (updates.js cliStatus).
import { spawn } from 'node:child_process';
import os from 'node:os';

/** Far longer than an update takes. (WEBAITEX_CLI_UPDATE_TIMEOUT_MS: for the tests.) */
const LIMIT_MS = Number(process.env.WEBAITEX_CLI_UPDATE_TIMEOUT_MS) || 15 * 60_000;
const OUTPUT_CHARS = 60_000;

const jobs = new Map(); // agent → { state: 'running' | 'failed' | 'done', from, to, startedAt, reason, output }
export const updateJob = (agent) => jobs.get(agent) || null;

/** Plain text of a terminal's output: no colors, and a line drawn over (a progress bar) as it was last. */
const plain = (s) => s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]/g, '').replace(/\r\n/g, '\n').replace(/^.*\r(?=[^\n])/gm, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');

/** Run a command to its end: { code, output }, or { timeout } when it was stopped, or { error }. */
function run(command) {
  return new Promise((resolve) => {
    let output = ''; let p = null; let timer = null; let ended = false; let stopped = false;
    const done = (r) => { if (ended) return; ended = true; clearTimeout(timer); resolve({ ...r, output: plain(output).trim() }); };
    // In a group of its own, so that all of it can be stopped.
    try { p = spawn('/bin/sh', ['-c', command], { cwd: os.homedir(), env: process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { done({ error: e.message }); return; }
    const kill = (signal) => { try { process.kill(-p.pid, signal); } catch { /* gone */ } };
    timer = setTimeout(() => {
      stopped = true;
      kill('SIGTERM');
      setTimeout(() => { kill('SIGKILL'); done({ timeout: true }); }, 3000);
    }, LIMIT_MS);
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { output = (output + d).slice(-OUTPUT_CHARS); });
    p.on('error', (e) => done({ error: e.message }));
    // (Something it left running may keep its output open: the command itself has ended.)
    p.on('exit', (code, signal) => { if (!stopped) setTimeout(() => done({ code: code === null ? signal : code }), 300); });
    p.on('close', (code, signal) => { if (!stopped) done({ code: code === null ? signal : code }); });
  });
}

/**
 * Start an update, or go on with the one that runs. installed() is asked again
 * at the end: an update that leaves the old version there has failed. applied:
 * the new version is there (the processes reload). changed: tell every device.
 */
export function startUpdate(agent, { command, from, to, installed, applied, changed }) {
  if ((jobs.get(agent) || {}).state === 'running') return jobs.get(agent);
  const job = { state: 'running', command, from, to, startedAt: Date.now() };
  const end = (r) => { jobs.set(agent, { ...job, ...r, endedAt: Date.now() }); changed(); };
  jobs.set(agent, job);
  changed();
  (async () => {
    const r = await run(command);
    const output = `$ ${command}\n${r.output}`;
    if (r.timeout) return end({ state: 'failed', reason: { type: 'timeout', minutes: Math.max(1, Math.round(LIMIT_MS / 60_000)) }, output });
    if (r.error) return end({ state: 'failed', reason: { type: 'start', message: r.error }, output });
    if (r.code !== 0) return end({ state: 'failed', reason: { type: 'exit', code: r.code }, output });
    const now = await installed();
    if (!now) return end({ state: 'failed', reason: { type: 'missing' }, output });
    if (now === from) return end({ state: 'failed', reason: { type: 'same', version: now }, output });
    await applied();
    return end({ state: 'done', to: now });
  })().catch((e) => end({ state: 'failed', reason: { type: 'start', message: e.message }, output: `$ ${command}` }));
  return job;
}
