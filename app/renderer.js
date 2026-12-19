'use strict';

/* ================================================================
 *  AdPip 渲染进程：广告伪装界面 + 视频 / 网页播放逻辑
 * ================================================================ */

const $ = (id) => document.getElementById(id);

const card = $('card');
const stage = $('stage');
const video = $('video');
const webview = $('webview');
const webviewWrap = $('webview-wrap');
const placeholder = $('placeholder');
const seekEl = $('seek');
const seekFill = $('seek-fill');
const icoPlay = $('ico-play');
const toastEl = $('toast');

const PLAY_PATH = 'M8 5v14l11-7z';
const PAUSE_PATH = 'M6 5h4v14H6zM14 5h4v14h-4z';

/* ------------------------- 广告预设 ------------------------- */

const AD_PRESETS = {
  game: {
    icon: '⚔️',
    iconBg: 'linear-gradient(135deg,#ff9d2f,#ff3b30)',
    title: '冰雪高爆传奇',
    sub: '上线送满级VIP · 装备全靠打',
    cta: '立即下载',
    ctaBg: 'linear-gradient(90deg,#ff8a00,#ff3d2e)',
    ctaShadow: '0 4px 10px rgba(255,80,40,.32)',
    phTag: '限时福利',
    phTitle: '冰雪高爆传奇',
    phSub: '登录就送 648 礼包 · 爆率全开',
    phEmoji: '⚔️',
    phGrad: 'linear-gradient(135deg,#1e1b4b 0%,#4c1d95 50%,#9333ea 100%)',
    phAccent: '#ffe14d'
  },
  shop: {
    icon: '🛒',
    iconBg: 'linear-gradient(135deg,#ff512f,#dd2476)',
    title: '限时秒杀 9.9元包邮',
    sub: '精选好物 · 每日上新',
    cta: '立即抢购',
    ctaBg: 'linear-gradient(90deg,#ff512f,#dd2476)',
    ctaShadow: '0 4px 10px rgba(221,36,118,.32)',
    phTag: '今日特价',
    phTitle: '9.9元包邮',
    phSub: '限量 1000 件 · 抢完即止',
    phEmoji: '🛍️',
    phGrad: 'linear-gradient(135deg,#9d174d 0%,#e11d48 52%,#fb923c 100%)',
    phAccent: '#fff3bf'
  },
  novel: {
    icon: '📖',
    iconBg: 'linear-gradient(135deg,#f59e0b,#b45309)',
    title: '看到第3章就停不下来',
    sub: '热门小说 · 免费畅读',
    cta: '立即阅读',
    ctaBg: 'linear-gradient(90deg,#f59e0b,#d97706)',
    ctaShadow: '0 4px 10px rgba(217,119,6,.32)',
    phTag: '爆款小说',
    phTitle: '总裁的闪婚新娘',
    phSub: '第 3 章：他把她按在墙角…',
    phEmoji: '📖',
    phGrad: 'linear-gradient(135deg,#3b1d0f 0%,#92400e 55%,#f59e0b 100%)',
    phAccent: '#fde68a'
  }
};

/* ------------------------- 状态 ------------------------- */

let S = null;
let mode = 'none'; // none | video | page
let hls = null;
let settingsOpen = false;
let wasPlayingBeforeHide = false;
let webviewLoadedUrl = '';
let toastTimer = null;
let pendingStageClick = null;
let quitArmed = false;
let quitArmTimer = null;
let adPausedMode = null; // 通过快捷键切到广告画面时，暂存原本的播放模式：video | page
let adPagePrevMuted = null;

/* ------------------------- 工具 ------------------------- */

function setMode(m) {
  mode = m;
  document.body.dataset.mode = m;
}

function syncMuteUI() {
  let muted = false;
  if (mode === 'page') {
    try { muted = webview.isAudioMuted(); } catch { /* ignore */ }
  } else {
    muted = video.muted || video.volume === 0;
  }
  document.body.classList.toggle('is-muted', !!muted);
}

/* 放弃快捷键暂存的广告切换状态时，把网页音频恢复到临时静音前的状态 */
function resetAdPauseState() {
  if (adPausedMode === 'page' && adPagePrevMuted !== null) {
    try { webview.setAudioMuted(!!adPagePrevMuted); } catch { /* ignore */ }
  }
  adPausedMode = null;
  adPagePrevMuted = null;
}

