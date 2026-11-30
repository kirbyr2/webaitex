// The optional environment file of the service (<config>/environment).
import fs from 'node:fs';

/**
 * Variables for the server and everything it starts (agents, Git, terminals)
 * from <config>/environment: KEY=VALUE lines, e.g. HTTPS_PROXY. A variable
 * already set (non-empty) in the service's environment wins. Returns the names applied.
 */
export function loadEnvironmentFile(file, env = process.env) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const applied = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) { console.error(`${file}: ignoring a line that is not KEY=VALUE`); continue; }
    let value = m[2];
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    if (env[m[1]] === undefined || env[m[1]] === '') { env[m[1]] = value; applied.push(m[1]); }
  }
  // With a proxy, traffic to this computer still goes direct.
  if (['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'all_proxy'].some((k) => env[k])) {
    for (const k of ['NO_PROXY', 'no_proxy']) {
      const have = (env[k] || '').split(',').map((x) => x.trim()).filter(Boolean);
      const add = ['localhost', '127.0.0.1', '::1'].filter((h) => !have.includes(h));
      if (add.length) env[k] = [...have, ...add].join(',');
    }
  }
  return applied;
}
