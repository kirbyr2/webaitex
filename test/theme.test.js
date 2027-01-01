// Themes and dark mode: the `theme` setting is a UI style name; light or dark
// is <html data-scheme>: the server's Appearance, else the device (prefers-color-scheme); every stylesheet color is a theme
// variable; immediate on/off settings are switches; the terminal and the code
// editor follow the scheme live. Run with `npm test`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-theme-'));
process.env.WEBAITEX_CONFIG_DIR = tmp;
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const { THEMES, DEFAULT_THEME, themeName } = await import('../shared/themes.js');
const { checkSettings } = await import('../server/settings.js');
const { loadConfig } = await import('../server/config.js');
const { terminalTheme, TERMINAL_VARS, isDark, onSchemeChange } = await import('../web/colorscheme.js');

test('the theme setting is a UI style name; light, dark and unknown values read as the default', async () => {
  assert.deepEqual(THEMES, ['default']);
  assert.equal(DEFAULT_THEME, 'default');
  for (const v of ['light', 'dark', 'solarized', undefined, null, 3]) assert.equal(themeName(v), 'default', String(v));
  assert.equal(themeName('default'), 'default');
  assert.deepEqual(await checkSettings({ theme: 'default' }), { theme: 'default' });
  for (const v of ['light', 'dark', '', 'x']) await assert.rejects(checkSettings({ theme: v }), /theme must be one of: default/, v);
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ theme: 'dark' }));
  assert.equal(loadConfig().theme, 'default');
});

/** Stylesheet colors that are not variables, with their line (comments removed). */
function literalColors(css) {
  const out = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  text.split('\n').forEach((line, i) => {
    if (/^\s*--[\w-]+\s*:/.test(line)) return; // a variable definition
    const m = line.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|(?<![\w-])(white|black)(?![\w-])/);
    if (m) out.push(`${i + 1}: ${line.trim()}`);
  });
  return out;
}
// Colors allowed outside variable definitions: none so far. (Content that is
// shown as authored, such as the user's HTML preview, carries its own styles.)
const ALLOWLIST = [];

test('every stylesheet color is a theme variable with a light and a dark value', () => {
  for (const f of ['web/styles.css', 'web/components/document-tools.css']) {
    const left = literalColors(read(f)).filter((l) => !ALLOWLIST.some((a) => l.includes(a)));
    assert.deepEqual(left, [], f);
  }
  const css = read('web/styles.css');
  assert.match(css, /:root \{ color-scheme: light dark; \}/);
  const light = /:root\[data-theme="default"\] \{([\s\S]*?)\n\}/.exec(css)[1];
  const dark = /:root\[data-theme="default"\]\[data-scheme="dark"\] \{([\s\S]*?)\n\}/.exec(css)[1];
  const names = (block) => new Set([...block.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const L = names(light);
  const D = names(dark);
  assert.ok(L.size > 100);
  assert.deepEqual([...L].filter((n) => !D.has(n)), [], 'every light variable has a dark value');
  for (const v of Object.values(TERMINAL_VARS)) assert.ok(L.has(v) && D.has(v), v);
  // Every variable used is defined.
  const used = new Set([...read('web/styles.css').matchAll(/var\((--[\w-]+)/g), ...read('web/components/document-tools.css').matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  // Set inline by the components at run time (sizes, cursors, a note's own color).
  const RUNTIME = new Set(['--rect-cursor', '--total-scale-factor', '--note-color', '--tabbar-h', '--vv-top', '--vv-pan', '--vv-h', '--stack', '--spread', '--chars', '--rail-l', '--rail-r', '--area-rail-r', '--scroll-bar', '--w']);
  assert.deepEqual([...used].filter((n) => !defined.has(n) && !RUNTIME.has(n)), []);
  // PDF and DjVu pages are inverted in dark mode; overlays are not.
  assert.match(css, /:root\[data-scheme="dark"\] \.pdf-canvas canvas[^{]*\{[^}]*invert\(1\) hue-rotate\(180deg\)/);
});

test('the page declares both schemes and the theme before the first paint', () => {
  const html = read('web/index.html');
  assert.match(html, /<html lang="en" data-theme="default">/);
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)"/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)"/);
  // No light or dark decision of its own anywhere in the web app.
  for (const f of ['web/components/Terminal.jsx', 'web/components/ChatMessages.jsx', 'web/main.jsx']) assert.doesNotMatch(read(f), /theme === 'dark'|dataset\.theme ===/, f);
});

test('every immediate on/off setting is a switch; checkboxes only pick items for a button', () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (p.endsWith('.jsx')) files.push(p); } };
  walk('web');
  const checkboxes = [];
  for (const f of files) {
    const src = read(f);
    for (const m of src.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)) if (!/role="switch"/.test(m[0])) checkboxes.push(`${f}: ${(m[0].match(/class="([^"]*)"|data-action="([^"]*)"/) || [''])[0]}`);
  }
  // Selections confirmed with a button (Apply to all in the conflict and choice dialogs, Select all / rows here and in
  // Recently Deleted, in Projects, the transfer list, New repository's options).
  const PICKERS = ['web/components/Chrome.jsx: data-action="apply-all"', 'web/components/Chrome.jsx: data-action="apply-all"',
    'web/components/TrashDialog.jsx: class="trash-check"', 'web/components/TrashDialog.jsx: data-action="select-all"', 'web/repository-browser/HomeBrowser.jsx: class="hb-check-all"', 'web/repository-browser/HomeBrowser.jsx: class="hb-row-check"',
    'web/repository-browser/ProjectsView.jsx: class="hb-check-all"', 'web/repository-browser/ProjectsView.jsx: class="hb-row-check"',
    'web/repository-browser/transfer.jsx: ', 'web/repository-browser/NewRepo.jsx: class="create-latexmkrc"', 'web/repository-browser/NewRepo.jsx: class="create-entry"'];
  assert.deepEqual(checkboxes.sort(), PICKERS.sort());
  const css = read('web/styles.css');
  assert.match(css, /input\[type="checkbox"\]\[role="switch"\] \{[^}]*appearance: none/);
  assert.match(css, /prefers-reduced-motion[\s\S]*input\[type="checkbox"\]\[role="switch"\]/);
  assert.match(css, /input\[type="checkbox"\]\[role="switch"\]:disabled/);
  assert.match(css, /input\[type="checkbox"\]\[role="switch"\]:focus-visible/);
});

