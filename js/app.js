/**
 * 外壳：几个游戏共用的东西——切换视图、防沉迷计时、匿名打点、锁定遮罩、音效开关。
 *
 * 防沉迷管的是"今天一共玩了多久"，所以全站只有一个计时器、一份上限；
 * 但每一秒都记在当时在玩的那个游戏名下，锁屏和统计看板上能分开看。
 *
 * 本文件最后加载：各游戏先在 CL.games 上挂好自己的钩子（onShow / onWarn），
 * DOMContentLoaded 时它们先各自初始化，这里再统一接管。
 */
(function (global) {
  'use strict';

  const { PlayLimit, Beacon, sound } = global.CL;
  const games = global.CL.games || {};
  const $ = (id) => document.getElementById(id);

  // 视图属于哪个游戏；playing 为 false 的视图（复盘）不计时
  const VIEWS = {
    play: { game: 'lines', playing: true },
    2048: { game: '2048', playing: true },
    review: { game: 'lines', playing: false },
  };
  const GAMES = {
    lines: { name: '彩球连珠', sub: 'Color Lines' },
    2048: { name: '2048', sub: '数字合成' },
  };
  // 显式排序：'2048' 长得像数组下标，Object.keys 会把它排到 lines 前面
  const GAME_ORDER = ['lines', '2048'];
  const VIEW_KEY = 'color-lines.view'; // 记住上次玩的游戏，下次直接打开它

  const limit = new PlayLimit();
  const beacon = new Beacon(); // 离线单文件版会自动关掉
  let view = 'play';

  const playingGame = () => (VIEWS[view].playing ? VIEWS[view].game : null);
  limit.isActive = () => !!playingGame() && document.visibilityState === 'visible';
  limit.currentGame = playingGame;

  function show(next) {
    if (!VIEWS[next]) next = 'play';
    view = next;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === next));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + next));
    const id = VIEWS[next].game;
    const info = GAMES[id];
    $('logo').innerHTML = `${info.name} <span>${info.sub}</span>`;
    document.title = `${info.name} · ${info.sub}`;
    if (VIEWS[next].playing) {
      try {
        localStorage.setItem(VIEW_KEY, next);
      } catch (e) {}
    }
    const hooks = games[id];
    if (hooks && hooks.onShow) hooks.onShow(next);
  }

  function initialView() {
    // 链接里带 #2048 直接进 2048；否则回到上次玩的那个
    const hash = location.hash.slice(1);
    if (hash === '2048') return '2048';
    if (hash === 'lines') return 'play';
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved && VIEWS[saved] && VIEWS[saved].playing) return saved;
    } catch (e) {}
    return 'play';
  }

  /** 游戏里每次操作前调用：锁了就弹遮罩并返回 false；没锁就记一次活跃。 */
  function guard() {
    if (limit.isLocked()) return false;
    limit.bump();
    sound.unlock();
    return true;
  }

  // ---- 防沉迷锁定 ----
  function fmtCountdown(ms) {
    const totalMin = Math.ceil(ms / 60000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return [h && `${h} 小时`, m && `${m} 分钟`].filter(Boolean).join(' ') || '不到 1 分钟';
  }

  /** 只玩了一个游戏就不必拆开说。 */
  function splitText() {
    const by = limit.byGame();
    const parts = GAME_ORDER.filter((id) => (by[id] || 0) >= 60)
      .map((id) => `${GAMES[id].name} ${Math.round(by[id] / 60)} 分钟`);
    return parts.length > 1 ? parts.join(' · ') : '';
  }

  function updateLock() {
    const night = limit.isNight();
    $('lock-title').textContent = night ? '夜深了，该休息啦' : '今天玩得够久啦';
    $('lock-text').textContent = `已经玩了 ${limit.playedMinutes()} 分钟，` +
      (night ? '好好睡一觉吧。' : '让眼睛休息一下吧。');
    $('lock-split').textContent = splitText();
    $('lock-countdown').textContent = `早上 06:00 恢复，还剩 ${fmtCountdown(limit.msUntilReset())}`;
  }

  function setLocked(locked) {
    if (locked) updateLock();
    if (!locked) {
      document.querySelectorAll('.limit-warning').forEach(el => {
        el.textContent = '';
        el.classList.remove('limit-warning', 'over');
      });
    }
    // 保留棋盘和结算弹窗，解锁后可以接着玩。
    document.querySelectorAll('.topbar, .view').forEach(el => { el.inert = locked; });
    $('lock-overlay').classList.toggle('hidden', !locked);
  }

  function setupLimit() {
    limit.onWarn = (rem, beforeNight) => {
      const hooks = games[playingGame()];
      const message = beforeNight ? '23:00 就要休息啦，早上 06:00 可以继续玩。'
        : `再玩 ${Math.ceil(rem / 60)} 分钟就要休息啦，注意时间~`;
      if (hooks && hooks.onWarn) hooks.onWarn(message);
    };
    limit.onLock = () => setLocked(true);
    limit.onUnlock = () => setLocked(false);
    limit.onTick = (seconds, remaining, counted) => {
      beacon.tick(limit.byGame(), counted);
      if (remaining === 0) updateLock();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') limit.isLocked();
    });
    document.addEventListener('keydown', (event) => {
      if (limit.isLocked()) event.stopImmediatePropagation();
    }, true);
    limit.start();
    if (limit.isLocked()) setLocked(true);
  }

  // ---- 音效开关（每个游戏侧栏各有一个按钮，状态全站共用）----
  function updateSoundBtns() {
    document.querySelectorAll('.js-sound').forEach((b) => {
      b.textContent = sound.isMuted() ? '🔇 静音' : '🔊 音效';
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => show(tab.dataset.view));
    });
    document.querySelectorAll('.js-sound').forEach((b) => {
      b.addEventListener('click', () => {
        sound.toggleMute();
        updateSoundBtns();
      });
    });
    updateSoundBtns();
    show(initialView());
    setupLimit();
  });

  global.CL.app = { guard, limit };
})(window);
