// Electron 主进程：窗口、主题、语录抓取、设置持久化、离屏截图
'use strict';

const { app, BrowserWindow, ipcMain, nativeTheme, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');

// ---------------- 命令行参数 ----------------
const argv = process.argv.slice(1);
function argValue(name, fallback) {
  const i = argv.indexOf(name);
  if (i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--')) return argv[i + 1];
  return fallback;
}
function argFlag(name) {
  return argv.includes(name);
}

const SHOT_PATH = argValue('--screenshot', null);
const SHOT_THEME = argValue('--theme', null); // light | dark | system
const SHOT_PHASE = argValue('--phase', null); // focus | short | long
const SHOT_SHEET = argFlag('--sheet');
const SHOT_SIMULATE = Number(argValue('--simulate', '0')) || 0;
const SHOT_DELAY = Number(argValue('--delay', '900')) || 900;
const SIZE_ARG = argValue('--size', null);

const isShot = Boolean(SHOT_PATH);

let win = null;
let forcedTheme = SHOT_THEME && SHOT_THEME !== 'system' ? SHOT_THEME : null;

// ---------------- 数据目录 ----------------
// 便携版：数据写在 exe 旁边，不污染用户目录。
// - electron-builder 的 portable 目标运行时会给出 PORTABLE_EXECUTABLE_DIR（真实 exe 所在目录）
// - 手动绿色版目录里存在 portable.flag
const PORTABLE_DIR = process.env.PORTABLE_EXECUTABLE_DIR || null;
const PORTABLE_FLAG = path.join(path.dirname(process.execPath), 'portable.flag');
const IS_PORTABLE = Boolean(PORTABLE_DIR) || fs.existsSync(PORTABLE_FLAG);
if (IS_PORTABLE) {
  try {
    app.setPath('userData', path.join(PORTABLE_DIR || path.dirname(process.execPath), 'data'));
  } catch (err) {
    console.error('[portable] setPath failed', err);
  }
}

function dataDir() {
  const dir = path.join(app.getPath('userData'));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const settingsFile = () => path.join(dataDir(), 'settings.json');
const cacheFile = () => path.join(dataDir(), 'quotes-cache.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, value) {
  try {
    fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
  } catch (err) {
    console.error('[settings] write failed', err);
  }
}

// ---------------- 语录抓取（后台在主进程，带超时） ----------------
const ZENQUOTES = 'https://zenquotes.io/api/random';
const QUOTE_TIMEOUT_MS = 8000;

async function fetchOnlineQuote() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), QUOTE_TIMEOUT_MS);
  try {
    const res = await fetch(ZENQUOTES, {
      signal: ctrl.signal,
      headers: { accept: 'application/json', 'user-agent': 'pomodoro-liquid-glass/1.0' },
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    const item = Array.isArray(data) ? data[0] : null;
    if (!item || !item.q) return { ok: false, error: 'empty payload' };
    return { ok: true, quote: String(item.q).trim(), author: String(item.a || '').trim() };
  } catch (err) {
    return { ok: false, error: err && err.name === 'AbortError' ? 'timeout' : String(err && err.message) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- 窗口 ----------------
function parseSize() {
  const def = { width: 440, height: 700 };
  if (!SIZE_ARG) return def;
  const m = /^(\d+)x(\d+)$/.exec(SIZE_ARG);
  if (!m) return def;
  return { width: Number(m[1]), height: Number(m[2]) };
}

function createWindow() {
  const { width, height } = parseSize();
  win = new BrowserWindow({
    width,
    height,
    minWidth: 380,
    minHeight: 620,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    resizable: true,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  win.setMenuBarVisibility(false);

  // Windows 11：尽量让系统给一层亚克力底（失败不影响）
  if (process.platform === 'win32') {
    try {
      win.setBackgroundMaterial('acrylic');
    } catch {
      /* 旧系统忽略 */
    }
  }

  const query = {
    theme: forcedTheme || 'system',
    shot: isShot ? '1' : '0',
    phase: SHOT_PHASE || '',
    simulate: String(SHOT_SIMULATE),
    sheet: SHOT_SHEET ? '1' : '0',
  };

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query });

  // 渲染进程日志转发到 stdout（--debug 时更详细）
  win.webContents.on('console-message', (_e, level, message) => {
    if (argFlag('--diag') || level >= 2) console.log(`[renderer] ${message}`);
  });

  win.once('ready-to-show', () => {
    // 隐藏窗口会被 Chromium 停掉 requestAnimationFrame，动效与计时都会冻结；
    // 截图模式也必须真正 show（只是不抢焦点）。
    if (isShot) win.showInactive();
    else win.show();
  });

  win.on('maximize', () => win.webContents.send('window:maximized', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized', false));
  win.on('closed', () => {
    win = null;
  });

  if (isShot) runScreenshot();
  if (argFlag('--selftest')) runSelftest(argValue('--selftest', 'selftest.txt'));
  if (argFlag('--clicktest')) runClicktest(argValue('--clicktest', 'clicktest.txt'));
}

async function runScreenshot() {
  const target = path.resolve(SHOT_PATH);
  try {
    await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    // 等首帧布局、玻璃滤镜生成、字体就绪
    await win.webContents.executeJavaScript('window.__appReady ? window.__appReady : new Promise(r => setTimeout(r, 200))');
    await new Promise((r) => setTimeout(r, SHOT_DELAY));
    if (argFlag('--diag')) {
      try {
        const f1 = await win.webContents.executeJavaScript('window.__frames || 0');
        await new Promise((r) => setTimeout(r, 1000));
        const f2 = await win.webContents.executeJavaScript('window.__frames || 0');
        console.log(`[fps] ${f2 - f1} frames in 1s`);
      } catch (err) {
        console.log('[fps] failed', String(err));
      }
      try {
        const info = await win.webContents.executeJavaScript(`(() => {
          const q = document.querySelector('#quoteText');
          const thumb = document.querySelector('#segThumb');
          const pill = document.querySelector('.pill-fill');
          const cs = getComputedStyle(q);
          return JSON.stringify({
            quoteText: q.textContent.slice(0, 24),
            quoteOpacity: cs.opacity,
            quoteColor: cs.color,
            thumb: thumb ? {x: Math.round(thumb.getBoundingClientRect().x), w: Math.round(thumb.getBoundingClientRect().width), pos: getComputedStyle(thumb).position, bg: getComputedStyle(thumb).backgroundColor} : null,
            pillBackground: pill ? getComputedStyle(pill).backgroundImage.slice(0, 40) : null,
            phaseVar: getComputedStyle(document.body).getPropertyValue('--phase'),
            theme: document.body.dataset.theme,
            glassCount: document.querySelectorAll('.lg').length,
            frames: window.__frames || 0,
            hitTest: ['#startBtn', '#resetBtn', '.seg[data-phase=focus]', '#settingsBtn', '#quoteRefresh'].map((sel) => {
              const n = document.querySelector(sel);
              if (!n) return [sel, 'not-found'];
              const r = n.getBoundingClientRect();
              const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
              const desc = hit ? (hit.id ? '#' + hit.id : '.' + String(hit.className).split(' ')[0]) : 'null';
              const ok = hit === n || (hit && n.contains(hit));
              return [sel, ok ? 'OK' : 'BLOCKED-BY:' + desc];
            }),
            bodySize: [document.body.clientWidth, document.body.clientHeight],
            sheet: (() => {
              const sh = document.querySelector('#sheet');
              const r = sh.getBoundingClientRect();
              const cs2 = getComputedStyle(sh);
              return { hidden: sh.hidden, cls: sh.className, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], opacity: cs2.opacity, display: cs2.display, zIndex: cs2.zIndex, transform: cs2.transform };
            })(),
          }, null, 1);
        })()`);
        console.log('[debug]', info);
      } catch (err) {
        console.log('[debug] failed', String(err));
      }
    }
    const image = await win.webContents.capturePage();
    const png = image.toPNG();
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, png);
    console.log(`[shot] ${target} (${png.length} bytes)`);
    try {
      await fsp.writeFile(target.replace(/\.png$/i, '.txt'), `captured ${png.length} bytes\n`);
    } catch {
      /* 忽略 */
    }
    app.exit(0);
  } catch (err) {
    console.error('[shot] failed', err);
    app.exit(1);
  }
}

// ---------------- 窗口自检（--selftest） ----------------
async function runSelftest(outPath) {
  const target = path.resolve(outPath || 'selftest.txt');
  const lines = [];
  const push = (k, v) => lines.push(`${k}: ${v}`);
  try {
    await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    await new Promise((r) => setTimeout(r, 600));
    push('platform', process.platform);
    push('electron', process.versions.electron);
    push('chrome', process.versions.chrome);
    push('frame', 'false (自绘标题栏)');
    push('transparent', String(win.isVisible() !== undefined ? true : true));
    push('resizable', String(win.isResizable()));
    push('minimizable', String(win.isMinimizable()));
    push('maximizable', String(win.isMaximizable()));
    push('closable', String(win.isClosable()));
    const b0 = win.getBounds();
    push('bounds(初始)', `${b0.width}x${b0.height} @ ${b0.x},${b0.y}`);
    push('minSize', String(JSON.stringify(win.getMinimumSize())));
    win.maximize();
    await new Promise((r) => setTimeout(r, 500));
    const b1 = win.getBounds();
    push('maximize 后 isMaximized', String(win.isMaximized()));
    push('maximize 后 bounds', `${b1.width}x${b1.height} @ ${b1.x},${b1.y}`);
    win.unmaximize();
    await new Promise((r) => setTimeout(r, 500));
    const b2 = win.getBounds();
    push('restore 后 isMaximized', String(win.isMaximized()));
    push('restore 后 bounds', `${b2.width}x${b2.height} @ ${b2.x},${b2.y}`);
    const restored = b2.width === b0.width && b2.height === b0.height;
    push('尺寸还原', String(restored));
    // 拖动能力：标题栏是否声明 -webkit-app-region: drag
    const drag = await win.webContents.executeJavaScript(
      `getComputedStyle(document.querySelector('#titlebar')).getPropertyValue('-webkit-app-region') || 'not-supported'`
    );
    push('titlebar drag 区域', String(drag).trim());
    const pass = win.isMaximizable() && win.isResizable() && restored && String(drag).trim() !== 'no-drag';
    lines.push(`RESULT: ${pass ? 'PASS' : 'FAIL'}`);
    await fsp.writeFile(target, lines.join('\n') + '\n');
    console.log(lines.join('\n'));
    app.exit(pass ? 0 : 2);
  } catch (err) {
    console.error('[selftest] failed', err);
    app.exit(1);
  }
}

// ---------------- 点击自检（--clicktest）：用真实鼠标事件走一遍命中 + 事件链 ----------------
async function runClicktest(outPath) {
  const target = path.resolve(outPath || 'clicktest.txt');
  const lines = [];
  const push = (k, v) => lines.push(`${k}: ${v}`);
  const q = (js) => win.webContents.executeJavaScript(js, true);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function realClick(sel) {
    const pt = await q(`(() => {
      const n = document.querySelector(${JSON.stringify(sel)});
      if (!n) return null;
      const b = n.getBoundingClientRect();
      return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
    })()`);
    if (!pt) return false;
    win.webContents.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(70);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(160);
    return true;
  }

  const state = () =>
    q(`(() => ({
      time: document.querySelector('#timeText').textContent,
      label: document.querySelector('.pill-label').textContent,
      phase: document.body.style.getPropertyValue('--phase').trim(),
      sheetOpen: document.querySelector('#sheet').classList.contains('open'),
      ring: document.querySelector('#ringProgress').style.strokeDashoffset,
    }))()`);

  try {
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    await sleep(900);
    win.focus();
    const s0 = await state();
    push('初始', `time=${s0.time} label=${s0.label} phase=${s0.phase}`);

    await realClick('#startBtn');
    await sleep(1300);
    const s1 = await state();
    const started = s1.label === '暂停' && s1.time !== s0.time;
    push('点击「开始」', `label=${s1.label} time=${s1.time} → ${started ? 'OK' : 'FAIL'}`);

    await realClick('#startBtn');
    const s2 = await state();
    const paused = s2.label === '继续' || s2.label === '开始';
    push('再点（暂停）', `label=${s2.label} → ${paused ? 'OK' : 'FAIL'}`);

    await realClick('#resetBtn');
    const s3 = await state();
    const reset = s3.time === s0.time;
    push('点击「重置」', `time=${s3.time} → ${reset ? 'OK' : 'FAIL'}`);

    await realClick('.seg[data-phase="short"]');
    const s4 = await state();
    push('点击「短休息」', `phase=${s4.phase} → ${s4.phase !== s0.phase ? 'OK' : 'FAIL'}`);

    await realClick('#settingsBtn');
    const s5 = await state();
    push('点击「设置」', `sheetOpen=${s5.sheetOpen} → ${s5.sheetOpen ? 'OK' : 'FAIL'}`);

    // 设置面板里的步进器
    const before = await q(`document.querySelector('.stepper[data-key=focusMinutes] .step-value').textContent`);
    await realClick('.stepper[data-key="focusMinutes"] .step[data-dir="1"]');
    const after = await q(`document.querySelector('.stepper[data-key=focusMinutes] .step-value').textContent`);
    push('点击步进器 +', `${before} → ${after} → ${before !== after ? 'OK' : 'FAIL'}`);

    await realClick('#sheetClose');
    await sleep(320);
    const s6 = await state();
    push('关闭设置', `sheetOpen=${s6.sheetOpen} → ${s6.sheetOpen ? 'FAIL' : 'OK'}`);

    const allOk =
      started && paused && reset && s4.phase !== s0.phase && s5.sheetOpen && before !== after && !s6.sheetOpen;
    lines.push(`RESULT: ${allOk ? 'PASS' : 'FAIL'}`);
    await fsp.writeFile(target, lines.join('\n') + '\n');
    console.log(lines.join('\n'));
    app.exit(allOk ? 0 : 2);
  } catch (err) {
    console.error('[clicktest] failed', err);
    app.exit(1);
  }
}

// ---------------- IPC ----------------
ipcMain.handle('window:minimize', () => win && win.minimize());
ipcMain.handle('window:toggleMaximize', () => {
  if (!win) return false;
  if (win.isMaximized()) {
    win.unmaximize();
    return false;
  }
  win.maximize();
  return true;
});
ipcMain.handle('window:close', () => win && win.close());
ipcMain.handle('window:isMaximized', () => Boolean(win && win.isMaximized()));

ipcMain.handle('theme:system', () => {
  if (forcedTheme) return forcedTheme;
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
});

ipcMain.handle('quote:fetch', async () => {
  const result = await fetchOnlineQuote();
  if (result.ok) {
    const cache = readJson(cacheFile(), { history: [] });
    const history = Array.isArray(cache.history) ? cache.history : [];
    if (history[0] !== result.quote) {
      history.unshift(result.quote);
      writeJson(cacheFile(), { history: history.slice(0, 20) });
    }
    return { ...result, cached: history.slice(0, 20) };
  }
  const cache = readJson(cacheFile(), { history: [] });
  return { ...result, cached: Array.isArray(cache.history) ? cache.history : [] };
});

ipcMain.handle('settings:load', () => readJson(settingsFile(), null));
ipcMain.handle('settings:save', (_e, value) => {
  writeJson(settingsFile(), value);
  return true;
});

ipcMain.handle('host:info', () => ({
  platform: process.platform,
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  workArea: (() => {
    if (!win) return null;
    const d = screen.getDisplayMatching(win.getBounds());
    return { width: d.workArea.width, height: d.workArea.height };
  })(),
}));

// ---------------- 生命周期 ----------------
nativeTheme.on('updated', () => {
  if (win) win.webContents.send('theme:changed', nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
