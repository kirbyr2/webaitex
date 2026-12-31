// Silent update checks (update28): WebAiTeX's latest GitHub Release (latest.js)
// and the official stable versions of the installed CLIs (Codex and Claude
// Code, from the npm registry's `latest` tag; Antigravity, from the release
// manifest its installer reads), at startup and every 6 hours;
// a failed check waits for the next one. Nothing is downloaded, and no
// conversation or model call is made. The result is shared by every client
// and saved (updates.json in the configuration directory).
//
// Notices are shown once per sign-in (local mode: once per start of the
// backend), rechecked on the server first: a CLI update, a newer WebAiTeX,
// and a CLI updated while an older process still runs (Reload).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { loadConfig, CONFIG_DIR, writeJsonAtomic } from './config.js';
import { compareVersions, CHECK_EVERY } from './latest.js';
import { updateCommand } from './cliinstall.js';
import { updateJob } from './cliupdate.js';

// WEBAITEX_NPM_REGISTRY: only for the tests (a local stand-in for the registry).
const REGISTRY = (process.env.WEBAITEX_NPM_REGISTRY || 'https://registry.npmjs.org').replace(/\/$/, '');
// WEBAITEX_AGY_MANIFESTS: likewise for Antigravity's release manifests.
const AGY_MANIFESTS = (process.env.WEBAITEX_AGY_MANIFESTS || 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests').replace(/\/$/, '');
/** This server's platform as Antigravity's manifests name it (darwin_arm64, linux_amd64, windows_amd64, …). */
export const agyPlatform = (platform = process.platform, arch = process.arch) => `${platform === 'win32' ? 'windows' : platform}_${arch === 'x64' ? 'amd64' : arch}`;
export const CLIS = {
  codex: { name: 'Codex', pkg: '@openai/codex', path: () => loadConfig().codexPath || 'codex' },
  claude: { name: 'Claude Code', pkg: '@anthropic-ai/claude-code', path: () => loadConfig().claudePath || 'claude', own: 'claude update' },
  antigravity: { name: 'Antigravity', manifest: () => `${AGY_MANIFESTS}/${agyPlatform()}.json`, path: () => loadConfig().antigravityPath || 'agy', own: 'agy update' },
};
const FILE = path.join(CONFIG_DIR, 'updates.json');

let saved = null; // { cli: { codex: { latest, checkedAt }, claude: … } }
function load() {
  if (saved) return saved;
  try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { saved = null; }
  if (!saved || typeof saved !== 'object' || !saved.cli || typeof saved.cli !== 'object') saved = { cli: {} };
  return saved;
}
function persist() { try { writeJsonAtomic(FILE, saved); } catch (e) { console.error('updates:', e.message); } }

const VERSION_RE = /(\d+\.\d+\.\d+)/;
/** The installed CLI's version (`<cli> --version`), or null when it isn't installed. */
export function installedVersion(agent, { timeoutMs = 10000 } = {}) {
  const c = CLIS[agent];
  if (!c) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      execFile(c.path(), ['--version'], { timeout: timeoutMs, env: process.env }, (err, stdout) => {
        const m = VERSION_RE.exec(String(stdout || ''));
        resolve(!err && m ? m[1] : null);
      });
    } catch { resolve(null); }
  });
}

// The version of the CLI processes WebAiTeX launched: the installed one when the backend started or last reloaded them.
const loaded = {};
/** Record the version the running processes use (at start, and after Reload). */
export async function markLoaded(agent) { loaded[agent] = await installedVersion(agent); return loaded[agent]; }

/** Ask the registry for the CLI's latest stable version; on failure the saved result stays. Returns { ok, latest, error }. */
export async function checkCli(agent, { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const c = CLIS[agent];
  if (!c) return { ok: false, error: 'unknown agent' };
  try {
    const res = await fetchImpl(c.manifest ? c.manifest() : `${REGISTRY}/${c.pkg.replace('/', '%2F')}/latest`, { headers: { accept: 'application/json', 'user-agent': 'WebAiTeX' }, credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const m = /^(\d+\.\d+\.\d+)$/.exec(String((j && j.version) || ''));
    if (!m) throw new Error('no version');
    load().cli[agent] = { latest: m[1], checkedAt: Date.now() };
    persist();
    return { ok: true, latest: m[1] };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** One CLI's state: installed, latest (last successful check), loaded, and whether an update or a reload is due. */
export async function cliStatus(agent) {
  const installed = await installedVersion(agent);
  const s = load().cli[agent] || {};
  const latest = typeof s.latest === 'string' ? s.latest : null;
  const running = loaded[agent] || null;
  const update = !!(installed && latest && compareVersions(installed, latest) < 0);
  const job = updateJob(agent);
  return {
    agent, name: CLIS[agent].name, installed, latest, running, checkedAt: s.checkedAt || null, update,
    // How to update it, for the user to run (Settings types it into the Terminal), and a phone's update by one tap.
    ...(update ? { how: await updateCommand(agent, CLIS[agent], { executable: CLIS[agent].path() }) } : {}),
    ...(job ? { job } : {}),
    reload: !!(installed && running && installed !== running),
  };
}

/**
 * The notices still due, rechecked now: Reload first (a CLI updated while an
 * older process runs), then a newer WebAiTeX, then CLI updates.
 */
export async function pendingNotices({ version, latest }) {
  const out = [];
  const st = await Promise.all(Object.keys(CLIS).map((a) => cliStatus(a)));
  for (const s of st) if (s.reload) out.push({ type: 'reload', agent: s.agent, name: s.name, installed: s.installed, running: s.running });
  if (latest && latest.newer) out.push({ type: 'webaitex', running: version, latest: latest.version, url: latest.url });
  for (const s of st) if (s.update && !s.reload) out.push({ type: 'cli', agent: s.agent, name: s.name, installed: s.installed, latest: s.latest });
  return out;
}

/** At start: the versions of the processes about to be launched. */
export function markAllLoaded() { for (const a of Object.keys(CLIS)) markLoaded(a).catch(() => {}); }

let timer = null;
/** At start and every 6 hours: every installed CLI (WebAiTeX's own check is latest.js's). */
export function startUpdateChecks() {
  if (timer) return;
  const run = async () => {
    for (const a of Object.keys(CLIS)) {
      if (await installedVersion(a)) await checkCli(a);
    }
  };
  run().catch(() => {});
  timer = setInterval(() => run().catch(() => {}), CHECK_EVERY);
  if (timer.unref) timer.unref();
}

// Local mode has no sign-in: the notices are shown once per start of the backend.
let localOwed = true;
export function takeLocalNotices() { const v = localOwed; localOwed = false; return v; }
