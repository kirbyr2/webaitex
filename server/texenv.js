// The TeX environment: where WebAiTeX finds latexmk, synctex, the engines
// (formula previews) and kpsewhich. Settings → Building → TeX bin directory
// (`texBinDir`) is put in front of PATH for every one of them, so a TeX
// distribution that is not on the service's PATH works without editing the
// configuration file; empty keeps the service's own PATH.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from './config.js';

/** The programs the Settings page reports on (formula previews use one engine at a time). */
export const TEX_TOOLS = ['latexmk', 'synctex', 'pdflatex', 'xelatex', 'lualatex', 'kpsewhich'];

/** PATH with the configured TeX bin directory first. */
export function texPath(cfg = loadConfig(), base = process.env.PATH || '') {
  const dir = typeof cfg.texBinDir === 'string' ? cfg.texBinDir.trim() : '';
  return dir ? `${dir}${path.delimiter}${base}` : base;
}

/** A child-process environment for TeX programs (spawn looks the command up on env.PATH). */
export function texEnv(env = process.env, cfg = loadConfig()) {
  return { ...env, PATH: texPath(cfg, env.PATH || '') };
}

function executable(f) {
  try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; }
}

/** The file a command resolves to on a PATH string (an absolute command is checked as is), or null. */
export function which(cmd, pathStr) {
  if (!cmd) return null;
  if (cmd.includes('/')) return executable(cmd) ? cmd : null;
  for (const dir of String(pathStr || '').split(path.delimiter)) {
    if (!dir) continue;
    const f = path.join(dir, cmd);
    if (executable(f)) return f;
  }
  return null;
}

/** Where each TeX program is found with the current settings: { name: path | null }. */
export function texStatus(cfg = loadConfig()) {
  const p = texPath(cfg);
  const cmd = { latexmk: cfg.latexmkPath || 'latexmk', synctex: cfg.synctexPath || 'synctex' };
  return Object.fromEntries(TEX_TOOLS.map((t) => [t, which(cmd[t] || t, p)]));
}

/** Validate a texBinDir value from Settings: '' or an existing absolute directory. Returns the cleaned value. */
export function checkTexBinDir(v) {
  if (typeof v !== 'string') throw new Error('The TeX bin directory must be a path');
  let dir = v.trim().replace(/(.)\/+$/, '$1');
  if (!dir) return '';
  if (dir === '~' || dir.startsWith('~/')) dir = path.join(os.homedir(), dir.slice(1));
  if (!path.isAbsolute(dir)) throw new Error('The TeX bin directory must be an absolute path');
  let st = null;
  try { st = fs.statSync(dir); } catch { /* missing */ }
  if (!st || !st.isDirectory()) throw new Error('The TeX bin directory does not exist');
  return dir;
}
