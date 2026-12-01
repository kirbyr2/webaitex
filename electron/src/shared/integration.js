// "Open in WebAiTeX" and "Copy WebAiTeX Link" in the system file manager,
// and the webaitex:// link handler, installed and removed on request (File
// menu) for the packaged app of this edition. Nothing here changes how
// folders open by default, and the link handler never replaces another
// program that is already the default for webaitex:// (the same rule as for
// .webaitex files):
//   macOS    Finder Quick Actions (~/Library/Services/<Label>.workflow); the
//            app declares webaitex:// in its Info.plist (CFBundleURLTypes)
//   Windows  context-menu commands, an "Open with" handler for .webaitex
//            files and the webaitex URL protocol under HKEY_CURRENT_USER\Software\Classes
//   Linux    Nautilus scripts, a Dolphin service menu, Nemo actions, and a
//            hidden .desktop file with the MIME types of .webaitex files and
//            x-scheme-handler/webaitex
// The builders are pure (tested anywhere); apply() writes the files or runs reg.exe.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EDITIONS = {
  local: { id: 'webaitex-desktop', key: 'WebAiTeX', progId: 'WebAiTeX.Entry', app: 'WebAiTeX' },
  remote: { id: 'webaitex-remote', key: 'WebAiTeXRemote', progId: 'WebAiTeXRemote.Entry', app: 'WebAiTeX Remote' },
};
const MIME = 'application/x-webaitex-entry';
const SCHEME_MIME = 'x-scheme-handler/webaitex';

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A command-line word for a .desktop file's Exec key. */
const execWord = (s) => (/^[\w./-]+$/.test(s) ? s : `"${String(s).replace(/(["`$\\])/g, '\\$1')}"`);
/** A double-quoted word for /bin/sh. */
const shWord = (s) => `"${String(s).replace(/(["`$\\])/g, '\\$1')}"`;

// ---------------------------------------------------------------------------
// Windows

function windowsPlan({ edition, exe, label, copyLabel = 'Copy WebAiTeX Link', entryLabel }) {
  const e = EDITIONS[edition];
  const C = 'HKCU\\Software\\Classes';
  const add = (key, value, data, type = 'REG_SZ') => ['add', key, ...(value === null ? ['/ve'] : ['/v', value]), '/t', type, '/d', data, '/f'];
  const keys = [`${C}\\Directory\\shell\\${e.key}`, `${C}\\Directory\\Background\\shell\\${e.key}`, `${C}\\${e.progId}`,
    `${C}\\Directory\\shell\\${e.key}CopyLink`, `${C}\\*\\shell\\${e.key}CopyLink`];
  const copy = `"${exe}" --copy-webaitex-link "%1"`;
  const install = [
    add(keys[0], null, label), add(keys[0], 'Icon', `"${exe}",0`), add(`${keys[0]}\\command`, null, `"${exe}" "%V"`),
    add(keys[1], null, label), add(keys[1], 'Icon', `"${exe}",0`), add(`${keys[1]}\\command`, null, `"${exe}" "%V"`),
    add(keys[2], null, entryLabel), add(`${keys[2]}\\DefaultIcon`, null, `"${exe}",0`), add(`${keys[2]}\\shell\\open\\command`, null, `"${exe}" "%1"`),
    add(keys[3], null, copyLabel), add(`${keys[3]}\\command`, null, copy),
    add(keys[4], null, copyLabel), add(`${keys[4]}\\command`, null, copy),
    // Offered in "Open with"; the default stays whatever the user chose.
    ['add', `${C}\\.webaitex\\OpenWithProgids`, '/v', e.progId, '/t', 'REG_NONE', '/f'],
  ];
  const remove = [
    ...keys.map((k) => ['delete', k, '/f']),
    ['delete', `${C}\\.webaitex\\OpenWithProgids`, '/v', e.progId, '/f'],
  ];
  // webaitex:// — written only when no program has it yet; removed only when it is this edition's.
  const P = `${C}\\webaitex`;
  const protocol = {
    query: ['query', `${P}\\shell\\open\\command`, '/ve'],
    owner: ['query', P, '/v', 'WebAiTeXEdition'],
    install: [add(P, null, 'URL:WebAiTeX Link'), add(P, 'URL Protocol', ''), add(P, 'WebAiTeXEdition', e.key), add(`${P}\\DefaultIcon`, null, `"${exe}",0`), add(`${P}\\shell\\open\\command`, null, `"${exe}" "%1"`)],
    remove: ['delete', P, '/f'],
    key: e.key,
  };
  return {
    install,
    remove,
    check: ['query', keys[0]],
    // .webaitex gets this app as its default only when it has none yet.
    defaultQuery: ['query', `${C}\\.webaitex`, '/ve'],
    setDefault: add(`${C}\\.webaitex`, null, e.progId),
    clearDefault: ['delete', `${C}\\.webaitex`, '/ve', '/f'],
    progId: e.progId,
    protocol,
  };
}

