/**
 * 防沉迷：按本地 06:00 划分计时日，夜间收紧同一份累计额度。
 *
 * 设计要点：
 *  - 只在"游戏页 + 页面可见 + 最近有操作"时计时（看复盘、挂机、切走都不算）。
 *  - 上限是代码常量，界面里改不了——否则防沉迷形同虚设。
 *  - localStorage 持久化，当天重开仍锁定。属软限制：清浏览器数据/改系统时钟可绕过。
 *  - 几个游戏共用同一份上限（管的是"今天一共玩了多久"），但按游戏分开记账，
 *    锁屏和统计看板上能看出各玩了多久。
 */
(function (global) {
  'use strict';

  const KEY = 'color-lines.playtime';
  const RESET_HOUR = 6;
  const NIGHT_HOUR = 23;
  const DEFAULTS = {
    dailyLimitSec: 90 * 60, // 每天 1.5 小时
    nightLimitSec: 30 * 60, // 夜间可用总额，包含白天已玩的时间
    idlePauseSec: 120, // 超过 2 分钟无操作则暂停计时
    warnRemainingSec: 600, // 剩 10 分钟时提醒一次
  };

  function playDate(now) {
    const d = new Date(now);
    if (d.getHours() < RESET_HOUR) d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  function load(date) {
    try {
      const o = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (o && o.date === date) {
        const seconds = o.seconds | 0;
        // 分游戏记账是后加的，之前只有彩球连珠一个游戏，旧数据全记在它名下
        const games = o.games && typeof o.games === 'object' ? o.games : { lines: seconds };
        return { date: o.date, seconds, games };
      }
    } catch (e) {}
    return { date, seconds: 0, games: {} };
  }

  function save(state) {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {}
  }

  class PlayLimit {
    constructor(opts) {
      this.cfg = Object.assign({}, DEFAULTS, opts || {});
      this.state = load(playDate(new Date()));
      this.lastActivity = Date.now();
      this.warned = false;
      this.nightWarned = false;
      this.locked = this.remaining() === 0;
      this.isActive = () => true; // 由外部注入：是否在游戏页且页面可见
      this.currentGame = () => null; // 由外部注入：这一秒记在哪个游戏名下（null 只计总数）
      this.onWarn = null; // (remainingSec, 是否即将到 23:00)
      this.onLock = null; // ()
      this.onUnlock = null;
      this.onTick = null; // (seconds, remainingSec, countedGame) countedGame：这一秒记给了谁，没计时为 null
      this._timer = null;
    }

    start() {
      if (this._timer) return;
      this._timer = setInterval(() => this._tick(), 1000);
      this._tick();
    }

    /** 有操作时调用，刷新活跃时间。 */
    bump() {
      this.lastActivity = Date.now();
    }

    // 操作前也检查，后台标签页的定时器可能被浏览器暂停。
    _sync(now) {
      const date = playDate(now);
      const saved = load(date);
      if (this.state.date !== date) {
        this.state = saved;
        this.warned = false;
        this.nightWarned = false;
      } else if (saved.seconds > this.state.seconds) {
        this.state = saved;
      }
      this._updateLock(now);
    }

    _updateLock(now) {
      const locked = this.remaining(now) === 0;
      if (locked === this.locked) return;
      this.locked = locked;
      if (locked) {
        if (this.onLock) this.onLock();
      } else if (this.onUnlock) this.onUnlock();
    }

    _tick() {
      const now = new Date();
      this._sync(now);
      const idle = (Date.now() - this.lastActivity) / 1000 > this.cfg.idlePauseSec;
      let counted = null;
      if (!this.locked && this.isActive() && !idle) {
        this.state.seconds++;
        counted = this.currentGame();
        if (counted) {
          const games = this.state.games || (this.state.games = {});
          games[counted] = (games[counted] | 0) + 1;
        }
        save(this.state);
        const rem = this.remaining(now);
        const untilNight = (NIGHT_HOUR - now.getHours()) * 3600 - now.getMinutes() * 60 - now.getSeconds();
        if (untilNight > 0 && untilNight <= 300 && this.state.seconds >= this.cfg.nightLimitSec && rem >= untilNight) {
          if (!this.nightWarned && this.onWarn) this.onWarn(untilNight, true);
          this.nightWarned = true;
        } else if (!this.warned && rem <= this.cfg.warnRemainingSec && rem > 0) {
          this.warned = true;
          if (this.onWarn) this.onWarn(rem);
        }
        this._updateLock(now);
      }
      if (this.onTick) this.onTick(this.state.seconds, this.remaining(now), counted);
    }

    /** 今天各游戏分别玩了多少秒：{ lines: 秒, 2048: 秒 }。 */
    byGame() {
      return Object.assign({}, this.state.games);
    }

    isNight(now = new Date()) {
      return now.getHours() >= NIGHT_HOUR || now.getHours() < RESET_HOUR;
    }
    remaining(now = new Date()) {
      const cap = this.isNight(now) ? Math.min(this.cfg.dailyLimitSec, this.cfg.nightLimitSec) : this.cfg.dailyLimitSec;
      return Math.max(0, cap - this.state.seconds);
    }
    isLocked() {
      this._sync(new Date());
      return this.locked;
    }
    playedMinutes() {
      return Math.floor(this.state.seconds / 60);
    }

    /** 距离下次本地 06:00 还有多久（ms）。 */
    msUntilReset() {
      const d = new Date();
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), RESET_HOUR);
      if (next <= d) next.setDate(next.getDate() + 1);
      return next - d;
    }
  }

  global.CL = global.CL || {};
  global.CL.PlayLimit = PlayLimit;
})(window);