function showToast(msg, ms = 1800) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function saveSource() {
  return adapi.setSettings({ source: JSON.parse(JSON.stringify(S.source)) });
}
const saveWebDebounced = debounce(() => adapi.setSettings({ web: { ...S.web } }), 200);
const saveAdDebounced = debounce(() => adapi.setSettings({ ad: JSON.parse(JSON.stringify(S.ad)) }), 250);
const savePlaybackDebounced = debounce(
  () => adapi.setSettings({ playback: { ...S.playback } }),
  300
);

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/* ------------------------- 广告外观 ------------------------- */

function getAdPreset() {
  const key = S.ad.preset || 'game';
  if (key === 'custom') {
    const c = S.ad.custom || {};
    return {
      icon: c.icon || '🎁',
      iconBg: 'linear-gradient(135deg,#6366f1,#ec4899)',
      title: c.title || '限时福利大放送',
      sub: c.sub || '点击领取专属好礼',
      cta: c.cta || '立即领取',
      ctaBg: 'linear-gradient(90deg,#6366f1,#ec4899)',
      ctaShadow: '0 4px 10px rgba(124,58,237,.32)',
      phTag: '推广',
      phTitle: c.title || '限时福利大放送',
      phSub: c.sub || '点击领取专属好礼',
      phEmoji: c.icon || '🎁',
      phGrad: 'linear-gradient(135deg,#111827 0%,#4c1d95 55%,#db2777 100%)',
      phAccent: '#fde68a'
    };
  }
  return AD_PRESETS[key] || AD_PRESETS.game;
}

function applyAdAppearance() {
  const p = getAdPreset();
  $('ad-icon').textContent = p.icon;
  $('ad-icon').style.background = p.iconBg;
  $('ad-title').textContent = p.title;
  $('ad-sub').textContent = p.sub;
  $('ad-cta').textContent = p.cta;
  $('ad-cta').style.background = p.ctaBg;
  $('ad-cta').style.boxShadow = p.ctaShadow;

  $('ph-emoji').textContent = p.phEmoji;
  $('ph-tag').textContent = p.phTag;
  $('ph-title').textContent = p.phTitle;
  $('ph-sub').textContent = p.phSub;
  placeholder.style.background = p.phGrad;
  placeholder.style.setProperty('--ph-accent', p.phAccent);

  document.body.classList.toggle('hide-badge', !S.ad.badge);
  document.body.classList.toggle('hide-cta', !S.ad.cta);
}

/* ------------------------- 视频 & 网页源 ------------------------- */

const MEDIA_EXT_RE = /\.(mp4|m4v|webm|ogv|ogg|mov|mkv|m3u8|mp3|m4a|wav|flac)$/i;

function normalizeUrlInput(raw) {
  let v = String(raw || '').trim();
  if (!v) return '';
  if (/^BV[0-9A-Za-z]{10}$/.test(v)) return 'https://www.bilibili.com/video/' + v;
  if (/^https?:\/\//i.test(v) || v.startsWith('file://')) return v;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(v)) return 'https://' + v;
  return v;
}

function classifyUrl(raw) {
  if (S.source.urlMode === 'media') return 'video';
  if (S.source.urlMode === 'page') return 'page';
  try {
    const u = new URL(raw);
    if (MEDIA_EXT_RE.test(u.pathname)) return 'video';
  } catch { /* ignore */ }
  return 'page';
}

function toEmbedUrl(raw) {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'bilibili.com' || host.endsWith('.bilibili.com')) {
      let m = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i);
      if (m) {
        return 'https://player.bilibili.com/player.html?bvid=' + m[1] + '&autoplay=1&danmaku=0&high_quality=1';
      }
      m = u.pathname.match(/\/video\/av(\d+)/i);
      if (m) {
        return 'https://player.bilibili.com/player.html?aid=' + m[1] + '&autoplay=1&danmaku=0&high_quality=1';
      }
    }
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
      let id = '';
      if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
      else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2] || '';
      else if (u.pathname.startsWith('/embed/')) return raw;
      else id = u.searchParams.get('v') || '';
      if (/^[A-Za-z0-9_-]{6,20}$/.test(id)) {
        return 'https://www.youtube.com/embed/' + id + '?autoplay=1';
      }
    }
  } catch { /* ignore */ }
  return null;
}

function stopVideo() {
  if (hls) {
    try { hls.destroy(); } catch { /* ignore */ }
    hls = null;
  }
  try { video.pause(); } catch { /* ignore */ }
  try { video.srcObject = null; } catch { /* ignore */ }
  video.removeAttribute('src');
  try { video.load(); } catch { /* ignore */ }
  setPlayIcon(false);
  $('time').textContent = '00:00 / 00:00';
  seekFill.style.width = '0%';
}

function stopWebview() {
  if (!webviewLoadedUrl) return;
  webviewLoadedUrl = '';
  try { webview.src = 'about:blank'; } catch { /* ignore */ }
}

