// Per-repository state files (.webaitex-local/*.json, and the same files of a
// folder workspace under the configuration directory). They are never
// migrated: a file is read as the current version writes it. Unknown fields
// are dropped (and so disappear on the next save), missing fields take their
// defaults, and a file that cannot be parsed or fails validation is moved to
// discarded/<name>-<timestamp> beside it, so it can still be recovered by
// hand, and that file alone starts fresh.
import fs from 'node:fs';
import path from 'node:path';

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Move a state file to <its state directory>/discarded/<name>-<timestamp>
 * (`localDir`: the .webaitex-local directory; default: the file's directory).
 * Returns the new path, or null when it could not be moved.
 */
export function discardStateFile(file, localDir = path.dirname(file)) {
  const dir = path.join(localDir, 'discarded');
  const rel = path.relative(localDir, file).split(path.sep).join('-');
  const dest = path.join(dir, `${rel}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.renameSync(file, dest);
    console.warn(`WebAiTeX: ${file} could not be read; moved to ${dest} and started fresh`);
    return dest;
  } catch { return null; }
}

/**
 * Read a JSON state file: null when it does not exist or was discarded.
 *   validate(value)  false (or a throw) discards the file
 *   fields           keep only these top-level keys
 *   localDir         the state directory (discarded/ goes there)
 */
export function readStateFile(file, { validate = isObject, fields = null, localDir } = {}) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    discardStateFile(file, localDir);
    return null;
  }
  let value;
  let ok = false;
  try { value = JSON.parse(raw); ok = !!validate(value); } catch { ok = false; }
  if (!ok) { discardStateFile(file, localDir); return null; }
  if (fields && isObject(value)) value = Object.fromEntries(fields.filter((k) => Object.hasOwn(value, k)).map((k) => [k, value[k]]));
  return value;
}

export { isObject };
