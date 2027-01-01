// Preload of the hidden page that listens (microphone.js): it can send what it
// hears, and nothing else.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('webaitexMicrophone', {
  samples: (block, rate) => ipcRenderer.send('samples', block, Number(rate)),
  ended: () => ipcRenderer.send('ended'),
  failed: (name) => ipcRenderer.send('failed', String(name)),
});
