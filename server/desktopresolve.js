// The desktop app opens a folder or a project entry of its computer
// (File → Open Folder…, a drop, "Open in WebAiTeX", start-up arguments). It
// always asks the same question, and the server answers it, since only the
// server knows what it can see:
//   1. the native path, when it exists here and lies inside the root (a
//      server on the same computer; a Windows path is translated to its WSL
//      path when the server runs in WSL);
//   2. else the path relative to the desktop's local root, under the root
//      (a server whose root is synced to that folder);
//   3. else an error that names the folder and the root.
// An entry is read from the server's own copy when it resolves, else from
// the content the app sent.
import fs from 'node:fs';
import path from 'node:path';
import { relativeTo, parseEntry, entryTarget, normalizePosix, MAX_ENTRY_BYTES } from '../shared/links.js';

/**
 * A path chosen on Windows, as a path inside WSL:
 *   \\wsl.localhost\Ubuntu\home\mei\p  or  \\wsl$\Ubuntu\home\mei\p  -> { path: '/home/mei/p', distro: 'Ubuntu' }
 *   C:\Users\mei\Papers                                             -> { path: '/mnt/c/Users/mei/Papers', distro: null }
 * Anything else: null.
 */
export function windowsToWsl(native, { automount = '/mnt/' } = {}) {
  if (typeof native !== 'string' || !native) return null;
  const s = native.replace(/\//g, '\\');
  const unc = /^\\\\(?:\?\\UNC\\)?(wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)?$/i.exec(s);
  if (unc) {
    const rest = (unc[3] || '\\').replace(/\\+/g, '/');
    return { path: path.posix.normalize(rest).replace(/(.)\/$/, '$1'), distro: unc[2] };
  }
  const drive = /^(?:\\\\\?\\)?([A-Za-z]):(\\.*)?$/.exec(s);
  if (drive) {
    const rest = (drive[2] || '').replace(/\\+/g, '/');
    const root = automount.endsWith('/') ? automount : `${automount}/`;
    return { path: path.posix.normalize(`${root}${drive[1].toLowerCase()}${rest}`).replace(/(.)\/$/, '$1'), distro: null };
  }
  return null;
}

/**
 * A path of the desktop's computer as a path of this server, or null.
 * wsl: the distribution this server runs in (WSL_DISTRO_NAME), or null.
 */
export function serverPathOf(native, { wsl = process.env.WSL_DISTRO_NAME || null } = {}) {
  if (typeof native !== 'string' || !native || native.length > 4096) return null;
  if (native.startsWith('/')) return normalizePosix(native);
  if (!wsl) return null;
  const w = windowsToWsl(native);
  if (!w) return null;
  if (w.distro && w.distro.toLowerCase() !== wsl.toLowerCase()) return null;
  return w.path;
}

const statOf = (p, stat) => { try { return stat(p); } catch { return null; } };

/**
 * Resolve an open: { native, rel, entry } → { kind: 'folder', path, via }
 * or { kind: 'entry', repo, open, via, entryPath } or { error: { status,
 * reason, message, native, root } }.
 *   root: the server's root; entry: the entry's content as sent (or null).
 */
export function resolveDesktopOpen({ native = null, rel = null, entry = null, isEntry = false }, { root, wsl = process.env.WSL_DISTRO_NAME || null, stat = fs.statSync, read = (p) => fs.readFileSync(p, 'utf8') }) {
  const inside = (p) => relativeTo(root, p) !== null;
  const tries = [];
  const n = serverPathOf(native, { wsl });
  if (n) tries.push({ p: n, via: 'native' });
  if (typeof rel === 'string' && rel && rel.length < 4096 && !rel.startsWith('/')) {
    const r = normalizePosix(path.posix.join(root, rel));
    if (inside(r)) tries.push({ p: r, via: 'relative' });
  }
  const fail = (reason, message) => ({ error: { status: 404, reason, message, native, root } });
  for (const { p, via } of tries) {
    if (!inside(p)) continue;
    if (isEntry) {
      // The entry: the server's own copy, else the content sent (its folder must resolve).
      const st = statOf(p, stat);
      let text = null;
      if (st && st.isFile() && st.size <= MAX_ENTRY_BYTES) { try { text = read(p); } catch { text = null; } }
      if (text == null) {
        const dir = statOf(path.posix.dirname(p), stat);
        if (!dir || !dir.isDirectory() || typeof entry !== 'string') continue;
        text = entry;
      }
      const parsed = parseEntry(text);
      if (!parsed.ok) return { error: { status: 400, reason: parsed.reason, message: `The project entry cannot be used (${parsed.reason}).`, native, root } };
      const tg = entryTarget(path.posix.dirname(p), parsed, (a, b) => normalizePosix(path.posix.join(a, b)));
      return { kind: 'entry', repo: tg.repo, open: tg.file || null, via, entryPath: p };
    }
    const st = statOf(p, stat);
    if (st && st.isDirectory()) return { kind: 'folder', path: p, via };
  }
  return fail('not-found', `${native || rel || 'This folder'} is not on this server: it is neither inside the server's root (${root}) nor found under it by its path relative to the local root.`);
}
