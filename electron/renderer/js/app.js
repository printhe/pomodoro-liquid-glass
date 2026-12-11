// 渲染层入口：主题、布局、交互、动效、截图就绪信号
'use strict';

import { createLiquidGlass } from './liquid.js';
import { PomodoroTimer, Phase, PHASE_META, formatTime } from './timer.js';
import { QuoteFeed } from './quotes.js';

const qs = new URLSearchParams(location.search);
const FORCED_THEME = qs.get('theme') || 'system';
const SHOT = qs.get('shot') === '1';
const FORCED_PHASE = qs.get('phase') || '';
const SIMULATE = Number(qs.get('simulate') || 0) || 0;
const OPEN_SHEET = qs.get('sheet') === '1';

const $ = (sel) => document.querySelector(sel);
const el = {
  body: document.body,
  stage: $('#stage'),
  themeBtn: $('#themeBtn'),
  settingsBtn: $('#settingsBtn'),
  segmented: $('#segmented'),
  segThumb: $('#segThumb'),
  segs: Array.from(document.querySelectorAll('.seg')),
  dial: $('#dial'),
  ringProgress: $('#ringProgress'),
  ringStopA: $('#ringStopA'),
  ringStopB: $('#ringStopB'),
  time: $('#timeText'),
  phaseLabel: $('#phaseText'),
  dots: $('#roundDots'),
  roundText: $('#roundText'),
  startBtn: $('#startBtn'),
  startLabel: $('.pill-label'),
  resetBtn: $('#resetBtn'),
  skipBtn: $('#skipBtn'),
  quoteCard: $('#quoteCard'),
  quoteText: $('#quoteText'),
  quoteAuthor: $('#quoteAuthor'),
  quoteDivider: $('#quoteDivider'),
  quoteOnline: $('#quoteOnline'),
  badge: $('#quoteBadge'),
  badgeText: $('#badgeText'),
  quoteRefresh: $('#quoteRefresh'),
  scrim: $('#sheetScrim'),
  sheet: $('#sheet'),
  sheetClose: $('#sheetClose'),
};

const phaseColor = { focus: '--focus', short: '--short', long: '--long' };

// ---------------- 弹簧 ----------------
class Spring {
  constructor(value = 0, { damping = 1.0, response = 0.4 } = {}) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    this.setPhysics(damping, response);
  }
  setPhysics(damping, response) {
    const omega = (2 * Math.PI) / Math.max(0.05, response);
    this.k = omega * omega;
    this.c = 2 * damping * omega;
  }
  to(target) {
    this.target = target;
  }
  snap(target) {
    this.value = this.target = target;
    this.velocity = 0;
  }
  step(dt) {
    // 半隐式欧拉：可随时重定向，不需要从起点重放
    const steps = Math.max(1, Math.min(6, Math.ceil(dt / 0.008)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const a = (this.target - this.value) * this.k - this.velocity * this.c;
      this.velocity += a * h;
      this.value += this.velocity * h;
    }
    if (Math.abs(this.target - this.value) < 1e-4 && Math.abs(this.velocity) < 1e-3) {
      this.value = this.target;
      this.velocity = 0;
    }
    return this.value;
  }
}

const segSpring = new Spring(0, { damping: 0.82, response: 0.32 });
const pulse = new Spring(0, { damping: 0.6, response: 0.42 });
const quoteFade = new Spring(1, { damping: 1.0, response: 0.34 });

// ---------------- 设置 ----------------
const DEFAULT_SETTINGS = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  roundsBeforeLongBreak: 4,
  autoStartNext: false,
  soundOnComplete: true,
  themeMode: 'system',
};

let settings = { ...DEFAULT_SETTINGS };
let systemTheme = 'light';
let themeMode = 'system';

function saveSettings() {
  if (window.host && window.host.saveSettings) window.host.saveSettings(settings).catch(() => {});
}

async function loadSettings() {
  try {
    if (window.host && window.host.loadSettings) {
      const saved = await window.host.loadSettings();
      if (saved && typeof saved === 'object') settings = { ...DEFAULT_SETTINGS, ...saved };
    }
  } catch {
    /* 用默认值 */
  }
  themeMode = FORCED_THEME !== 'system' ? FORCED_THEME : settings.themeMode || 'system';
  try {
    systemTheme = window.host ? await window.host.systemTheme() : 'light';
  } catch {
    systemTheme = 'light';
  }
}

function effectiveTheme() {
  if (themeMode === 'light' || themeMode === 'dark') return themeMode;
  return systemTheme;
}

