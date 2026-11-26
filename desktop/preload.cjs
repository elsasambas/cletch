const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desk', {
  platform: process.platform,
  calcKey: key => ipcRenderer.send('calc:key', key),
  window: action => ipcRenderer.send('window:action', action),
  auth: (command, password) => ipcRenderer.invoke('auth:submit', command, password),
  authInfo: () => ipcRenderer.invoke('auth:info'),
  copyRecovery: () => ipcRenderer.invoke('desk:copyRecovery'),
  telemetry: () => ipcRenderer.invoke('desk:telemetry'),
  utility: (name, value) => ipcRenderer.invoke('desk:utility', name, value),
  status: () => ipcRenderer.invoke('desk:status'),
  action: (name, value, revision) => ipcRenderer.invoke('desk:action', name, value, revision),
  file: (name, value) => ipcRenderer.invoke('desk:file', name, value),
  link: name => ipcRenderer.invoke('desk:link', name),
});
