'use strict';

const {
  app, BrowserWindow, Tray, Menu, ipcMain, dialog, screen,
  globalShortcut, nativeImage, clipboard
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const APP_NAME = 'AdPip';
const APP_TITLE = 'AdPip · 广告画中画';

app.setName(APP_NAME);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.platform === 'win32') app.setAppUserModelId('com.adpip.player');

// 去掉 UA 里的 Electron / 应用标识，提升网页模式兼容性
app.userAgentFallback =
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ` +
  `Chrome/${process.versions.chrome} Safari/537.36`;

/* ------------------------------------------------------------------ */
/* 命令行参数（快照测试 / 演示用）                                      */
/* ------------------------------------------------------------------ */

const cliArgs = process.argv.slice(1);
function argVal(prefix) {
  const hit = cliArgs.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}
const SNAPSHOT_PATH = argVal('--snapshot=');
const SNAPSHOT_DELAY = Number(argVal('--snapshot-delay=') || 0);
const VIEW = argVal('--view=');

/* ------------------------------------------------------------------ */
/* 设置存储                                                            */
/* ------------------------------------------------------------------ */

const DEFAULT_SETTINGS = {
  source: {
    type: 'none', // none | file | url
    value: '',
    urlMode: 'auto', // auto | media | page
    autoEmbed: true,
    history: []
  },
  web: { zoom: 1, panX: 0, panY: 0 },
  ad: {
    preset: 'game',
    badge: true,
    cta: true,
    opacity: 1,
    custom: { icon: '🎁', title: '限时福利大放送', sub: '点击领取专属好礼', cta: '立即领取' }
  },
  window: { width: 420, height: 300, x: null, y: null, alwaysOnTop: true },
  playback: { volume: 0.8, muted: false, fit: 'contain' }
};

let settings = null;
let win = null;
let tray = null;
let isQuitting = false;
let panelMode = false;
let panelRestoreBounds = null;
let boundsSaveTimer = null;
let hotkeyStatus = {};

const HOTKEY_CANDIDATES = {
  toggle: ['Control+Alt+H', 'Control+Shift+H', 'Control+Alt+F9'],
  playPause: ['Control+Alt+P', 'Control+Alt+Space', 'Control+Shift+Alt+P'],
  mute: ['Control+Alt+M', 'Control+Shift+Alt+M', 'Control+Alt+U']
};

function clampInt(v, min, max) {
  v = Math.round(Number(v));
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function deepMerge(base, patch) {
  if (Array.isArray(patch)) return patch;
  if (patch && typeof patch === 'object') {
    const out = base && typeof base === 'object' && !Array.isArray(base) ? { ...base } : {};
    for (const [k, v] of Object.entries(patch)) out[k] = deepMerge(out[k], v);
    return out;
  }
  return patch === undefined ? base : patch;
}

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  const defaults = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  try {
    const raw = fs.readFileSync(settingsFile(), 'utf8');
    return deepMerge(defaults, JSON.parse(raw));
  } catch {
    return defaults;
  }
}

function saveSettings() {
  if (!settings) return;
  try {
    const file = settingsFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) {
    console.error('[settings] save failed:', err);
  }
}

/* ------------------------------------------------------------------ */
/* 窗口                                                                */
/* ------------------------------------------------------------------ */

function boundsVisibleOnDisplays(b) {
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    const ix = Math.max(0, Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x));
    const iy = Math.max(0, Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y));
    return ix >= 120 && iy >= 80;
  });
}

function buildInitialHash() {
  const params = new URLSearchParams();
  if (VIEW === 'settings') {
    params.set('view', 'settings');
  } else if (VIEW === 'demo') {
    params.set('demo', 'video');
    const f = argVal('--demo-file=');
    if (f) params.set('src', pathToFileURL(f).href);
  } else if (VIEW === 'guest') {
    params.set('demo', 'page');
    const u = argVal('--demo-url=');
    if (u) params.set('url', u);
    for (const [arg, key] of [['--demo-zoom=', 'zoom'], ['--demo-panx=', 'panx'], ['--demo-pany=', 'pany']]) {
      const v = argVal(arg);
      if (v !== null) params.set(key, v);
    }
  }
  return params.toString();
}

function createWindow() {
  const W = clampInt(settings.window.width || 420, 300, 1200);
  const H = clampInt(settings.window.height || 300, 240, 1000);
  const area = screen.getPrimaryDisplay().workArea;
  let x = Number.isFinite(settings.window.x)
    ? settings.window.x
    : Math.round(area.x + area.width - W - 12);
  let y = Number.isFinite(settings.window.y)
    ? settings.window.y
    : Math.round(area.y + area.height - H - 12);
  if (!boundsVisibleOnDisplays({ x, y, width: W, height: H })) {
    x = Math.round(area.x + area.width - W - 12);
    y = Math.round(area.y + area.height - H - 12);
  }

  win = new BrowserWindow({
    width: W,
    height: H,
    x,
    y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: !!settings.window.alwaysOnTop,
    title: APP_TITLE,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  if (settings.window.alwaysOnTop) win.setAlwaysOnTop(true, 'screen-saver');

  win.once('ready-to-show', () => {
    try {
      win.setOpacity(Math.min(1, Math.max(0.3, Number(settings.ad.opacity) || 1)));
    } catch { /* ignore */ }
    win.showInactive();
  });

  win.on('moved', saveBoundsSoon);
  win.on('resized', saveBoundsSoon);
  win.on('move', saveBoundsSoon);
  win.on('resize', saveBoundsSoon);
  win.on('show', refreshTray);
  win.on('hide', refreshTray);

  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      hideWindow();
    }
  });
  win.on('closed', () => { win = null; });

  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) e.preventDefault();
  });

  const hash = buildInitialHash();
  win.loadFile(path.join(__dirname, 'app', 'index.html'), hash ? { hash } : undefined);

  if (SNAPSHOT_PATH) {
    win.webContents.once('did-finish-load', () => {
      const delay = SNAPSHOT_DELAY || (VIEW === 'settings' ? 2400 : VIEW ? 1800 : 1100);
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(SNAPSHOT_PATH, img.toPNG());
          console.log('[snapshot] saved:', SNAPSHOT_PATH, JSON.stringify(img.getSize()));
        } catch (err) {
          console.error('[snapshot] failed:', err);
        }
        isQuitting = true;
        app.exit(0);
      }, delay);
    });
  }
}

function saveBoundsSoon() {
  clearTimeout(boundsSaveTimer);
  boundsSaveTimer = setTimeout(() => {
    if (!win || win.isDestroyed() || panelMode || !settings) return;
    const b = win.getBounds();
    settings.window.x = b.x;
    settings.window.y = b.y;
    settings.window.width = b.width;
    settings.window.height = b.height;
    saveSettings();
  }, 350);
}

function showWindow(focus = false) {
  if (!win || win.isDestroyed()) return;
  if (focus) win.show();
  else win.showInactive();
  if (win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send('window:did-show');
  }
  refreshTray();
}

function hideWindow() {
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  if (win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send('window:will-hide');
  }
  win.hide();
  refreshTray();
}

function toggleWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible()) hideWindow();
  else showWindow();
}

function setPanelMode(open) {
  if (!win || win.isDestroyed()) return;
  if (open === panelMode) return;
  if (open) {
    panelRestoreBounds = win.getBounds();
    panelMode = true;
    const area = screen.getDisplayMatching(panelRestoreBounds).workArea;
    const w = Math.min(660, area.width - 24);
    const h = Math.min(640, area.height - 24);
    const x = Math.round(area.x + area.width - w - 20);
    const y = Math.round(area.y + area.height - h - 20);
    win.setBounds({ x, y, width: w, height: h });
  } else {
    panelMode = false;
    if (panelRestoreBounds) {
      win.setBounds(panelRestoreBounds);
      panelRestoreBounds = null;
      saveBoundsSoon();
    }
  }
}

function quitApp() {
  isQuitting = true;
  app.quit();
}

/* ------------------------------------------------------------------ */
/* 托盘                                                                */
/* ------------------------------------------------------------------ */

function refreshTray() {
  if (!tray) return;
  const visible = !!(win && !win.isDestroyed() && win.isVisible());
  const menu = Menu.buildFromTemplate([
    {
      label: visible ? '隐藏广告窗  (Ctrl+Alt+H)' : '显示广告窗  (Ctrl+Alt+H)',
      click: () => toggleWindow()
    },
    { label: '选择视频文件…', click: () => { pickAndSend(); } },
    {
      label: '恢复默认广告画面',
      click: () => {
        showWindow();
        if (win && !win.isDestroyed()) win.webContents.send('ui:show-ad-placeholder');
      }
    },
    {
      label: '打开设置…',
      click: () => {
        showWindow();
        if (win) win.webContents.send('ui:open-settings');
      }
    },
    { type: 'separator' },
    { label: '退出 AdPip', click: () => quitApp() }
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  let img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  if (img.isEmpty()) img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png'));
  tray = new Tray(img);
  tray.setToolTip(APP_TITLE);
  tray.on('click', () => toggleWindow());
  tray.on('double-click', () => showWindow(true));
  refreshTray();
}

/* ------------------------------------------------------------------ */
/* 全局快捷键                                                          */
/* ------------------------------------------------------------------ */

function registerHotkeys() {
  const accelerators = {};
  hotkeyStatus = { accelerators };
  for (const [key, list] of Object.entries(HOTKEY_CANDIDATES)) {
    let ok = false;
    let chosen = list[0];
    for (const acc of list) {
      try {
        if (globalShortcut.register(acc, () => onHotkey(key))) {
          ok = true;
          chosen = acc;
          break;
        }
      } catch { /* try next */ }
    }
    accelerators[key] = chosen;
    hotkeyStatus[key] = ok;
  }
}

function onHotkey(key) {
  if (key === 'toggle') {
    toggleWindow();
    return;
  }
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  if (key === 'playPause') win.webContents.send('hotkey:playpause');
  else if (key === 'mute') win.webContents.send('hotkey:mute');
}

/* ------------------------------------------------------------------ */
/* 文件选择                                                            */
/* ------------------------------------------------------------------ */

async function pickVideoDialog() {
  const res = await dialog.showOpenDialog(win, {
    title: '选择要播放的视频',
    properties: ['openFile'],
    filters: [
      {
        name: '视频 / 音频文件',
        extensions: ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'flv', 'ts', 'm2ts', 'ogv', 'ogg', 'mp3', 'm4a', 'wav', 'flac']
      },
      { name: '所有文件', extensions: ['*'] }
    ]
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
}

async function pickAndSend() {
  const p = await pickVideoDialog();
  if (!p || !win) return;
  showWindow();
  win.webContents.send('menu:pick-file', p);
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  ipcMain.handle('settings:get', () => settings);

  ipcMain.handle('settings:set', (_e, patch) => {
    settings = deepMerge(settings, patch);
    saveSettings();
    return settings;
  });

  ipcMain.handle('video:pick', () => pickVideoDialog());
  ipcMain.handle('clipboard:read', () => clipboard.readText().trim());

  ipcMain.handle('window:hide', () => hideWindow());
  ipcMain.handle('window:toggle', () => toggleWindow());

  ipcMain.handle('window:get-size', () => {
    if (panelMode && panelRestoreBounds) return [panelRestoreBounds.width, panelRestoreBounds.height];
    return win && !win.isDestroyed() ? win.getSize() : [420, 300];
  });

  ipcMain.handle('window:set-size', (_e, w, h, anchor = 'top-left') => {
    if (!win || win.isDestroyed()) return;
    w = clampInt(w, 300, 1200);
    h = clampInt(h, 240, 1000);
    if (panelMode) {
      // 设置面板打开时：只更新“正常尺寸”记录，关闭面板后再应用
      const base = panelRestoreBounds || win.getBounds();
      const area = screen.getDisplayMatching(base).workArea;
      const nx = Math.round(area.x + area.width - w - 12);
      const ny = Math.round(area.y + area.height - h - 12);
      panelRestoreBounds = { x: nx, y: ny, width: w, height: h };
      if (settings) {
        settings.window.width = w;
        settings.window.height = h;
        saveSettings();
      }
      return;
    }
    const b = win.getBounds();
    const area = screen.getDisplayMatching(b).workArea;
    let nx = b.x;
    let ny = b.y;
    if (anchor === 'bottom-right') {
      nx = b.x + b.width - w;
      ny = b.y + b.height - h;
    } else {
      w = Math.min(w, Math.max(300, area.x + area.width - b.x));
      h = Math.min(h, Math.max(240, area.y + area.height - b.y));
    }
    nx = Math.min(Math.max(nx, area.x), Math.max(area.x, area.x + area.width - w));
    ny = Math.min(Math.max(ny, area.y), Math.max(area.y, area.y + area.height - h));
    win.setBounds({ x: Math.round(nx), y: Math.round(ny), width: w, height: h });
    saveBoundsSoon();
  });

  ipcMain.handle('window:set-opacity', (_e, v) => {
    if (!win || win.isDestroyed()) return;
    try {
      win.setOpacity(Math.min(1, Math.max(0.3, Number(v) || 1)));
    } catch { /* ignore */ }
  });

  ipcMain.handle('window:set-always-on-top', (_e, v) => {
    if (!win || win.isDestroyed()) return;
    win.setAlwaysOnTop(!!v, 'screen-saver');
  });

  ipcMain.handle('window:set-panel-mode', (_e, open) => setPanelMode(!!open));

  ipcMain.handle('hotkeys:status', () => hotkeyStatus);
  ipcMain.handle('app:quit', () => quitApp());
}

/* ------------------------------------------------------------------ */
/* 生命周期                                                            */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showWindow(true);
  });

  app.whenReady().then(() => {
    settings = loadSettings();
    registerIpc();
    createWindow();
    createTray();
    registerHotkeys();
  });

  // 常驻托盘：窗口全部关闭也不退出
  app.on('window-all-closed', () => { /* stay in tray */ });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });
}