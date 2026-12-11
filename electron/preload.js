// 预加载：只暴露必要的窗口 / 主题 / 语录 / 设置接口
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('host', {
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),

  systemTheme: () => ipcRenderer.invoke('theme:system'),
  onThemeChange: (cb) => {
    const handler = (_e, theme) => cb(theme);
    ipcRenderer.on('theme:changed', handler);
    return () => ipcRenderer.removeListener('theme:changed', handler);
  },
  onMaximizeChange: (cb) => {
    const handler = (_e, maximized) => cb(maximized);
    ipcRenderer.on('window:maximized', handler);
    return () => ipcRenderer.removeListener('window:maximized', handler);
  },

  fetchQuote: () => ipcRenderer.invoke('quote:fetch'),

  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (value) => ipcRenderer.invoke('settings:save', value),

  info: () => ipcRenderer.invoke('host:info'),
});
