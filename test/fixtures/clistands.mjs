// Stand-ins for the CLIs and where they come from, for really running the
// commands WebAiTeX offers for a terminal: a registry of its own (npm, pnpm
// and Bun install from it for real), programs that answer --version and write
// down how they were called, and a `sudo` that starts them as sudo does.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { shq } from '../../shared/shellquote.js';

export const PKG = { codex: '@openai/codex', claude: '@anthropic-ai/claude-code' };

/** A program: `--version` prints the version, `update` makes it 2.1.0, everything else is written to calls.log. */
export function program(file, { version = '2.0.0', log = null, vars = [] } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.version`, version);
  fs.writeFileSync(file, `#!/bin/sh
self=${shq(file)}
case "$1" in --version) cat "$self.version"; exit 0 ;; update) printf 2.1.0 > "$self.version"; echo updated; exit 0 ;; esac
${log ? `printf '%s\\n' "$self $*${vars.map((v) => ` ${v}=$${v}`).join('')}" >> ${shq(log)}` : ''}
`, { mode: 0o755 });
  return file;
}

/** The registry: both CLIs, 2.0.0 and 2.1.0 (the latest), each a package whose command prints its version. */
export async function registry(dir) {
  const tarballs = {};
  for (const name of Object.values(PKG)) {
    for (const version of ['2.0.0', '2.1.0']) {
      const d = path.join(dir, `pack-${name.replace(/\W+/g, '-')}-${version}`, 'package');
      fs.mkdirSync(d, { recursive: true });
      const bin = name === PKG.codex ? 'codex' : 'claude';
      fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name, version, bin: { [bin]: 'cli.js' } }));
      fs.writeFileSync(path.join(d, 'cli.js'), `#!/usr/bin/env node\nconsole.log('${version}');\n`, { mode: 0o755 });
      const file = path.join(path.dirname(d), 'p.tgz');
      execFileSync('tar', ['-czf', file, '-C', path.dirname(d), 'package']);
      tarballs[`${name}@${version}`] = fs.readFileSync(file);
    }
  }
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const tar = /^\/tar\/(.+)$/.exec(url);
    if (tar) { res.end(tarballs[tar[1]]); return; }
    const name = Object.values(PKG).find((n) => url === `/${n}`);
    if (!name) { res.statusCode = 404; res.end('{}'); return; }
    const versions = Object.fromEntries(['2.0.0', '2.1.0'].map((v) => {
      const data = tarballs[`${name}@${v}`];
      return [v, { name, version: v, bin: { [name === PKG.codex ? 'codex' : 'claude']: 'cli.js' }, dist: { tarball: `http://127.0.0.1:${server.address().port}/tar/${encodeURIComponent(`${name}@${v}`)}`, shasum: crypto.createHash('sha1').update(data).digest('hex'), integrity: `sha512-${crypto.createHash('sha512').update(data).digest('base64')}` } }];
    }));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ name, 'dist-tags': { latest: '2.1.0' }, versions, time: { '2.0.0': '2024-01-01T00:00:00.000Z', '2.1.0': '2024-02-01T00:00:00.000Z' } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

/** Run a command line in a shell to its end: { code, out }. */
export const inShell = (shell, args, command, env, cwd = '/') => new Promise((resolve) => {
  let out = '';
  const p = spawn(shell, [...args, '-c', command], { env, cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const timer = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } }, 60000);
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: e.message }); });
  p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
});
