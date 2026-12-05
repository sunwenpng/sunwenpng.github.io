/*
 * 光之谜境 · 核心：光线追踪、判定、求解器（无 DOM，可在 Node 里生成关卡）
 * 方向：0 上 1 右 2 下 3 左。镜子 o=0 是「/」，o=1 是「\」。
 * 格子类型：S 光源{c,d}  T 水晶{need:'rg'…}  W 墙  M 镜子{o,fix}  P 分光镜{o,fix}  F 滤色片{c}  B 暗水晶（不能被照到）
 * 玩家能做的事：转动没有锁住的镜子 / 分光镜；把托盘里的镜子、分光镜放到空格上。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LP = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
  const REF = [[1, 0, 3, 2], [3, 2, 1, 0]]; // REF[o][入射方向] = 出射方向
  const COLORS = { r: '#ff4a5a', g: '#3ee87a', b: '#4a8cff' };
  const MIX = { r: '红', g: '绿', b: '蓝', rg: '黄', rb: '紫', gb: '青', rgb: '白' };
  const MIXC = { r: '#ff4a5a', g: '#3ee87a', b: '#4a8cff', rg: '#ffe14a', rb: '#d35cff', gb: '#4ae8f0', rgb: '#ffffff' };
  const norm = s => ['r', 'g', 'b'].filter(c => s.includes(c)).join('');

  // 把关卡数据展开成网格
  function makeBoard(L) {
    const g = [];
    for (let y = 0; y < L.h; y++) { g.push([]); for (let x = 0; x < L.w; x++) g[y].push(null); }
    for (const it of L.items) g[it.y][it.x] = Object.assign({}, it);
    return g;
  }
  // 追踪所有光线
  function trace(L, g) {
    const segs = [], lit = {}, seen = new Set(), bombs = [];
    const q = [];
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) { const c = g[y][x]; if (c && c.t === 'S') q.push({ x, y, d: c.d, c: c.c, from: true }); }
    let guard = 0;
    while (q.length && guard++ < 5000) {
      const b = q.shift();
      let x = b.x, y = b.y, d = b.d;
      // 从格子中心出发
      while (true) {
        const nx = x + DX[d], ny = y + DY[d];
        const key = nx + ',' + ny + ',' + d + ',' + b.c;
        if (seen.has(key)) { segs.push({ x0: x, y0: y, x1: nx, y1: ny, c: b.c, half: false }); break; }
        seen.add(key);
        if (nx < 0 || ny < 0 || nx >= L.w || ny >= L.h) { segs.push({ x0: x, y0: y, x1: x + DX[d] * 0.5, y1: y + DY[d] * 0.5, c: b.c, out: true }); break; }
        const cell = g[ny][nx];
        segs.push({ x0: x, y0: y, x1: nx, y1: ny, c: b.c });
        x = nx; y = ny;
        if (!cell) continue;
        if (cell.t === 'W' || cell.t === 'S') { segs[segs.length - 1].x1 = x - DX[d] * 0.5; segs[segs.length - 1].y1 = y - DY[d] * 0.5; break; }
        if (cell.t === 'T' || cell.t === 'B') { const k = x + ',' + y; lit[k] = norm((lit[k] || '') + b.c); if (cell.t === 'B') bombs.push(k); break; }
        if (cell.t === 'F') { if (cell.c !== b.c) { segs[segs.length - 1].blocked = true; break; } continue; }
        if (cell.t === 'M') { d = REF[cell.o][d]; continue; }
        if (cell.t === 'P') { q.push({ x, y, d: REF[cell.o][d], c: b.c }); continue; }
      }
    }
    // 判定
    let ok = 0, total = 0;
    const status = {};
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
      const c = g[y][x]; if (!c) continue; const k = x + ',' + y;
      if (c.t === 'T') { total++; const got = lit[k] || ''; const good = got === c.need; if (good) ok++; status[k] = good ? 'ok' : got ? 'wrong' : 'dark'; }
      if (c.t === 'B') status[k] = lit[k] ? 'boom' : 'safe';
    }
    const solved = total > 0 && ok === total && !bombs.length;
    return { segs, lit, status, ok, total, bombs: bombs.length, solved };
  }
  // 求解：只在光经过的空格上放东西（放在光外面没有作用）
  function solve(L, opts) {
    opts = opts || {};
    const g = makeBoard(L);
    const rot = []; for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) { const c = g[y][x]; if (c && (c.t === 'M' || c.t === 'P') && !c.fix) rot.push(c); }
    const tray = Object.assign({ M: 0, P: 0 }, L.tray || {});
    let nodes = 0, found = null; const limit = opts.limit || 200000;
    const seenStates = new Set();
    function key() { const parts = []; for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) { const c = g[y][x]; if (c && (c.t === 'M' || c.t === 'P') && (!c.fix)) parts.push(x + '.' + y + c.t + c.o); } return parts.join('|'); }
    function rec(ri) {
      if (found || nodes > limit) return;
      // 先枚举可转动的镜子
      if (ri < rot.length) { for (const o of [0, 1]) { rot[ri].o = o; rec(ri + 1); if (found) return; } return; }
      nodes++;
      const k = key(); if (seenStates.has(k)) return; seenStates.add(k);
      const tr = trace(L, g);
      if (tr.solved) { found = []; for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) { const c = g[y][x]; if (c && (c.t === 'M' || c.t === 'P') && !c.fix) found.push({ x, y, t: c.t, o: c.o, placed: !!c.placed }); } return; }
      if (tray.M + tray.P === 0) return;
      const cand = new Set();
      for (const s of tr.segs) { const x = Math.round(s.x1), y = Math.round(s.y1); if (x >= 0 && y >= 0 && x < L.w && y < L.h && !g[y][x] && Number.isInteger(s.x1) && Number.isInteger(s.y1)) cand.add(x + ',' + y); }
      for (const ck of cand) {
        const [x, y] = ck.split(',').map(Number);
        for (const t of ['M', 'P']) { if (!tray[t]) continue; tray[t]--;
          for (const o of [0, 1]) { g[y][x] = { t, o, x, y, placed: true }; rec(rot.length); g[y][x] = null; if (found) { tray[t]++; return; } }
          tray[t]++; }
      }
    }
    rec(0);
    return { found, nodes };
  }

  return { DX, DY, REF, COLORS, MIX, MIXC, norm, makeBoard, trace, solve };
});
