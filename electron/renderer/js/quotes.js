// 语录：中文主展示走本地池，在线源（ZenQuotes）作"可用性信号 + 次要展示"
// 去重：最近 12 条不重复；失败退避；网络恢复自动切回在线
'use strict';

export const LOCAL_QUOTES = [
  '今天也要元气满满，万事顺遂。',
  '慢慢来，比较快；每一步都算数。',
  '心有山海，静而无边。',
  '把大事拆小，把小事做完。',
  '专注当下，好运自会敲门。',
  '你比想象中更有力量。',
  '一分耕耘，一分收获；今日汗水，明日花开。',
  '保持热爱，奔赴下一场山海。',
  '稳扎稳打，功不唐捐。',
  '愿你今日所求皆如愿，所行化坦途。',
  '沉下心，时间会给你答案。',
  '今日事今日毕，明日又是好光景。',
  '不焦虑，不内耗，专注就是最好的解药。',
  '一步一个脚印，终能抵达。',
  '愿你眼里有光，心中有爱。',
  '休息也是生产力，别对自己太苛刻。',
  '呼吸放慢，思路会变清晰。',
  '好状态是攒出来的，慢慢积累。',
  '相信过程，结果自然水到渠成。',
  '愿你时来运转，诸事顺意。',
  '磨刀不误砍柴工，方向对了就不怕路远。',
  '把注意力放在能改变的事情上。',
  '你已经走过了很多不容易的路。',
  '今日宜：专注、微笑、好好吃饭。',
  '心静了，路就宽了。',
  '每一次坚持，都是在给未来铺路。',
  '愿你松弛有度，张弛有方。',
  '小步快跑，比原地焦虑强百倍。',
  '做完比做好更重要，先完成再完美。',
  '愿你此行顺遂，归来仍是少年。',
  '难题只是化了妆的机会。',
  '给自己一点耐心，种子也需要时间发芽。',
  '专注二十五分钟，世界会安静下来。',
  '愿你今日诸事皆宜，步步生花。',
  '不必和别人比，和昨天的自己比就好。',
  '把焦虑写下来，把行动做出来。',
  '身体是革命的本钱，记得喝水。',
  '愿你眼里有星辰，身边有微风。',
  '稳一点，慢一点，也是在前进。',
  '今天也是值得努力的一天。',
];

const RECENT_LIMIT = 12;

export class QuoteFeed {
  constructor(options = {}) {
    this.intervalMs = options.intervalMs || 5 * 60 * 1000;
    this.recent = [];
    this.current = null;
    this.online = false;
    this.lastError = null;
    this.failures = 0;
    this.nextAt = 0;
    this.busy = false;
    this.listeners = new Set();
  }

  onChange(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  emit() {
    for (const cb of this.listeners) cb(this.current, this);
  }

  pickLocal() {
    const pool = LOCAL_QUOTES;
    const available = [];
    for (let i = 0; i < pool.length; i++) {
      if (!this.recent.includes(pool[i])) available.push(i);
    }
    if (!available.length) {
      // 全都用过了：只留最后一条，其余清空
      this.recent = this.recent.slice(0, 1);
      for (let i = 0; i < pool.length; i++) available.push(i);
    }
    const idx = available[Math.floor(Math.random() * available.length)];
    const text = pool[idx];
    this.recent.push(text);
    if (this.recent.length > RECENT_LIMIT) this.recent.shift();
    return text;
  }

  /** 先用本地池占位，避免首屏出现空卡片（在线结果到达后会被覆盖） */
  primeLocal() {
    this.current = {
      text: this.pickLocal(),
      author: '',
      onlineText: '',
      onlineAuthor: '',
      online: false,
      sourceLabel: '本地语录池',
      updatedAt: Date.now(),
      manual: false,
    };
    this.emit();
    return this.current;
  }

  /** 拉取一条新语录；force=true 表示手动刷新 */
  async refresh(force = false) {
    if (this.busy) return this.current;
    this.busy = true;
    this.emitBusy(true);
    let onlineResult = { ok: false, error: 'unavailable' };
    try {
      if (window.host && window.host.fetchQuote) onlineResult = await window.host.fetchQuote();
    } catch (err) {
      onlineResult = { ok: false, error: String(err) };
    }

    this.online = Boolean(onlineResult && onlineResult.ok);
    this.lastError = this.online ? null : onlineResult && onlineResult.error;

    if (this.online) {
      this.failures = 0;
      this.nextAt = Date.now() + this.intervalMs;
    } else {
      this.failures += 1;
      // 指数退避：30s → 60 → 120 → 240 → 300 上限
      const backoff = Math.min(30000 * Math.pow(2, this.failures - 1), this.intervalMs);
      this.nextAt = Date.now() + backoff;
    }

    const text = this.pickLocal();
    this.current = {
      text,
      author: '',
      onlineText: this.online ? onlineResult.quote : '',
      onlineAuthor: this.online ? onlineResult.author : '',
      online: this.online,
      sourceLabel: this.online ? '在线 · 本地池' : '离线 · 本地池',
      updatedAt: Date.now(),
      manual: force,
    };
    this.busy = false;
    this.emitBusy(false);
    this.emit();
    return this.current;
  }

  emitBusy(busy) {
    for (const cb of this.listeners) if (cb.busyChanged) cb.busyChanged(busy);
    document.dispatchEvent(new CustomEvent('quote-busy', { detail: busy }));
  }

  /** 到点自动刷新（由渲染循环驱动，保证与 UI 同频） */
  tick() {
    if (!this.busy && Date.now() >= this.nextAt) this.refresh(false);
  }

  secondsUntilNext() {
    return Math.max(0, Math.round((this.nextAt - Date.now()) / 1000));
  }
}
