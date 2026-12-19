# 夜间游玩限制实施计划

**目标** 让两个游戏在 23:00 至次日 06:00 共用 30 分钟累计上限，其他时间保持 90 分钟。

**设计** 见 [夜间游玩限制](../specs/2026-12-19-night-limit-design.md)。沿用原生 JavaScript、localStorage、Node 测试和现有锁屏。

## 计时与锁屏

- [x] 在 test/night-limit.test.js 用本地模拟时钟验证 22:55 提醒一次、23:00 即使闲置也锁定、未满 30 分钟可继续、午夜刷新保留额度、06:00 自动恢复。先运行 node test/night-limit.test.js 确认原实现失败。
- [x] 在 js/limit.js 统一计算计时日、剩余秒数和距 06:00 的时间。在计时和操作前检查锁定，避免后台恢复时漏判。
- [x] 在 js/app.js 和游戏提示中显示夜间原因、实际分钟数和恢复时间。验证原页面自动解除遮罩和跨游戏共享限制。
- [x] 更新 README.md，运行 node --test test/*.test.js 和 node build.js，然后在本地浏览器复核。
