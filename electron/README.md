# WebAiTeX desktop apps

Two optional desktop apps for [WebAiTeX](../README.md), built from this directory on the computer that runs them. Nothing here is distributed prebuilt.

- **Electron Local** (`WebAiTeX`, `npm run package:local`) starts the WebAiTeX server of the surrounding checkout (with `--local`) when it opens and stops it when it quits. Its settings are in `desktop.json` (`node scripts/desktop-config.js` writes it). On Windows the server runs inside WSL 2.
- **Electron Remote** (`WebAiTeX Remote`, `npm run package:remote`) is a client for an existing WebAiTeX server. It manages no server.

Both show WebAiTeX's notifications as native system notifications while the window is minimized, in the background or not in focus, and can keep running in the background with a tray or menu bar icon when the window is closed (`src/shared/background.js`). Notifications come over the app's existing connection to its server; there is no push service, so they stop when the app quits.

This is a separate npm project: Electron and `@electron/packager` are its only dependencies, and the root project never installs them. Building needs Node.js 22.12 or newer.

```sh
npm ci
npm test                      # no Electron needed
npm run start:local           # run from source (or start:remote)
npm run package:remote        # build into out/ (or package:local)
```

[INSTALL_AGENT.md](../INSTALL_AGENT.md#the-desktop-apps-electron-local-and-electron-remote) describes installing, updating and removing the apps on Linux, macOS and Windows.