// ---------------------------------------------------------------------------
// macOS

/** The Quick Action bundle's files: { 'Contents/Info.plist': text, 'Contents/document.wflow': text }. */
function macWorkflow({ appBundle, label, uti, command = null, fileTypes = null }) {
  const info = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSServices</key>
	<array>
		<dict>
			<key>NSBackgroundColorName</key>
			<string>background</string>
			<key>NSIconName</key>
			<string>NSActionTemplate</string>
			<key>NSMenuItem</key>
			<dict>
				<key>default</key>
				<string>${xml(label)}</string>
			</dict>
			<key>NSMessage</key>
			<string>runWorkflowAsService</string>
			<key>NSRequiredContext</key>
			<dict>
				<key>NSApplicationIdentifier</key>
				<string>com.apple.finder</string>
			</dict>
			<key>NSSendFileTypes</key>
			<array>
${(fileTypes || ['public.folder', uti]).map((x) => `				<string>${xml(x)}</string>`).join('\n')}
			</array>
		</dict>
	</array>
</dict>
</plist>
`;
  const cmd = command || `open -a ${shWord(appBundle)} "$@"`;
  const wflow = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AMApplicationBuild</key>
	<string>523</string>
	<key>AMApplicationVersion</key>
	<string>2.10</string>
	<key>AMDocumentVersion</key>
	<string>2</string>
	<key>actions</key>
	<array>
		<dict>
			<key>action</key>
			<dict>
				<key>AMAccepts</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Optional</key>
					<true/>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>AMActionVersion</key>
				<string>2.0.3</string>
				<key>AMApplication</key>
				<array>
					<string>Automator</string>
				</array>
				<key>AMParameterProperties</key>
				<dict>
					<key>COMMAND_STRING</key>
					<dict/>
					<key>CheckedForUserDefaultShell</key>
					<dict/>
					<key>inputMethod</key>
					<dict/>
					<key>shell</key>
					<dict/>
					<key>source</key>
					<dict/>
				</dict>
				<key>AMProvides</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>ActionBundlePath</key>
				<string>/System/Library/Automator/Run Shell Script.action</string>
				<key>ActionName</key>
				<string>Run Shell Script</string>
				<key>ActionParameters</key>
				<dict>
					<key>COMMAND_STRING</key>
					<string>${xml(cmd)}</string>
					<key>CheckedForUserDefaultShell</key>
					<true/>
					<key>inputMethod</key>
					<integer>1</integer>
					<key>shell</key>
					<string>/bin/sh</string>
					<key>source</key>
					<string></string>
				</dict>
				<key>BundleIdentifier</key>
				<string>com.apple.RunShellScript</string>
				<key>CFBundleVersion</key>
				<string>2.0.3</string>
				<key>CanShowSelectedItemsWhenRun</key>
				<false/>
				<key>CanShowWhenRun</key>
				<true/>
				<key>Category</key>
				<array>
					<string>AMCategoryUtilities</string>
				</array>
				<key>Class Name</key>
				<string>RunShellScriptAction</string>
				<key>InputUUID</key>
				<string>8A1F3C52-6C4B-4E1B-9C64-2B3F6E0D1A01</string>
				<key>Keywords</key>
				<array>
					<string>Shell</string>
					<string>Script</string>
				</array>
				<key>OutputUUID</key>
				<string>8A1F3C52-6C4B-4E1B-9C64-2B3F6E0D1A02</string>
				<key>UUID</key>
				<string>8A1F3C52-6C4B-4E1B-9C64-2B3F6E0D1A03</string>
				<key>UnlocalizedApplications</key>
				<array>
					<string>Automator</string>
				</array>
				<key>isViewVisible</key>
				<integer>1</integer>
			</dict>
			<key>isViewVisible</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>connectors</key>
	<dict/>
	<key>workflowMetaData</key>
	<dict>
		<key>applicationBundleIDsByPath</key>
		<dict/>
		<key>applicationPaths</key>
		<array/>
		<key>inputTypeIdentifier</key>
		<string>com.apple.Automator.fileSystemObject</string>
		<key>outputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>presentationMode</key>
		<integer>15</integer>
		<key>processesInput</key>
		<integer>0</integer>
		<key>serviceInputTypeIdentifier</key>
		<string>com.apple.Automator.fileSystemObject</string>
		<key>serviceOutputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>serviceProcessesInput</key>
		<integer>0</integer>
		<key>systemImageName</key>
		<string>NSActionTemplate</string>
		<key>useAutomaticInputType</key>
		<integer>0</integer>
		<key>workflowTypeIdentifier</key>
		<string>com.apple.Automator.servicesMenu</string>
	</dict>
</dict>
</plist>
`;
  return { 'Contents/Info.plist': info, 'Contents/document.wflow': wflow };
}

