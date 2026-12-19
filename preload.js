'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');
const { pathToFileURL } = require('node:url');

function on(channel, cb) {
  ipcRenderer.on(channel, (_e, ...args) => cb(...args));
}

contextBridge.exposeInMainWorld('adapi', {
  // 设置
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  // 视频源
  pickVideo: () => ipcRenderer.invoke('video:pick'),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  getFileUrl: (p) => pathToFileURL(p).href,
  getPathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },

  // 窗口
  hideWindow: () => ipcRenderer.invoke('window:hide'),
  toggleWindow: () => ipcRenderer.invoke('window:toggle'),
  getWindowSize: () => ipcRenderer.invoke('window:get-size'),
  setSize: (w, h, anchor) => ipcRenderer.invoke('window:set-size', w, h, anchor),
  setOpacity: (v) => ipcRenderer.invoke('window:set-opacity', v),
  setAlwaysOnTop: (v) => ipcRenderer.invoke('window:set-always-on-top', v),
  setPanelMode: (open) => ipcRenderer.invoke('window:set-panel-mode', open),
  getHotkeyStatus: () => ipcRenderer.invoke('hotkeys:status'),
  quit: () => ipcRenderer.invoke('app:quit'),

  // 主进程 → 渲染进程事件
  onOpenSettings: (cb) => on('ui:open-settings', cb),
  onMenuPickFile: (cb) => on('menu:pick-file', cb),
  onWillHide: (cb) => on('window:will-hide', cb),
  onDidShow: (cb) => on('window:did-show', cb),
  onHotkeyPlayPause: (cb) => on('hotkey:playpause', cb),
  onHotkeyMute: (cb) => on('hotkey:mute', cb),
  onShowAdPlaceholder: (cb) => on('ui:show-ad-placeholder', cb)
});