/* 快捷键切换：广告画面 <-> 正在播放的视频（保留播放源与进度） */
function enterAdFromPlayback() {
  if (mode === 'video') {
    adPausedMode = 'video';
    try { video.pause(); } catch { /* ignore */ }
  } else if (mode === 'page') {
    adPausedMode = 'page';
    try {
      adPagePrevMuted = webview.isAudioMuted();
      webview.setAudioMuted(true);
      webview.executeJavaScript(
        'document.querySelectorAll("video,audio").forEach(v => { try { v.pause(); } catch(e){} })'
      ).catch(() => {});
    } catch { /* ignore */ }
  } else {
    return false;
  }
  clearTimeout(pendingStageClick);
  setMode('none');
  return true;
}

function leaveAdToPlayback() {
  if (!adPausedMode) return false;
  const target = adPausedMode;
  adPausedMode = null;
  setMode(target);
  if (target === 'video') {
    video.play().catch(() => {});
  } else {
    try {
      if (adPagePrevMuted !== null) webview.setAudioMuted(adPagePrevMuted);
      webview.executeJavaScript(
        'document.querySelectorAll("video,audio").forEach(v => { try { v.play().catch(()=>{}); } catch(e){} })'
      ).catch(() => {});
    } catch { /* ignore */ }
    requestAnimationFrame(applyWebTransform);
  }
  adPagePrevMuted = null;
  syncMuteUI();
  return true;
}

function toggleAdMode() {
  if (adPausedMode) return leaveAdToPlayback();
  if (mode === 'video' || mode === 'page') return enterAdFromPlayback();
  showToast('还没有正在播放的视频');
  return false;
}

function setupVideoElement() {
  video.style.objectFit = S.playback.fit === 'cover' ? 'cover' : 'contain';
  video.volume = Math.min(1, Math.max(0, Number(S.playback.volume ?? 0.8)));
  video.muted = !!S.playback.muted;
  syncMuteUI();
}

function startFile(path) {
  stopWebview();
  stopVideo();
  setMode('video');
  setupVideoElement();
  video.src = adapi.getFileUrl(path);
  video.play().catch(() => { /* autoplay 被拒绝时用户点一下即可 */ });
}

