const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('huntBridge', {
  onInit: (cb) => ipcRenderer.on('hunt:init', (_e, data) => cb(data)),
  onFrame: (cb) => ipcRenderer.on('hunt:frame', (_e, frame) => cb(frame)),
  sendInput: (ev) => ipcRenderer.send('hunt:input', ev),
  exit: () => ipcRenderer.send('hunt:exit'),
  selectWeapon: (id) => ipcRenderer.send('hunt:select-weapon', id),
  ready: () => ipcRenderer.send('hunt:ready'),
});
