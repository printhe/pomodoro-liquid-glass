// 番茄钟状态机（与 C++ 版语义一致：跳过也计入完成轮数）
'use strict';

export const Phase = Object.freeze({ Focus: 'focus', Short: 'short', Long: 'long' });

export const PHASE_META = {
  focus: { label: '专注', running: '专注中', done: '专注完成' },
  short: { label: '短休息', running: '休息中', done: '休息结束' },
  long: { label: '长休息', running: '长休息', done: '长休息结束' },
};

export class PomodoroTimer {
  constructor(config, onEvent) {
    this.cfg = Object.assign(
      {
        focusMinutes: 25,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        roundsBeforeLongBreak: 4,
        autoStartNext: false,
      },
      config || {}
    );
    this.onEvent = onEvent || (() => {});
    this.phase = Phase.Focus;
    this.running = false;
    this.completedRounds = 0;
    this.remaining = this.durationOf(this.phase);
    this.total = this.remaining;
    this.lastTick = 0;
  }

  durationOf(phase) {
    const m =
      phase === Phase.Focus
        ? this.cfg.focusMinutes
        : phase === Phase.Short
        ? this.cfg.shortBreakMinutes
        : this.cfg.longBreakMinutes;
    return Math.max(1, m) * 60;
  }

  setConfig(config) {
    Object.assign(this.cfg, config || {});
    if (!this.running) {
      // 空闲时按新时长重置当前阶段
      this.remaining = this.durationOf(this.phase);
      this.total = this.remaining;
    }
    this.onEvent({ type: 'config' });
  }

  start() {
    if (this.running) return;
    if (this.remaining <= 0.01) this.remaining = this.durationOf(this.phase);
    this.running = true;
    this.lastTick = performance.now();
    this.onEvent({ type: 'start', phase: this.phase });
  }

  pause() {
    if (!this.running) return;
    this.running = false;
    this.onEvent({ type: 'pause', phase: this.phase });
  }

  toggle() {
    this.running ? this.pause() : this.start();
  }

  reset() {
    this.running = false;
    this.remaining = this.durationOf(this.phase);
    this.total = this.remaining;
    this.onEvent({ type: 'reset', phase: this.phase });
  }

  skip() {
    const finished = this.phase;
    this.advance(0);
    this.onEvent({ type: 'skipped', phase: finished, next: this.phase });
  }

  setPhase(phase) {
    if (!Object.values(Phase).includes(phase) || phase === this.phase) return;
    this.running = false;
    this.phase = phase;
    this.remaining = this.durationOf(phase);
    this.total = this.remaining;
    this.onEvent({ type: 'phase', phase });
  }

  /** 每帧调用；跨过 0 时按溢出时间继续推进，避免长时间挂起后丢帧 */
  tick(now) {
    if (!this.running) {
      this.lastTick = now;
      return;
    }
    const dt = Math.max(0, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if (dt === 0) return;
    this.remaining -= dt;
    if (this.remaining <= 0) {
      const overflow = -this.remaining;
      this.remaining = 0;
      const finished = this.phase;
      this.advance(overflow);
      this.onEvent({ type: 'complete', phase: finished, next: this.phase });
    }
  }

  /** 外部快进（截图/调试用），不触发完成事件 */
  fastForward(seconds) {
    if (seconds <= 0) return;
    this.remaining = Math.max(1, this.remaining - seconds);
    this.onEvent({ type: 'seek' });
  }

  advance(overflow) {
    const finished = this.phase;
    if (finished === Phase.Focus) this.completedRounds += 1;

    let next;
    if (finished === Phase.Focus) {
      next = this.completedRounds >= this.cfg.roundsBeforeLongBreak ? Phase.Long : Phase.Short;
    } else {
      next = Phase.Focus;
      if (finished === Phase.Long) this.completedRounds = 0;
    }

    this.phase = next;
    this.total = this.durationOf(next);
    this.remaining = Math.max(0, this.total - overflow);
    if (this.cfg.autoStartNext) {
      this.running = true;
      this.lastTick = performance.now();
    } else {
      this.running = false;
    }
  }

  get progress() {
    if (this.total <= 0) return 0;
    return Math.min(1, Math.max(0, 1 - this.remaining / this.total));
  }

  get roundIndex() {
    const total = Math.max(1, this.cfg.roundsBeforeLongBreak);
    return Math.max(1, Math.min(this.completedRounds + 1, total));
  }

  get displaySeconds() {
    return Math.max(0, Math.ceil(this.remaining - 1e-6));
  }
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}