function startVideoUrl(url) {
  stopWebview();
  stopVideo();
  setMode('video');
  setupVideoElement();
  if (/\.m3u8(\?|#|$)/i.test(url) && window.Hls && window.Hls.isSupported()) {
    hls = new window.Hls({ enableWorker: true });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(window.Hls.Events.ERROR, (_evt, data) => {
      if (data && data.fatal) showToast('直播流加载失败，请检查链接或网络');
    });
  } else {
    video.src = url;
  }
  video.play().catch(() => { /* ignore */ });
}

function startPage(url) {
  stopVideo();
  setMode('page');
  let target = url;
  if (S.source.autoEmbed) {
    const embed = toEmbedUrl(url);
    if (embed) target = embed;
  }
  webviewLoadedUrl = target;
  try {
    // 每次打开新的网页源都从“有声”开始，避免沿用上一次切广告留下的静音状态
    webview.setAudioMuted(false);
  } catch { /* ignore */ }
  try {
    webview.src = target;
  } catch {
    showToast('网页加载失败');
  }
  syncMuteUI();
  requestAnimationFrame(applyWebTransform);
}

/* 网页画面缩放 / 平移（把网页里的视频区域“裁”进小窗） */
function applyWebTransform() {
  if (!webview || !webviewWrap) return;
  const W = webviewWrap.clientWidth || 1;
  const H = webviewWrap.clientHeight || 1;
  const s = Math.min(2.5, Math.max(0.5, Number(S.web.zoom) || 1));
  const px = Math.min(100, Math.max(-100, Number(S.web.panX) || 0));
  const py = Math.min(100, Math.max(-100, Number(S.web.panY) || 0));
  const dx = (W * (1 - s)) / 2 - (px / 100) * ((W * Math.abs(s - 1)) / 2);
  const dy = (H * (1 - s)) / 2 - (py / 100) * ((H * Math.abs(s - 1)) / 2);
  webview.style.transform = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) scale(${s})`;
}

/* 历史记录 */

function shortUrlName(u) {
  try {
    const x = new URL(u);
    return x.hostname.replace(/^www\./, '') + x.pathname + (x.search || '');
  } catch {
    return u;
  }
}

function addHistory(type, value) {
  const name = type === 'file' ? value.split(/[\\/]/).pop() : shortUrlName(value);
  const list = Array.isArray(S.source.history)
    ? S.source.history.filter((h) => h && h.value !== value)
    : [];
  list.unshift({ type, value, name, ts: Date.now() });
  S.source.history = list.slice(0, 10);
}

async function playSource(type, value, opts = {}) {
  value = String(value === undefined || value === null ? '' : value).trim();
  if (!value) return;

  // 切换新播放源时，丢弃之前快捷键暂存的广告切换状态（并恢复被临时静音的网页音频）
  resetAdPauseState();

  if (type === 'file') {
    startFile(value);
  } else {
    value = normalizeUrlInput(value);
    if (!/^https?:\/\//i.test(value) && !value.startsWith('file://')) {
      showToast('链接格式不正确');
      return;
    }
    const kind = classifyUrl(value);
    if (kind === 'video') startVideoUrl(value);
    else startPage(value);
  }

  S.source.type = type;
  S.source.value = value;
  if (!opts.noHistory) addHistory(type, value);
  await saveSource();
  if (settingsOpen) renderHistory();
}

/* ------------------------- 播放控制 ------------------------- */

function setPlayIcon(playing) {
  const p = icoPlay && icoPlay.querySelector('path');
  if (p) p.setAttribute('d', playing ? PAUSE_PATH : PLAY_PATH);
}

function updateTimeUI() {
  const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  const dur = Number.isFinite(video.duration) ? video.duration : 0;
  $('time').textContent = fmtTime(cur) + ' / ' + (dur > 0 ? fmtTime(dur) : '--:--');
  seekFill.style.width = dur > 0 ? Math.min(100, (cur / dur) * 100) + '%' : '0%';
}

function togglePlay() {
  if (mode !== 'video') return;
  if (video.paused) video.play().catch(() => {});
  else video.pause();
}

function toggleFit() {
  if (mode !== 'video') return;
  S.playback.fit = S.playback.fit === 'cover' ? 'contain' : 'cover';
  video.style.objectFit = S.playback.fit;
  savePlaybackDebounced();
  showToast(S.playback.fit === 'cover' ? '画面：铺满裁切' : '画面：完整显示');
}

function seekBy(delta) {
  if (mode !== 'video' || !Number.isFinite(video.duration)) return;
  video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + delta));
}

function changeVolume(delta) {
  if (mode !== 'video') return;
  const v = Math.min(1, Math.max(0, Math.round((video.volume + delta) * 100) / 100));
  video.volume = v;
  if (v > 0) video.muted = false;
  S.playback.volume = v;
  S.playback.muted = video.muted;
  showToast('音量 ' + Math.round(v * 100) + '%');
  savePlaybackDebounced();
}

function toggleMute() {
  if (mode === 'video') {
    video.muted = !video.muted;
    S.playback.muted = video.muted;
    savePlaybackDebounced();
    showToast(video.muted ? '已静音' : '音量 ' + Math.round(video.volume * 100) + '%');
  } else if (mode === 'page') {
    try {
      const next = !webview.isAudioMuted();
      webview.setAudioMuted(next);
      syncMuteUI();
      showToast(next ? '已静音' : '取消静音');
    } catch { /* ignore */ }
  }
}

function togglePageVideo() {
  if (mode !== 'page') return;
  try {
    webview.executeJavaScript(
      '(() => { const v = document.querySelector("video"); if (v) { v.paused ? v.play() : v.pause(); } })()'
    ).catch(() => {});
  } catch { /* ignore */ }
}

/* ------------------------- 设置面板 ------------------------- */

function openSettings() {
  if (!S || settingsOpen) return;
  settingsOpen = true;
  document.body.classList.add('panel-open');
  $('settings').setAttribute('aria-hidden', 'false');
  adapi.setPanelMode(true);
  refreshSettingsUI();
}

function closeSettings() {
  if (!settingsOpen) return;
  settingsOpen = false;
  document.body.classList.remove('panel-open');
  $('settings').setAttribute('aria-hidden', 'true');
  adapi.setPanelMode(false);
}

async function refreshHotkeyStatus() {
  let st = {};
  try { st = await adapi.getHotkeyStatus(); } catch { /* ignore */ }
  const accs = st.accelerators || {};
  for (const key of ['toggle', 'adSwitch', 'playPause', 'mute']) {
    const el = $('hk-' + key);
    if (!el) continue;
    el.classList.toggle('bad', st[key] === false);
    const acc = accs[key];
    if (!acc) continue;
    el.innerHTML = '';
    acc.split('+').forEach((part) => {
      const k = document.createElement('kbd');
      k.textContent = part === 'Control' ? 'Ctrl' : part;
      el.appendChild(k);
    });
    const sp = document.createElement('span');
    sp.textContent = (el.dataset.label || '') + (st[key] === false ? '（被占用）' : '');
    el.appendChild(sp);
  }
  const hint = $('hint-toggle');
  if (hint && accs.toggle) hint.textContent = accs.toggle.replace(/Control/g, 'Ctrl');
  const hintAd = $('hint-adswitch');
  if (hintAd && accs.adSwitch) hintAd.textContent = accs.adSwitch.replace(/Control/g, 'Ctrl');
}

async function refreshSizeChips() {
  let size = [420, 300];
  try { size = await adapi.getWindowSize(); } catch { /* ignore */ }
  const key = size[0] + ',' + size[1];
  document.querySelectorAll('#size-chips .chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.size === key);
  });
}

function renderHistory() {
  const box = $('history');
  if (!box) return;
  box.innerHTML = '';
  const list = Array.isArray(S.source.history) ? S.source.history : [];
  if (!list.length) {
    const d = document.createElement('div');
    d.className = 'history-empty';
    d.textContent = '还没有记录，先放个视频试试～';
    box.appendChild(d);
    return;
  }
  for (const item of list) {
    const row = document.createElement('div');
    row.className = 'hist-item';

    const ico = document.createElement('span');
    ico.className = 'hist-ico';
    ico.textContent = item.type === 'file' ? '🎞️' : '🔗';

    const name = document.createElement('span');
    name.className = 'hist-name';
    name.textContent = item.name || item.value;
    name.title = item.value;

    const del = document.createElement('button');
    del.className = 'hist-del';
    del.textContent = '×';
    del.title = '删除这条记录';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      S.source.history = S.source.history.filter((h) => h.value !== item.value);
      saveSource();
      renderHistory();
    });

    row.addEventListener('click', () => {
      closeSettings();
      playSource(item.type, item.value);
    });

    row.append(ico, name, del);
    box.appendChild(row);
  }
}

function refreshSettingsUI() {
  if (!S) return;
  $('inp-url').value = S.source.type === 'url' ? S.source.value : '';
  $('sel-urlmode').value = S.source.urlMode || 'auto';
  $('sw-embed').checked = !!S.source.autoEmbed;

  $('rng-zoom').value = S.web.zoom;
  $('val-zoom').textContent = Number(S.web.zoom).toFixed(2);
  $('rng-panx').value = S.web.panX;
  $('val-panx').textContent = String(Math.round(S.web.panX));
  $('rng-pany').value = S.web.panY;
  $('val-pany').textContent = String(Math.round(S.web.panY));

  $('rng-opacity').value = S.ad.opacity;
  $('val-opacity').textContent = Math.round(S.ad.opacity * 100) + '%';
  $('sw-badge').checked = !!S.ad.badge;
  $('sw-cta').checked = !!S.ad.cta;
  $('sw-top').checked = !!S.window.alwaysOnTop;

  document.querySelectorAll('#preset-chips .chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.preset === S.ad.preset);
  });
  $('custom-fields').style.display = S.ad.preset === 'custom' ? 'block' : 'none';
  const cf = S.ad.custom || {};
  $('inp-ad-icon').value = cf.icon || '';
  $('inp-ad-title').value = cf.title || '';
  $('inp-ad-sub').value = cf.sub || '';
  $('inp-ad-cta').value = cf.cta || '';

  quitArmed = false;
  $('btn-quit').classList.remove('armed');
  $('btn-quit').textContent = '退出 AdPip';

  renderHistory();
  refreshHotkeyStatus();
  refreshSizeChips();
}

/* ------------------------- 事件绑定 ------------------------- */

function bindUI() {
  /* —— 关闭假广告：隐藏并暂停 —— */
  $('btn-close').addEventListener('click', (e) => {
    e.stopPropagation();
    adapi.hideWindow();
  });

  /* —— 假“立即下载”按钮：只做个动画，不跳转 —— */
  $('ad-cta').addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.currentTarget;
    b.classList.remove('bounce');
    void b.offsetWidth;
    b.classList.add('bounce');
  });

  /* —— 占位画面：点击打开设置 —— */
  placeholder.addEventListener('click', (e) => {
    e.stopPropagation();
    openSettings();
  });

  /* —— 画面点击：单击播放/暂停，双击切换铺满/完整 —— */
  stage.addEventListener('click', (e) => {
    if (e.target.closest('button, #controls, #seek, #badge')) return;
    if (mode === 'none') return;
    if (mode !== 'video') return;
    clearTimeout(pendingStageClick);
    pendingStageClick = setTimeout(togglePlay, 210);
  });
  stage.addEventListener('dblclick', (e) => {
    if (e.target.closest('button, #controls, #seek, #badge')) return;
    if (mode !== 'video') return;
    clearTimeout(pendingStageClick);
    toggleFit();
  });

  /* —— 滚轮调音量 —— */
  stage.addEventListener('wheel', (e) => {
    if (mode !== 'video') return;
    e.preventDefault();
    changeVolume(e.deltaY < 0 ? 0.05 : -0.05);
  }, { passive: false });

  /* —— 悬浮控制条 —— */
  $('btn-play').addEventListener('click', (e) => {
    e.stopPropagation();
    togglePlay();
  });
  $('btn-mute').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMute();
  });
  $('btn-settings').addEventListener('click', (e) => {
    e.stopPropagation();
    openSettings();
  });

  /* —— 进度条拖拽 —— */
  let seeking = false;
  function seekFromEvent(e) {
    const r = seekEl.getBoundingClientRect();
    if (r.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    if (Number.isFinite(video.duration) && video.duration > 0) {
      video.currentTime = ratio * video.duration;
      updateTimeUI();
    }
  }
  seekEl.addEventListener('pointerdown', (e) => {
    if (mode !== 'video') return;
    seeking = true;
    try { seekEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    seekFromEvent(e);
    e.stopPropagation();
  });
  seekEl.addEventListener('pointermove', (e) => { if (seeking) seekFromEvent(e); });
  seekEl.addEventListener('pointerup', () => { seeking = false; });
  seekEl.addEventListener('pointercancel', () => { seeking = false; });

  /* —— 视频事件 —— */
  video.addEventListener('play', () => setPlayIcon(true));
  video.addEventListener('pause', () => setPlayIcon(false));
  video.addEventListener('ended', () => setPlayIcon(false));
  video.addEventListener('timeupdate', updateTimeUI);
  video.addEventListener('loadedmetadata', updateTimeUI);
  video.addEventListener('volumechange', () => {
    document.body.classList.toggle('is-muted', video.muted || video.volume === 0);
  });
  video.addEventListener('error', () => {
    if (mode === 'video' && video.getAttribute('src')) {
      showToast('无法播放：格式不支持或链接已失效');
    }
  });

  /* —— 网页 webview 事件 —— */
  try {
    webview.addEventListener('dom-ready', () => {
      try {
        webview.insertCSS(
          '::-webkit-scrollbar{width:0!important;height:0!important}html{scrollbar-width:none!important}'
        );
      } catch { /* ignore */ }
      applyWebTransform();
      syncMuteUI();
    });
    webview.addEventListener('did-finish-load', () => {
      applyWebTransform();
      syncMuteUI();
    });
    webview.addEventListener('did-fail-load', (e) => {
      if (e.isMainFrame && e.errorCode !== -3 && mode === 'page') {
        showToast('网页加载失败：' + (e.errorDescription || e.errorCode));
      }
    });
  } catch (err) {
    console.warn('[webview] bind failed', err);
  }

  /* —— 设置面板交互 —— */
  $('btn-set-close').addEventListener('click', closeSettings);

  $('btn-pick').addEventListener('click', async () => {
    const p = await adapi.pickVideo();
    if (p) {
      closeSettings();
      playSource('file', p);
    }
  });

  $('btn-clip').addEventListener('click', async () => {
    const text = await adapi.readClipboard();
    if (text) {
      $('inp-url').value = text;
      $('inp-url').focus();
      showToast('已读取剪贴板链接');
    } else {
      showToast('剪贴板里没有文本链接');
    }
  });

  function submitUrl() {
    const raw = $('inp-url').value.trim();
    if (!raw) {
      showToast('先粘贴一个视频或网页链接');
      return;
    }
    closeSettings();
    playSource('url', raw);
  }
  $('btn-play-url').addEventListener('click', submitUrl);
  $('inp-url').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitUrl();
  });

  $('sel-urlmode').addEventListener('change', (e) => {
    S.source.urlMode = e.target.value;
    saveSource();
  });
  $('sw-embed').addEventListener('change', (e) => {
    S.source.autoEmbed = e.target.checked;
    saveSource();
  });

  $('rng-zoom').addEventListener('input', (e) => {
    S.web.zoom = Number(e.target.value);
    $('val-zoom').textContent = S.web.zoom.toFixed(2);
    applyWebTransform();
    saveWebDebounced();
  });
  $('rng-panx').addEventListener('input', (e) => {
    S.web.panX = Number(e.target.value);
    $('val-panx').textContent = String(Math.round(S.web.panX));
    applyWebTransform();
    saveWebDebounced();
  });
  $('rng-pany').addEventListener('input', (e) => {
    S.web.panY = Number(e.target.value);
    $('val-pany').textContent = String(Math.round(S.web.panY));
    applyWebTransform();
    saveWebDebounced();
  });
  $('btn-web-reset').addEventListener('click', () => {
    S.web = { zoom: 1, panX: 0, panY: 0 };
    $('rng-zoom').value = 1; $('val-zoom').textContent = '1.00';
    $('rng-panx').value = 0; $('val-panx').textContent = '0';
    $('rng-pany').value = 0; $('val-pany').textContent = '0';
    applyWebTransform();
    saveWebDebounced();
    showToast('网页画面已重置');
  });

  document.querySelectorAll('#preset-chips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      S.ad.preset = chip.dataset.preset;
      document.querySelectorAll('#preset-chips .chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      $('custom-fields').style.display = S.ad.preset === 'custom' ? 'block' : 'none';
      applyAdAppearance();
      saveAdDebounced();
    });
  });

  const customBind = (id, key) => {
    $(id).addEventListener('input', (e) => {
      if (!S.ad.custom) S.ad.custom = {};
      S.ad.custom[key] = e.target.value;
      applyAdAppearance();
      saveAdDebounced();
    });
  };
  customBind('inp-ad-icon', 'icon');
  customBind('inp-ad-title', 'title');
  customBind('inp-ad-sub', 'sub');
  customBind('inp-ad-cta', 'cta');

  $('sw-badge').addEventListener('change', (e) => {
    S.ad.badge = e.target.checked;
    applyAdAppearance();
    saveAdDebounced();
  });
  $('sw-cta').addEventListener('change', (e) => {
    S.ad.cta = e.target.checked;
    applyAdAppearance();
    saveAdDebounced();
  });
  $('rng-opacity').addEventListener('input', (e) => {
    S.ad.opacity = Number(e.target.value);
    $('val-opacity').textContent = Math.round(S.ad.opacity * 100) + '%';
    adapi.setOpacity(S.ad.opacity);
    saveAdDebounced();
  });

  document.querySelectorAll('#size-chips .chip').forEach((chip) => {
    chip.addEventListener('click', async () => {
      const [w, h] = chip.dataset.size.split(',').map(Number);
      await adapi.setSize(w, h, 'bottom-right');
      document.querySelectorAll('#size-chips .chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
    });
  });

  $('sw-top').addEventListener('change', (e) => {
    S.window.alwaysOnTop = e.target.checked;
    adapi.setAlwaysOnTop(S.window.alwaysOnTop);
    adapi.setSettings({ window: { alwaysOnTop: S.window.alwaysOnTop } });
  });

  $('btn-quit').addEventListener('click', () => {
    const btn = $('btn-quit');
    if (!quitArmed) {
      quitArmed = true;
      btn.classList.add('armed');
      btn.textContent = '再点一次确认退出';
      clearTimeout(quitArmTimer);
      quitArmTimer = setTimeout(() => {
        quitArmed = false;
        btn.classList.remove('armed');
        btn.textContent = '退出 AdPip';
      }, 3000);
    } else {
      adapi.quit();
    }
  });

  /* —— 拖拽文件到窗口 —— */
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    if (!settingsOpen) document.body.classList.add('dragging');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('dragging');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      const p = adapi.getPathForFile(files[0]);
      if (p) {
        if (settingsOpen) closeSettings();
        playSource('file', p);
      }
    }
  });

  /* —— 键盘快捷键（窗口聚焦时） —— */
  window.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.key === 'Escape') {
      if (settingsOpen) closeSettings();
      else adapi.hideWindow();
      return;
    }
    if (settingsOpen) return;
    if (mode === 'video') {
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-5); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(5); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); changeVolume(0.05); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); changeVolume(-0.05); }
      else if (e.key === 'm' || e.key === 'M') toggleMute();
    }
  });

  /* —— 右下角拖拽缩放 —— */
  const grip = $('grip');
  let resizing = false;
  let resizeStart = null;
  let resizeRaf = 0;
  let pendingSize = null;

  grip.addEventListener('pointerdown', async (e) => {
    if (settingsOpen) return;
    e.preventDefault();
    e.stopPropagation();
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    let size = [window.outerWidth, window.outerHeight];
    try { size = await adapi.getWindowSize(); } catch { /* ignore */ }
    resizeStart = { sx: e.screenX, sy: e.screenY, w: size[0], h: size[1] };
    resizing = true;
  });
  grip.addEventListener('pointermove', (e) => {
    if (!resizing || !resizeStart) return;
    const nw = Math.min(1000, Math.max(300, Math.round(resizeStart.w + (e.screenX - resizeStart.sx))));
    const nh = Math.min(800, Math.max(240, Math.round(resizeStart.h + (e.screenY - resizeStart.sy))));
    pendingSize = [nw, nh];
    if (!resizeRaf) {
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        if (pendingSize) adapi.setSize(pendingSize[0], pendingSize[1], 'top-left');
      });
    }
  });
  const endResize = () => {
    resizing = false;
    resizeStart = null;
    pendingSize = null;
  };
  grip.addEventListener('pointerup', endResize);
  grip.addEventListener('pointercancel', endResize);

  /* —— 主进程通知 —— */
  adapi.onOpenSettings(() => openSettings());
  adapi.onMenuPickFile((p) => {
    if (settingsOpen) closeSettings();
    if (p) playSource('file', p);
  });
  adapi.onHotkeyPlayPause(() => {
    if (settingsOpen) return;
    if (mode === 'video') togglePlay();
    else if (mode === 'page') togglePageVideo();
  });
  adapi.onHotkeyMute(() => {
    if (!settingsOpen) toggleMute();
  });
  adapi.onHotkeyAdSwitch(() => {
    if (!settingsOpen) toggleAdMode();
  });
  adapi.onWillHide(() => {
    if (mode === 'video') {
      wasPlayingBeforeHide = !video.paused && !video.ended;
      video.pause();
    } else {
      wasPlayingBeforeHide = false;
      if (mode === 'page') {
        try {
          webview.executeJavaScript(
            'document.querySelectorAll("video,audio").forEach(v => { try { v.pause(); } catch(e){} })'
          ).catch(() => {});
        } catch { /* ignore */ }
      }
    }
  });
  adapi.onDidShow(() => {
    if (mode === 'video' && wasPlayingBeforeHide && video.getAttribute('src')) {
      video.play().catch(() => { /* ignore */ });
    }
    wasPlayingBeforeHide = false;
  });
}

/* ------------------------- 演示 / 快照辅助 ------------------------- */

function startCanvasDemo() {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  let t = 0;
  (function draw() {
    t += 1;
    const g = ctx.createLinearGradient(0, 0, 640, 360);
    g.addColorStop(0, `hsl(${205 + Math.sin(t / 70) * 18}, 72%, 42%)`);
    g.addColorStop(1, `hsl(${320 + Math.cos(t / 60) * 18}, 72%, 48%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = 'rgba(255,255,255,.22)';
    ctx.beginPath();
    ctx.arc(150 + Math.sin(t / 50) * 40, 90 + Math.cos(t / 40) * 20, 90, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.beginPath();
    ctx.arc(320 + Math.sin(t / 35) * 130, 170 + Math.cos(t / 28) * 60, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 26px "Microsoft YaHei"';
    ctx.textAlign = 'center';
    ctx.fillText('示例画面 · 视频播放中', 320, 320);
    requestAnimationFrame(draw);
  })();

  const stream = canvas.captureStream(30);
  stopWebview();
  stopVideo();
  setMode('video');
  setupVideoElement();
  video.muted = true;
  document.body.classList.add('is-muted');
  video.srcObject = stream;
  video.play().catch(() => {});
}

/* ------------------------- 启动 ------------------------- */

async function init() {
  S = await adapi.getSettings();

  // 拖拽遮罩
  const mask = document.createElement('div');
  mask.className = 'drop-mask';
  mask.textContent = '松开即可播放此视频';
  card.appendChild(mask);

  bindUI();
  applyAdAppearance();
  setupVideoElement();

  if ('ResizeObserver' in window) {
    new ResizeObserver(() => applyWebTransform()).observe(webviewWrap);
  }

  const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
  const demo = hashParams.get('demo');

  if (demo === 'video') {
    const src = hashParams.get('src');
    if (src) {
      stopWebview();
      stopVideo();
      setMode('video');
      setupVideoElement();
      video.src = src;
      video.play().catch(() => {});
    } else {
      startCanvasDemo();
    }
  } else if (demo === 'page') {
    if (hashParams.get('zoom')) S.web.zoom = Number(hashParams.get('zoom'));
    if (hashParams.get('panx')) S.web.panX = Number(hashParams.get('panx'));
    if (hashParams.get('pany')) S.web.panY = Number(hashParams.get('pany'));
    const url = hashParams.get('url');
    if (url) setTimeout(() => startPage(url), 60);
  } else if (S.source.type !== 'none' && S.source.value) {
    playSource(S.source.type, S.source.value);
  } else {
    setMode('none');
  }

  if (hashParams.get('view') === 'settings') {
    setTimeout(openSettings, 80);
  }
}

init();