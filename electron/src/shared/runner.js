// Run this server with the app: when the servers start and stop (pure; the
// app gives it the functions that probe, prepare and start a server).
//   - A server starts when the first window needs it. A WebAiTeX server
//     already answering on its port (a service, say) is used and left
//     running: the app only attached to it and never stops it.
//   - It stops 30 s after its last window closed or moved to another server,
//     unless a window needs it again by then, and when the app quits.
'use strict';

const STOP_AFTER_MS = 30000;

/**
 * deps:
 *   probe(url) → Promise<info | null>          a WebAiTeX server answers at url
 *   prepare(server) → Promise<cfg>             the checkout, node and environment (throws a RunError)
 *   start(server, cfg, { onExit }) → Promise<backend>   backend: { url, stop() → Promise }
 *   onExit(serverId, code, tail)               a started server stopped by itself
 *   timers                                     { setTimeout, clearTimeout } (tests)
 */
function createRunner({ probe, prepare, start, onExit = () => {}, timers = { setTimeout, clearTimeout }, stopAfterMs = STOP_AFTER_MS }) {
  const runs = new Map(); // server id -> { users: Set, ready: Promise, backend, attached, timer, stopping }

  const runOf = (id) => {
    if (!runs.has(id)) runs.set(id, { users: new Set(), ready: null, backend: null, attached: false, timer: null, stopping: null });
    return runs.get(id);
  };

  /** A window (user) needs the server: resolves { url, attached } once it answers. */
  async function acquire(server, user, url) {
    const r = runOf(server.id);
    r.users.add(user);
    if (r.timer) { timers.clearTimeout(r.timer); r.timer = null; }
    if (r.stopping) await r.stopping;
    if (!r.ready) {
      r.ready = (async () => {
        if (await probe(url)) { r.attached = true; return { url, attached: true }; }
        const cfg = await prepare(server);
        const backend = await start(server, cfg, {
          onExit: (code, tail) => {
            if (runs.get(server.id) !== r || r.backend !== backend) return;
            r.backend = null;
            r.ready = null;
            onExit(server.id, code, tail);
          },
        });
        r.backend = backend;
        r.attached = false;
        return { url, attached: false };
      })();
      r.ready.catch(() => { if (runs.get(server.id) === r) r.ready = null; });
    }
    return r.ready;
  }

  /** A window no longer uses the server: the last one schedules the stop. */
  function release(serverId, user) {
    const r = runs.get(serverId);
    if (!r) return;
    r.users.delete(user);
    if (r.users.size || r.timer) return;
    r.timer = timers.setTimeout(() => { r.timer = null; if (!r.users.size) stop(serverId); }, stopAfterMs);
  }

  /** Stop a server the app started (an attached one is only forgotten). */
  function stop(serverId) {
    const r = runs.get(serverId);
    if (!r) return Promise.resolve();
    if (r.timer) { timers.clearTimeout(r.timer); r.timer = null; }
    const backend = r.backend;
    r.backend = null;
    r.ready = null;
    r.attached = false;
    if (!backend) return Promise.resolve();
    r.stopping = Promise.resolve(backend.stop()).catch(() => {}).finally(() => { r.stopping = null; });
    return r.stopping;
  }

  return {
    acquire,
    release,
    stop,
    /** Quitting: stop every server the app started. */
    stopAll: () => Promise.all([...runs.keys()].map(stop)),
    /** Whether the app started this server (and it still runs). */
    started: (serverId) => !!(runs.get(serverId) && runs.get(serverId).backend),
    attached: (serverId) => !!(runs.get(serverId) && runs.get(serverId).attached),
    users: (serverId) => (runs.get(serverId) ? runs.get(serverId).users.size : 0),
    /** Forget a removed server (after stopping it). */
    forget: (serverId) => stop(serverId).then(() => runs.delete(serverId)),
  };
}

/** Why a server can't be run: a message key, its variables, and the command or guide section that fixes it. */
class RunError extends Error {
  constructor(key, vars = {}, { command = null, guide = 'this-computer', detail = null } = {}) {
    super(key);
    this.key = key;
    this.vars = vars;
    this.command = command;
    this.guide = guide;
    this.detail = detail;
  }
}

module.exports = { createRunner, RunError, STOP_AFTER_MS };
