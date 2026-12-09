'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleSecondLaunch, bringToFront } = require('../src/shared/launch');

/** The second-instance dependencies, recording what is called; `projects`: the paths that open as projects. */
function deps({ projects = [], copy = false } = {}) {
  const calls = [];
  return {
    calls,
    newWindow: () => calls.push('newWindow'),
    copyLink: () => copy,
    links: (argv) => argv.filter((a) => /^webaitex:\/\//.test(a)),
    openLinks: (links) => calls.push(['openLinks', links]),
    openProjects: (argv) => { const p = argv.filter((a) => projects.includes(a)); if (p.length) calls.push(['openProjects', p]); return p.length > 0; },
  };
}

test('a plain second launch opens a new window, also with windows open (no switching to the last one)', () => {
  for (const argv of [['webaitex-desktop.exe'], ['/opt/WebAiTeX/webaitex-desktop', '--no-sandbox'], []]) {
    const d = deps();
    assert.equal(handleSecondLaunch(argv, '/home/u', d), 'new-window');
    assert.deepEqual(d.calls, ['newWindow']);
  }
  const d = deps();
  assert.equal(handleSecondLaunch(['app', '--new-window'], '/', d), 'new-window');
  assert.deepEqual(d.calls, ['newWindow']);
});

test('a second launch with a project or a link opens it, as before; Copy WebAiTeX Link only copies', () => {
  let d = deps({ projects: ['/home/u/paper'] });
  assert.equal(handleSecondLaunch(['app', '/home/u/paper'], '/home/u', d), 'projects');
  assert.deepEqual(d.calls, [['openProjects', ['/home/u/paper']]]);
  d = deps();
  assert.equal(handleSecondLaunch(['app', 'webaitex://h:9328/p?file=a.tex'], '/', d), 'links');
  assert.deepEqual(d.calls, [['openLinks', ['webaitex://h:9328/p?file=a.tex']]]);
  d = deps({ copy: true });
  assert.equal(handleSecondLaunch(['app', '--copy-webaitex-link', '/x'], '/', d), 'copy-link');
  assert.deepEqual(d.calls, []);
});

test('the new window comes to the front: shown, restored and focused; on Windows briefly on top', () => {
  const log = [];
  const win = { visible: false, minimized: true, isDestroyed: () => false, isMinimized() { return this.minimized; }, restore() { this.minimized = false; log.push('restore'); }, isVisible() { return this.visible; }, show() { this.visible = true; log.push('show'); }, focus: () => log.push('focus'), setAlwaysOnTop: (v) => log.push(`top:${v}`) };
  const app = { focus: (o) => log.push(`app.focus:${o && o.steal}`) };
  bringToFront(app, win, 'win32');
  assert.deepEqual(log, ['restore', 'show', 'top:true', 'focus', 'top:false', 'focus']);
  log.length = 0;
  bringToFront(app, win, 'linux');
  assert.deepEqual(log, ['focus']);
  bringToFront(app, { isDestroyed: () => true }, 'win32');
});
