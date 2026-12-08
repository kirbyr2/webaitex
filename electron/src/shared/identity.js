// The app's one identity: its name, the bundle ID (also the Windows
// AppUserModelID, which notifications and the Start menu shortcut carry), the
// executable, and the config directory. The packaging script, the installer,
// the file-manager integration and the app itself read it from here.
'use strict';

const APP_NAME = 'WebAiTeX';
const BUNDLE_ID = 'io.github.kirbyr2.webaitex';
const AUMID = BUNDLE_ID;
const EXECUTABLE = 'webaitex-desktop';
const CONFIG_NAME = 'webaitex-desktop';
/** The Windows registry key and ProgID of the file-manager integration and the .webaitex entries. */
const WIN_KEY = 'WebAiTeX';
const WIN_PROGID = 'WebAiTeX.Entry';

module.exports = { APP_NAME, BUNDLE_ID, AUMID, EXECUTABLE, CONFIG_NAME, WIN_KEY, WIN_PROGID };
