'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('usage', {
  // số ước tính từ log local
  get: () => ipcRenderer.invoke('usage:get'),
  refresh: () => ipcRenderer.invoke('usage:refresh'),
  // số THẬT từ /api/oauth/usage (5-hour / weekly / credits)
  getReal: (force) => ipcRenderer.invoke('real:get', force),
  close: () => ipcRenderer.send('panel:close'),
  openApp: () => ipcRenderer.send('panel:openApp'),
  setPinned: (val) => ipcRenderer.send('panel:pin', val),
  onShown: (cb) => ipcRenderer.on('panel:shown', () => cb()),
});