/** A fake window whose prefers-color-scheme can change, with computed variables per scheme. */
function fakeWindow(vars) {
  let dark = false;
  const listeners = new Set();
  const mq = { get matches() { return dark; }, addEventListener: (_e, h) => listeners.add(h), removeEventListener: (_e, h) => listeners.delete(h) };
  globalThis.window = { matchMedia: (q) => (q === '(prefers-color-scheme: dark)' ? mq : { matches: false }) };
  globalThis.document = { documentElement: { dataset: {} } };
  globalThis.getComputedStyle = () => ({ getPropertyValue: (n) => (vars[dark ? 'dark' : 'light'][n] || '') });
  return { set(d) { dark = d; for (const h of [...listeners]) h(); }, listeners };
}

test('the terminal and the editor take the scheme from matchMedia and switch live', () => {
  const css = read('web/styles.css');
  const block = (re) => Object.fromEntries([...re.exec(css)[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const vars = { light: block(/:root\[data-theme="default"\] \{([\s\S]*?)\n\}/), dark: block(/:root\[data-theme="default"\]\[data-scheme="dark"\] \{([\s\S]*?)\n\}/) };
  const w = fakeWindow(vars);
  try {
    assert.equal(isDark(), false);
    assert.equal(terminalTheme().background, '#ffffff');
    const seen = [];
    const off = onSchemeChange((d) => seen.push([d, terminalTheme().background]));
    w.set(true);
    assert.equal(isDark(), true);
    assert.deepEqual(seen, [[true, vars.dark['--term-bg']]]);
    assert.notEqual(vars.dark['--term-bg'], vars.light['--term-bg']);
    assert.equal(Object.keys(terminalTheme()).length, Object.keys(TERMINAL_VARS).length);
    assert.equal(document.documentElement.dataset.scheme, 'dark', '<html data-scheme> follows');
    off();
    w.set(false);
    assert.equal(seen.length, 1, 'no calls after unsubscribing');
    assert.equal(document.documentElement.dataset.scheme, 'light');
  } finally { delete globalThis.window; delete globalThis.document; delete globalThis.getComputedStyle; }
  // Both components subscribe and reconfigure without remounting.
  const term = read('web/components/Terminal.jsx');
  assert.match(term, /onSchemeChange\(\(\) => \{ x\.options\.theme = terminalTheme\(\); \}\)/);
  const ed = read('web/components/CodeEditor.jsx');
  assert.match(ed, /onSchemeChange\(\(dark\) => \{[^}]*scheme\.current\.reconfigure\(schemeTheme\(dark\)\)/);
  assert.doesNotMatch(ed, /defaultHighlightStyle/);
});

// A :has() whose rule ends in something any element fits (`> *`, `> :not(…)`) makes the browser look at the whole page again
// with every element that comes or goes: a page of a PDF took a second to draw (update46).
test('no rule with :has() ends in any element', () => {
  const css = read('web/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const split = (s, at) => { const out = ['']; let depth = 0; for (const c of s) { if ('(['.includes(c)) depth += 1; if (')]'.includes(c)) depth -= 1; if (!depth && at.test(c)) out.push(''); else out[out.length - 1] += c; } return out.map((x) => x.trim()).filter(Boolean); };
  const slow = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => split(m[1], /,/)).filter((s) => s.includes(':has('))
    .filter((s) => { const parts = split(s, /[\s>+~]/); return parts.slice(0, -1).some((x) => x.includes(':has(')) && /^(?:\*|:(?!is\(|where\(|root))/.test(parts.at(-1)); });
  assert.deepEqual(slow, []);
});
