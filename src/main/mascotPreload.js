const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mascotBridge', {
  onState: (cb) => ipcRenderer.on('mascot:state', (_e, state) => cb(state)),
  onGaze: (cb) => ipcRenderer.on('mascot:gaze', (_e, g) => cb(g)),
  onResetInput: (cb) => ipcRenderer.on('mascot:reset-input', () => cb()),
  ready: () => ipcRenderer.send('mascot:ready'),
  setIgnore: (ignore) => ipcRenderer.send('mascot:ignore', ignore),
  mouseDown: () => ipcRenderer.send('mascot:mouse-down'),
  mouseUp: () => ipcRenderer.send('mascot:mouse-up'),
  dragStart: () => ipcRenderer.send('mascot:drag-start'),
  dragMove: (dx, dy) => ipcRenderer.send('mascot:drag-move', dx, dy),
  dragEnd: () => ipcRenderer.send('mascot:drag-end'),
  click: () => ipcRenderer.send('mascot:click'),
  middleClick: () => ipcRenderer.send('mascot:middle-click'),
  menu: () => ipcRenderer.send('mascot:menu'),
  speechClick: () => ipcRenderer.send('mascot:speech-click'),
});