function applyTheme() {
  const theme = effectiveTheme();
  document.body.dataset.theme = theme;
  // 主题图标：浅色显示太阳，深色显示月亮
  el.themeBtn.classList.toggle('is-dark', theme === 'dark');
  for (const btn of document.querySelectorAll('.theme-seg button')) {
    btn.classList.toggle('active', btn.dataset.theme === themeMode);
  }
}

// ---------------- 计时器 ----------------
const timer = new PomodoroTimer(settings, onTimerEvent);
let lastTimeString = '';
let lastPhase = timer.phase;

function onTimerEvent(evt) {
  if (evt.type === 'complete') {
    pulse.snap(1);
    playChime();
    if (settings.autoStartNext) refreshStartLabel();
  }
  if (evt.type === 'phase' || evt.type === 'config') {
    syncPhaseUi(true);
  }
  if (evt.type === 'start' || evt.type === 'pause' || evt.type === 'reset' || evt.type === 'skipped' || evt.type === 'complete') {
    refreshStartLabel();
    syncPhaseUi(false);
  }
}

function refreshStartLabel() {
  el.startLabel.textContent = timer.running ? '暂停' : timer.remaining < timer.total - 0.5 ? '继续' : '开始';
  el.startBtn.classList.toggle('is-running', timer.running);
  el.time.style.opacity = timer.running ? '1' : '0.92';
}

function syncPhaseUi(animated) {
  const phase = timer.phase;
  const color = getComputedStyle(document.body).getPropertyValue(phaseColor[phase]).trim();
  document.body.style.setProperty('--phase', color);
  el.ringStopA.setAttribute('stop-color', color);
  el.ringStopB.setAttribute('stop-color', color);
  el.phaseLabel.textContent =
    phase === Phase.Focus && !timer.running && timer.remaining === timer.total
      ? '准备开始'
      : PHASE_META[phase].running;

  for (const seg of el.segs) {
    seg.setAttribute('aria-selected', String(seg.dataset.phase === phase));
  }
  const index = phase === Phase.Focus ? 0 : phase === Phase.Short ? 1 : 2;
  if (animated && !SHOT) segSpring.to(index);
  else segSpring.snap(index);

  buildDots();
  if (animated && !SHOT) lastPhase = phase;
}

function buildDots() {
  const total = Math.max(1, settings.roundsBeforeLongBreak);
  el.dots.innerHTML = '';
  for (let i = 0; i < total; i++) {
    const d = document.createElement('span');
    d.className = 'dot-item' + (i < timer.completedRounds ? ' filled' : '');
    el.dots.appendChild(d);
  }
  el.roundText.textContent = `第 ${timer.roundIndex} / ${total} 轮`;
}

// ---------------- 语录 ----------------
const feed = new QuoteFeed({ intervalMs: 5 * 60 * 1000 });

const lastQuoteText = { value: '' };

function renderQuote(quote) {
  if (!quote) return;
  const changed = quote.text !== lastQuoteText.value;
  lastQuoteText.value = quote.text;

  const paint = () => {
    el.quoteText.textContent = quote.text;
    el.quoteAuthor.textContent = quote.author ? `—— ${quote.author}` : '';
    el.badge.classList.toggle('online', quote.online);
    el.badgeText.textContent = quote.online ? '在线 · ZenQuotes' : '离线 · 本地语录池';
    el.quoteOnline.hidden = !quote.onlineText;
    el.quoteDivider.hidden = !quote.onlineText;
    if (quote.onlineText) {
      el.quoteOnline.textContent = `“${quote.onlineText}”${quote.onlineAuthor ? ' — ' + quote.onlineAuthor : ''}`;
    }
  };

  // 文字没变（例如只是在线状态更新）：不闪，直接就地更新
  if (!changed) {
    paint();
    return;
  }

  // 文字变了：从 62% 透明度起淡入，避免整块空白一拍
  quoteFade.snap(0.62);
  requestAnimationFrame(() => {
    paint();
    quoteFade.to(1);
  });
}

// ---------------- 音频 ----------------
let audioCtx = null;
function playChime() {
  if (!settings.soundOnComplete) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, now + i * 0.14);
      gain.gain.linearRampToValueAtTime(0.20, now + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.9);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 1.0);
    });
  } catch {
    /* 无声环境忽略 */
  }
}

