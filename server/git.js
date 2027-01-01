// Git panel operations implemented with the git CLI.
import { execFile } from 'node:child_process';
import { HttpError } from './basics.js';

function git(repo, args, { input, allowFail = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = execFile('git', args, { cwd: repo, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }, (err, stdout, stderr) => {
      if (err && !allowFail) reject(new HttpError(400, (stderr || err.message).trim()));
      else resolve({ stdout: String(stdout), stderr: String(stderr), code: err ? err.code : 0 });
    });
    if (input != null) { p.stdin.write(input); p.stdin.end(); }
  });
}

const safePath = (p) => {
  if (typeof p !== 'string' || !p || p.startsWith('-')) throw new HttpError(400, 'Invalid path');
  return p;
};
const safeRef = (r) => {
  if (typeof r !== 'string' || !r || r.startsWith('-') || /[\s~^:?*[\\]/.test(r)) throw new HttpError(400, 'Invalid ref');
  return r;
};

export async function status(repo) {
  const { stdout } = await git(repo, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  const out = { branch: null, upstream: null, ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  const recs = stdout.split('\0');
  for (let i = 0; i < recs.length; i += 1) {
    const r = recs[i];
    if (!r) continue;
    if (r.startsWith('# branch.head ')) out.branch = r.slice(14);
    else if (r.startsWith('# branch.upstream ')) out.upstream = r.slice(18);
    else if (r.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(r); if (m) { out.ahead = +m[1]; out.behind = +m[2]; } }
    else if (r[0] === '1' || r[0] === '2') {
      const parts = r.split(' ');
      const xy = parts[1];
      const file = r[0] === '1' ? parts.slice(8).join(' ') : parts.slice(9).join(' ');
      let orig = null;
      if (r[0] === '2') { orig = recs[i + 1]; i += 1; }
      if (xy[0] !== '.') out.staged.push({ path: file, status: xy[0], orig });
      if (xy[1] !== '.') out.unstaged.push({ path: file, status: xy[1], orig });
    } else if (r[0] === 'u') {
      out.conflicted.push({ path: r.split(' ').slice(10).join(' '), status: 'U' });
    } else if (r[0] === '?') out.untracked.push({ path: r.slice(2), status: '?' });
  }
  return out;
}

/**
 * The files present in the working tree, as Git sees them: tracked files that
 * still exist plus untracked files that are not ignored (never .git or ignored
 * build output). Repository-relative paths.
 */
export async function workingFiles(repo) {
  const [all, deleted] = await Promise.all([
    git(repo, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']),
    git(repo, ['ls-files', '-z', '--deleted']),
  ]);
  const gone = new Set(deleted.stdout.split('\0').filter(Boolean));
  return [...new Set(all.stdout.split('\0').filter(Boolean))].filter((f) => !gone.has(f));
}

/**
 * The files below each of these folders as Git sees them, in one look: also
 * those deleted since; a repository in one is left out. null for a folder
 * outside a repository. One shell starts Git for all of them: that takes less
 * than half the time of starting it from here for each.
 */
export function projectFiles(dirs) {
  const each = 'for d; do git -C "$d" ls-files -z --cached --others --exclude-standard 2>/dev/null; printf "\\0%s\\0" $?; done';
  return new Promise((resolve, reject) => {
    execFile('sh', ['-c', each, 'sh', ...dirs], { maxBuffer: Infinity, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }, (err, stdout) => {
      if (err) { reject(err); return; }
      // For each folder: its files, then an empty word and how Git ended.
      const words = stdout.split('\0');
      const out = [];
      for (let at = 0; out.length < dirs.length;) {
        const end = words.indexOf('', at);
        out.push(words[end + 1] === '0' ? [...new Set(words.slice(at, end))].filter((f) => !f.endsWith('/')) : null);
        at = end + 2;
      }
      resolve(out);
    });
  });
}

/** The repository a folder is or lies in, as Git itself finds it (an empty or broken .git is none), or null. */
export async function topOf(dir) {
  const r = await git(dir, ['rev-parse', '--show-toplevel'], { allowFail: true });
  return (!r.code && r.stdout.replace(/\n$/, '')) || null;
}

export async function diff(repo, { path, staged, commit }) {
  if (commit) {
    const args = ['show', '--format=%H%n%an <%ae>%n%ad%n%n%B', '--stat', '-p', safeRef(commit)];
    if (path) args.push('--', safePath(path));
    return (await git(repo, args)).stdout;
  }
  if (path) {
    const st = await git(repo, ['ls-files', '--error-unmatch', '--', safePath(path)], { allowFail: true });
    if (st.code !== 0 && !staged) {
      // Untracked file: show as new file.
      return (await git(repo, ['diff', '--no-index', '--', '/dev/null', path], { allowFail: true })).stdout;
    }
  }
  const args = ['diff'];
  if (staged) args.push('--cached');
  if (path) args.push('--', safePath(path));
  return (await git(repo, args)).stdout;
}

export async function stage(repo, paths) {
  await git(repo, ['add', '--', ...paths.map(safePath)]);
}

export async function unstage(repo, paths) {
  const head = await git(repo, ['rev-parse', '--verify', 'HEAD'], { allowFail: true });
  if (head.code === 0) await git(repo, ['reset', '-q', 'HEAD', '--', ...paths.map(safePath)]);
  else await git(repo, ['rm', '--cached', '-q', '--', ...paths.map(safePath)]);
}

export async function commit(repo, message, { all = false } = {}) {
  if (!message || !message.trim()) throw new HttpError(400, 'Commit message is required');
  const args = ['commit', '-F', '-'];
  if (all) args.splice(1, 0, '-a');
  return (await git(repo, args, { input: message })).stdout;
}

export async function branches(repo) {
  const { stdout } = await git(repo, ['branch', '--list', '--format=%(HEAD)%00%(refname:short)%00%(objectname:short)%00%(committerdate:relative)%00%(subject)'], { allowFail: true });
  return stdout.split('\n').filter(Boolean).map((l) => {
    const [head, name, sha, date, subject] = l.split('\0');
    return { current: head === '*', name, sha, date, subject };
  });
}

export async function checkout(repo, name, { create = false } = {}) {
  const args = create ? ['switch', '-c', safeRef(name)] : ['switch', safeRef(name)];
  return (await git(repo, args)).stdout;
}

export async function log(repo, { path, limit = 200 } = {}) {
  const args = ['log', `-n${Math.min(Number(limit) || 200, 1000)}`, '--format=%H%x00%h%x00%an%x00%ad%x00%s', '--date=iso-strict'];
  if (path) args.push('--', safePath(path));
  const r = await git(repo, args, { allowFail: true });
  return r.stdout.split('\n').filter(Boolean).map((l) => {
    const [sha, short, author, date, subject] = l.split('\0');
    return { sha, short, author, date, subject };
  });
}

export async function commitFiles(repo, sha) {
  const { stdout } = await git(repo, ['show', '--name-status', '--format=', safeRef(sha)]);
  return stdout.split('\n').filter(Boolean).map((l) => { const [s, ...p] = l.split('\t'); return { status: s, path: p[p.length - 1] }; });
}

/** Restore a file from HEAD (discard changes) or from a given commit. */
export async function restore(repo, paths, { source = null, staged = false } = {}) {
  const args = ['restore'];
  if (source) args.push(`--source=${safeRef(source)}`);
  if (staged) args.push('--staged', '--worktree');
  else args.push('--worktree');
  args.push('--', ...paths.map(safePath));
  await git(repo, args);
}

export async function discardUntracked(repo, paths) {
  await git(repo, ['clean', '-f', '-q', '--', ...paths.map(safePath)]);
}

/** Whether HEAD tracks a path (a deleted file Restore from Git can bring back). */
export async function inHead(repo, rel) {
  const r = await git(repo, ['cat-file', '-e', `HEAD:${safePath(rel)}`], { allowFail: true });
  return r.code === 0;
}

/** A path's content at HEAD, as bytes. */
export function showHead(repo, rel) {
  return new Promise((resolve, reject) => {
    execFile('git', ['show', `HEAD:${safePath(rel)}`], { cwd: repo, encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }, (err, stdout, stderr) => {
      if (err) reject(new HttpError(404, String(stderr || err.message).trim() || 'Not in Git'));
      else resolve(stdout);
    });
  });
}