// ---------------------------------------------------------------------------
// Linux

/** Files to write, relative to the home directory: [{ file, text, mode }]. */
function linuxFiles({ edition, exe, icon, label, copyLabel = 'Copy WebAiTeX Link', entryLabel }) {
  const e = EDITIONS[edition];
  const exec = `${execWord(exe)} %F`;
  const copyExec = `${execWord(exe)} --copy-webaitex-link %F`;
  const iconLine = icon ? `Icon=${icon}\n` : '';
  return [
    {
      // Hidden from menus; double-clicking a .webaitex file can use it (when the user picks it),
      // and webaitex:// links (%U) when no other program is their default.
      file: `.local/share/applications/${e.id}-open.desktop`, mode: 0o644,
      text: `[Desktop Entry]\nType=Application\nName=${e.app}\nComment=${entryLabel}\nExec=${execWord(exe)} %U\n${iconLine}Terminal=false\nNoDisplay=true\nMimeType=${MIME};${SCHEME_MIME};\nStartupWMClass=${e.app}\n`,
    },
    {
      file: `.local/share/nautilus/scripts/${copyLabel}${edition === 'remote' ? ' (Remote)' : ''}`, mode: 0o755,
      text: `#!/bin/sh\n# Installed by ${e.app} (remove it from the app's File menu).\n[ $# -eq 0 ] && set -- "$PWD"\nexec ${shWord(exe)} --copy-webaitex-link "$@"\n`,
    },
    {
      file: `.local/share/nemo/actions/${e.id}-copy-link.nemo_action`, mode: 0o644,
      text: `[Nemo Action]\nName=${copyLabel}\nComment=${copyLabel}\nExec=${copyExec}\nSelection=s\nExtensions=any;\n`,
    },
    {
      file: `.local/share/mime/packages/${e.id}-entry.xml`, mode: 0o644,
      text: `<?xml version="1.0" encoding="UTF-8"?>\n<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">\n  <mime-type type="${MIME}">\n    <comment>${xml(entryLabel)}</comment>\n    <glob pattern="*.webaitex"/>\n    <glob pattern=".webaitex"/>\n  </mime-type>\n</mime-info>\n`,
    },
    {
      // Nautilus (GNOME Files): Scripts ▸ <label>; it runs in the selected items' folder.
      file: `.local/share/nautilus/scripts/${label}`, mode: 0o755,
      text: `#!/bin/sh\n# Installed by ${e.app} (remove it from the app's File menu).\n[ $# -eq 0 ] && set -- "$PWD"\nexec ${shWord(exe)} "$@"\n`,
    },
    {
      // Dolphin (KDE): a service menu, which must be executable.
      file: `.local/share/kio/servicemenus/${e.id}.desktop`, mode: 0o755,
      text: `[Desktop Entry]\nType=Service\nMimeType=all/all;\nActions=open;copylink\nX-KDE-ServiceTypes=KonqPopupMenu/Plugin\n\n[Desktop Action open]\nName=${label}\n${iconLine}Exec=${exec}\n\n[Desktop Action copylink]\nName=${copyLabel}\nExec=${copyExec}\n`,
    },
    {
      // Nemo (Cinnamon).
      file: `.local/share/nemo/actions/${e.id}.nemo_action`, mode: 0o644,
      text: `[Nemo Action]\nName=${label}\nComment=${label}\nExec=${execWord(exe)} %F\n${icon ? `Icon-Name=${icon}\n` : ''}Selection=notnone\nExtensions=dir;webaitex;\n`,
    },
  ];
}

// ---------------------------------------------------------------------------