// ---------------- 玻璃 ----------------
const glassHandles = [];
function mountGlass() {
  const add = (node, opts) => {
    if (!node) return;
    glassHandles.push(createLiquidGlass(node, opts));
  };
  add(el.segmented, { radius: 12, band: 14, strength: 9, scale: 16, blur: 14, saturation: 190, aberration: 1.1, tint: 'var(--glass-tint)' });
  add($('#dialGlass'), { radius: 110, band: 34, strength: 26, scale: 44, blur: 22, saturation: 190, aberration: 1.8, tint: 'rgba(255,255,255,0.10)' });
  add(el.quoteCard, { radius: 20, band: 30, strength: 30, scale: 52, blur: 18, saturation: 180, aberration: 2.0, tint: 'var(--glass-tint)' });
  add(el.resetBtn, { radius: 26, band: 12, strength: 0, blur: 14, saturation: 180, aberration: 0, tint: 'var(--glass-tint)' });
  add(el.skipBtn, { radius: 26, band: 12, strength: 0, blur: 14, saturation: 180, aberration: 0, tint: 'var(--glass-tint)' });
  add(el.startBtn, { radius: 28, band: 16, strength: 12, scale: 22, blur: 10, saturation: 170, aberration: 1.4, tint: 'rgba(255,255,255,0.10)', sheen: false });
  add(el.sheet, { radius: 20, band: 26, strength: 22, scale: 38, blur: 20, saturation: 175, aberration: 1.8, tint: 'var(--glass-tint-strong)' });
  // 小图标按钮：只要模糊玻璃，不做折射（省掉每元素一张位移图）
  for (const btn of [el.themeBtn, el.settingsBtn, el.quoteRefresh, el.sheetClose]) {
    add(btn, { radius: 50, band: 8, strength: 0, blur: 10, saturation: 170, aberration: 0, tint: 'var(--glass-tint)' });
  }
}

// ---------------- 交互 ----------------
function bindWindowControls() {
  document.querySelectorAll('[data-win]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.host) return;
      const action = btn.dataset.win;
      if (action === 'close') window.host.close();
      else if (action === 'minimize') window.host.minimize();
      else if (action === 'maximize') {
        const maximized = await window.host.toggleMaximize();
        document.body.classList.toggle('maximized', maximized);
      }
    });
  });
  if (window.host && window.host.onMaximizeChange) {
    window.host.onMaximizeChange((maximized) => document.body.classList.toggle('maximized', maximized));
  }
}

function bindTimerControls() {
  el.startBtn.addEventListener('click', () => {
    timer.toggle();
    refreshStartLabel();
  });
  el.resetBtn.addEventListener('click', () => timer.reset());
  el.skipBtn.addEventListener('click', () => timer.skip());

  for (const seg of el.segs) {
    seg.addEventListener('click', () => {
      timer.setPhase(seg.dataset.phase);
    });
  }
}

function bindTheme() {
  el.themeBtn.addEventListener('click', () => {
    themeMode = effectiveTheme() === 'dark' ? 'light' : 'dark';
    settings.themeMode = themeMode;
    applyTheme();
    saveSettings();
  });
  document.querySelectorAll('.theme-seg button').forEach((btn) => {
    btn.addEventListener('click', () => {
      themeMode = btn.dataset.theme;
      settings.themeMode = themeMode;
      applyTheme();
      saveSettings();
    });
  });
  if (window.host && window.host.onThemeChange) {
    window.host.onThemeChange((theme) => {
      systemTheme = theme;
      if (themeMode === 'system') applyTheme();
    });
  }
}

function bindSheet() {
  const open = () => {
    el.sheet.hidden = false;
    el.scrim.hidden = false;
    requestAnimationFrame(() => {
      el.sheet.classList.add('open');
      el.scrim.classList.add('open');
    });
  };
  const close = () => {
    el.sheet.classList.remove('open');
    el.scrim.classList.remove('open');
    setTimeout(() => {
      el.sheet.hidden = true;
      el.scrim.hidden = true;
    }, 260);
  };
  el.settingsBtn.addEventListener('click', open);
  el.sheetClose.addEventListener('click', close);
  el.scrim.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.sheet.hidden) close();
  });

  document.querySelectorAll('.stepper').forEach((stepper) => {
    const key = stepper.dataset.key;
    const min = Number(stepper.dataset.min);
    const max = Number(stepper.dataset.max);
    const valueEl = stepper.querySelector('.step-value');
    const unit = key === 'roundsBeforeLongBreak' ? '轮' : '分钟';
    const paint = () => {
      valueEl.textContent = `${settings[key]} ${unit}`;
    };
    stepper.querySelectorAll('.step').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dir = Number(btn.dataset.dir);
        settings[key] = Math.min(max, Math.max(min, settings[key] + dir));
        paint();
        timer.setConfig(settings);
        saveSettings();
      });
    });
    paint();
  });

  document.querySelectorAll('.switch').forEach((sw) => {
    const key = sw.dataset.key;
    const paint = () => sw.setAttribute('aria-checked', String(Boolean(settings[key])));
    sw.addEventListener('click', () => {
      settings[key] = !settings[key];
      paint();
      timer.setConfig(settings);
      saveSettings();
    });
    paint();
  });

  el.quoteRefresh.addEventListener('click', async () => {
    el.quoteRefresh.classList.add('spin');
    try {
      await feed.refresh(true);
    } finally {
      el.quoteRefresh.classList.remove('spin');
    }
  });
}

function bindKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      timer.toggle();
      refreshStartLabel();
    } else if (e.key === 'r' || e.key === 'R') {
      timer.reset();
    } else if (e.key === 's' || e.key === 'S') {
      timer.skip();
    } else if (e.key === '1') timer.setPhase(Phase.Focus);
    else if (e.key === '2') timer.setPhase(Phase.Short);
    else if (e.key === '3') timer.setPhase(Phase.Long);
  });
}

// ---------------- 渲染循环 ----------------
const RING_LEN = 2 * Math.PI * 98;

function frame(now) {
  const dt = Math.min(0.05, (lastFrame ? (now - lastFrame) / 1000 : 0.016));
  lastFrame = now;

  timer.tick(now);

  // 时间文本（只在整秒变化时写 DOM）
  const text = formatTime(timer.displaySeconds);
  if (text !== lastTimeString) {
    el.time.textContent = text;
    lastTimeString = text;
  }

  // 进度环
  el.ringProgress.style.strokeDashoffset = String(RING_LEN * (1 - timer.progress));

  // 阶段切换后的图标/标签刷新
  if (timer.phase !== lastPhase) {
    lastPhase = timer.phase;
    syncPhaseUi(true);
  }

  // 分段胶囊弹簧
  const idx = segSpring.step(dt);
  const w = el.segmented.clientWidth - 6;
  el.segThumb.style.transform = `translateX(${(idx * w) / 3}px)`;

  // 完成脉冲
  const p = pulse.step(dt);
  const scale = 1 + Math.sin(Math.min(1, p) * Math.PI) * 0.022;
  el.dial.style.transform = p > 0.001 ? `scale(${scale})` : '';

  // 语录淡入
  const q = quoteFade.step(dt);
  if (q > 0.001) {
    el.quoteText.style.opacity = String(q);
    el.quoteText.style.transform = `translateY(${(1 - q) * 6}px)`;
  }

  // 轮次圆点
  const filled = timer.completedRounds;
  const dotNodes = el.dots.children;
  for (let i = 0; i < dotNodes.length; i++) {
    dotNodes[i].classList.toggle('filled', i < filled);
  }
  el.roundText.textContent = `第 ${timer.roundIndex} / ${Math.max(1, settings.roundsBeforeLongBreak)} 轮`;

  // 语录到点刷新
  feed.tick();

  window.__frames = (window.__frames || 0) + 1;
  requestAnimationFrame(frame);
}
let lastFrame = 0;

// ---------------- 启动 ----------------
async function boot() {
  await loadSettings();
  applyTheme();

  timer.setConfig(settings);
  bindWindowControls();
  bindTimerControls();
  bindTheme();
  bindSheet();
  bindKeyboard();

  // 截图模式：强制阶段 / 快进 / 打开设置
  if (FORCED_PHASE && ['focus', 'short', 'long'].includes(FORCED_PHASE)) {
    timer.setPhase(FORCED_PHASE);
  }
  if (SIMULATE > 0) {
    timer.fastForward(SIMULATE);
  }
  if (OPEN_SHEET) {
    el.sheet.hidden = false;
    el.scrim.hidden = false;
    el.sheet.classList.add('open');
    el.scrim.classList.add('open');
  }

  syncPhaseUi(false);
  refreshStartLabel();
  if (SIMULATE > 0) {
    // 快进后同步进度
    el.ringProgress.style.strokeDashoffset = String(RING_LEN * (1 - timer.progress));
  }

  feed.onChange(renderQuote);
  feed.primeLocal();
  renderQuote(feed.current);
  feed.refresh(false);

  await document.fonts.ready;
  mountGlass();

  // 让玻璃滤镜先跑一帧再生效，避免首帧无模糊
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (const g of glassHandles) g.refresh();

  requestAnimationFrame((t) => {
    lastFrame = t;
    frame(t);
  });

  // 截图通道就绪信号
  window.__appReady = new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 260)));
  });
}

boot().catch((err) => {
  console.error('[boot]', err);
  document.body.innerHTML = `<pre style="color:#fff;padding:16px;font:12px monospace">启动失败：${err}</pre>`;
});
