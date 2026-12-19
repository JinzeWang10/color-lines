// 固定设备本地时间，不依赖测试机当前时区或时刻。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../js/limit.js'), 'utf8');

function setup(time, seconds) {
  let now = new Date(time).getTime();
  let saved = JSON.stringify({ date: '2026-12-31', seconds });
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const window = {};
  vm.runInNewContext(source, {
    window, Date: Clock,
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; } },
  });
  const open = () => new window.CL.PlayLimit();
  return { limit: open(), open, at: time => { now = new Date(time).getTime(); } };
}

test('22:55 已满 30 分钟提醒一次，23:00 即使暂停计时也立即锁定', () => {
  const { limit, at } = setup('2026-12-31T22:54:59', 2400);
  const warnings = [];
  let locks = 0;
  limit.onWarn = rem => warnings.push(rem);
  limit.onLock = () => locks++;
  limit._tick();
  assert.deepEqual(warnings, []);
  at('2026-12-31T22:55:00');
  limit._tick();
  limit._tick();
  assert.deepEqual(warnings, [300]);
  limit.isActive = () => false;
  at('2026-12-31T23:00:00');
  limit._tick();
  limit._tick();
  assert.equal(locks, 1);
  assert.equal(limit.state.seconds, 2403);
  assert.equal(limit.remaining(), 0);
  assert.equal(limit.msUntilReset(), 7 * 3600000);
});

test('夜间只可用完两款游戏共享的差额，跨年午夜刷新不重置，06:00 解锁', () => {
  const { limit, at, open } = setup('2026-12-31T23:59:59', 1798);
  assert.equal(limit.remaining(), 2);
  limit.currentGame = () => '2048';
  limit._tick();
  at('2027-01-01T00:00:00');
  const next = open();
  assert.equal(next.remaining(), 1);
  next.currentGame = () => 'lines';
  next._tick();
  assert.equal(next.isLocked(), true);
  assert.equal(next.byGame()['2048'], 1);
  assert.equal(next.byGame().lines, 1799);
  at('2027-01-01T05:59:59');
  assert.equal(open().isLocked(), true);
  assert.equal(next.msUntilReset(), 1000);
  at('2027-01-01T06:00:00');
  next._tick();
  assert.equal(next.isLocked(), false);
  assert.equal(next.remaining(), 5400);
  assert.equal(Object.keys(next.byGame()).length, 0);
});

test('后台恢复在下一次计时前就能拦住操作，另一标签页不能覆盖已满的额度', () => {
  const { limit, at, open } = setup('2026-12-31T22:59:59', 1799);
  const other = open();
  limit._tick();
  assert.equal(limit.isLocked(), false);
  at('2026-12-31T23:00:00');
  assert.equal(limit.isLocked(), true);
  assert.equal(other.isLocked(), true);
  assert.equal(open().isLocked(), true);
  at('2027-01-01T06:00:00');
  assert.equal(limit.isLocked(), false);
});

test('白天 90 分钟上限仍生效，锁定持续到次日 06:00', () => {
  const { limit, at } = setup('2026-12-31T12:00:00', 5399);
  limit._tick();
  assert.equal(limit.isLocked(), true);
  assert.equal(limit.msUntilReset(), 18 * 3600000);
  at('2027-01-01T01:00:00');
  limit._tick();
  assert.equal(limit.isLocked(), true);
});