/**
 * The integration of this platform: { supported, installed(), install(), remove() }.
 * o: { platform, edition, exe (the packaged executable), appBundle (macOS),
 *      icon, home, label ('Open in WebAiTeX'), entryLabel, run(cmd, args) -> Promise<{ code, stdout }> }
 */
function integration(o) {
  const { platform, edition, home, run } = o;
  if (platform === 'win32') {
    const plan = windowsPlan(o);
    return {
      supported: true,
      installed: async () => (await run('reg.exe', plan.check)).code === 0,
      async install() {
        for (const args of plan.install) { const r = await run('reg.exe', args); if (r.code !== 0) throw new Error(`reg.exe ${args[0]} ${args[1]} failed`); }
        const cur = await run('reg.exe', plan.defaultQuery);
        if (cur.code !== 0 || !/REG_SZ\s+\S/.test(cur.stdout || '')) await run('reg.exe', plan.setDefault);
        // webaitex://: only when no program handles it yet.
        if ((await run('reg.exe', plan.protocol.query)).code !== 0) for (const args of plan.protocol.install) await run('reg.exe', args);
      },
      async remove() {
        const cur = await run('reg.exe', plan.defaultQuery);
        if (cur.code === 0 && new RegExp(`REG_SZ\\s+${plan.progId.replace('.', '\\.')}\\s*$`, 'm').test(cur.stdout || '')) await run('reg.exe', plan.clearDefault);
        for (const args of plan.remove) await run('reg.exe', args);
        const owner = await run('reg.exe', plan.protocol.owner);
        if (owner.code === 0 && new RegExp(`REG_SZ\\s+${plan.protocol.key}\\s*$`, 'm').test(owner.stdout || '')) await run('reg.exe', plan.protocol.remove);
      },
    };
  }
  if (platform === 'darwin') {
    const dir = path.join(home, 'Library', 'Services', `${o.label}.workflow`);
    const copyName = `${o.copyLabel || 'Copy WebAiTeX Link'}${edition === 'remote' ? ' (Remote)' : ''}`;
    const copyDir = path.join(home, 'Library', 'Services', `${copyName}.workflow`);
    const write = (d, files) => {
      for (const [rel, text] of Object.entries(files)) {
        const f = path.join(d, rel);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, text);
      }
    };
    return {
      supported: true,
      installed: async () => fs.existsSync(dir),
      async install() {
        write(dir, macWorkflow({ appBundle: o.appBundle, label: o.label, uti: 'io.github.kirbyr2.webaitex.entry' }));
        // The executable itself: a second launch hands its arguments to the running app.
        write(copyDir, macWorkflow({ appBundle: o.appBundle, label: copyName, uti: '', command: `${shWord(o.exe)} --copy-webaitex-link "$@"`, fileTypes: ['public.item'] }));
        await run('/System/Library/CoreServices/pbs', ['-update']);
        // webaitex://: declared in Info.plist; made the default only when no other program is.
        if (o.protocol && !o.protocol.hasOther()) o.protocol.set();
      },
      async remove() {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.rmSync(copyDir, { recursive: true, force: true });
        await run('/System/Library/CoreServices/pbs', ['-update']);
      },
    };
  }
  const list = linuxFiles(o);
  const abs = (f) => path.join(home, f.file);
  return {
    supported: true,
    installed: async () => list.every((f) => fs.existsSync(abs(f))),
    async install() {
      for (const f of list) {
        fs.mkdirSync(path.dirname(abs(f)), { recursive: true });
        fs.writeFileSync(abs(f), f.text, { mode: f.mode });
        fs.chmodSync(abs(f), f.mode);
      }
      await run('update-mime-database', [path.join(home, '.local/share/mime')]);
      await run('update-desktop-database', [path.join(home, '.local/share/applications')]);
      // .webaitex files and webaitex:// links open with this app only when no other default is set.
      for (const type of [MIME, SCHEME_MIME]) {
        const cur = await run('xdg-mime', ['query', 'default', type]);
        if (cur.code === 0 && !String(cur.stdout || '').trim()) await run('xdg-mime', ['default', path.basename(list[0].file), type]);
      }
    },
    async remove() {
      for (const f of list) fs.rmSync(abs(f), { force: true });
      await run('update-mime-database', [path.join(home, '.local/share/mime')]);
      await run('update-desktop-database', [path.join(home, '.local/share/applications')]);
    },
  };
}

module.exports = { EDITIONS, MIME, SCHEME_MIME, windowsPlan, macWorkflow, linuxFiles, integration, execWord };
