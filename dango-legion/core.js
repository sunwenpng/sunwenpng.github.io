/*
 * 团子军团 · 核心逻辑（无 DOM，可在 Node 里跑平衡模拟）
 * 坐标：x 是道路横向（-5..5），z 是到我方队伍的距离（正数 = 在前方）。队伍固定在 z=0，世界朝我们压过来。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LG = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const ROAD = 5, RANGE = 17, SPEED = 5.2, MAXN = 999;

  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  /* ---------- 局外升级 ---------- */
  // 每项升级：base 起价、g 涨价倍率、show(lv) 给界面显示“当前 → 下一级”
  const UPG = [
    { id: 'n', name: '初始人数', icon: '🍡', color: '#ff8fb0', desc: '开局多带 3 个团子兵', max: 30, base: 25, g: 1.32, show: lv => (6 + 3 * lv) + ' 人' },
    { id: 'dmg', name: '火力', icon: '💥', color: '#ff7a3a', desc: '每发子弹伤害 +12%', max: 30, base: 25, g: 1.32, show: lv => '×' + Math.pow(1.12, lv).toFixed(2) },
    { id: 'rate', name: '射速', icon: '⚡', color: '#ffc531', desc: '开火更快 +8%', max: 20, base: 25, g: 1.32, show: lv => (2.2 * Math.pow(1.08, lv)).toFixed(1) + ' 发/秒' },
    { id: 'gate', name: '门的祝福', icon: '🚪', color: '#4ea8ff', desc: '蓝色「+」门的数字 +6%', max: 10, base: 70, g: 1.42, show: lv => '+' + (lv * 6) + '%' },
    { id: 'tough', name: '坚韧', icon: '🛡️', color: '#7a8cff', desc: '被首领踩、撞木桶少损失 7% 兵', max: 8, base: 70, g: 1.45, show: lv => '-' + (lv * 7) + '%' },
    { id: 'gun', name: '开局武器', icon: '🔫', color: '#b072ff', desc: '开局直接拿更好的枪', max: 3, base: 180, g: 2.4, show: lv => ['豆豆枪', '连发枪', '散弹枪', '激光枪'][lv] },
    { id: 'coin', name: '招财', icon: '🪙', color: '#ffb21c', desc: '每关多拿 6% 金币', max: 10, base: 50, g: 1.45, show: lv => '+' + (lv * 6) + '%' },
  ];
  function upCost(lv, id) { const U = UPG.find(u => u.id === (id || 'n')); return Math.round(U.base * Math.pow(U.g, lv)); }
  function stats(up) {
    up = up || {};
    return { n0: 6 + 3 * (up.n || 0), dmg: 1 * Math.pow(1.12, up.dmg || 0), rate: 2.2 * Math.pow(1.08, up.rate || 0),
      gateMul: 1 + 0.06 * (up.gate || 0), tough: 1 - 0.07 * (up.tough || 0), gun: up.gun || 0, coin: 1 + 0.06 * (up.coin || 0) };
  }
  const WEAPONS = [
    { name: '豆豆枪', mul: 1 }, { name: '连发枪', mul: 1.45 }, { name: '散弹枪', mul: 2.05 }, { name: '激光枪', mul: 2.9 }, { name: '彩虹炮', mul: 4 },
  ];

  /* ---------- 关卡生成 ---------- */
  // 门：左右两扇，一好一差（偶尔两扇都不错，要算哪扇更好）
  function gatePair(r, L, state) {
    const add = v => ({ op: '+', v: Math.max(1, Math.round(v)) }), mul = v => ({ op: '×', v }), sub = v => ({ op: '-', v: Math.max(1, Math.round(v)) }), div = v => ({ op: '÷', v });
    const k = 5 + L * 1.3;
    const opts = [
      [add(k), sub(k)], [add(k * 1.6), sub(k * 0.6)], [add(k), div(2)], [sub(k * 0.5), div(2)],
      [add(k * 0.8), add(k * 1.8)], [sub(k), add(k * 0.5)], [add(k * 2.2), sub(k * 1.4)],
    ];
    if (!state.mulUsed) opts.push([mul(2), sub(k)], [mul(2), add(k * 1.5)], [mul(2), div(2)]);
    const pick = opts[Math.floor(r() * opts.length)].slice();
    if (pick.some(g => g.op === '×')) state.mulUsed = true;
    if (r() < 0.5) pick.reverse();
    // 门可以被打：减号门每挨一定伤害数字 -1，打穿变成加号，最多涨到 cap
    return pick.map((g, i) => Object.assign(g, { kind: 'gate', x0: i ? 0 : -ROAD, x1: i ? ROAD : 0, step: 1.2 + L * 0.5, prog: 0, shoot: g.op === '-', cap: Math.round(k * 0.5) }));
  }
  function makeLevel(L, seed) {
    const r = rng(seed || L * 7919 + 13);
    const D = Math.pow(1.15, L - 1) * (1 + Math.max(0, L - 10) * 0.02);
    const objs = [], state = {}; let z = 22;
    const segs = 7 + Math.min(6, Math.floor(L / 3));
    for (let i = 0; i < segs; i++) {
      const roll = r();
      if (i % 2 === 0) { for (const g of gatePair(r, L, state)) objs.push(Object.assign(g, { z })); z += 17; }
      else if (roll < 0.72) {
        // 怪群：几排小怪，后面几关混一点大怪
        const rows = 2 + Math.floor(r() * 2 + L / 6), cols = 5 + Math.floor(r() * 3);
        const half = r() < 0.35 ? (r() < 0.5 ? -1 : 1) : 0;
        for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++) {
          const big = L >= 4 && r() < 0.06 + L * 0.006;
          const x = half ? half * (0.8 + b * (3.6 / cols)) : -4 + b * (8 / (cols - 1));
          objs.push({ kind: 'enemy', x: x + (r() - 0.5) * 0.5, z: z + a * 1.3, hp: (big ? 14 : 3.2) * D, max: (big ? 14 : 3.2) * D, str: big ? 4 : 1, big, spd: 0.9 + r() * 0.4 });
        }
        z += 10 + rows * 1.3;
      } else {
        // 木桶：打爆拿武器升级或援兵；撞上会损兵
        const side = r() < 0.5 ? -2.5 : 2.5, rew = r() < 0.55 ? 'weapon' : 'troops';
        objs.push({ kind: 'barrel', x: side, z, hp: (rew === 'weapon' ? 40 : 25) * D, max: (rew === 'weapon' ? 40 : 25) * D, rew, v: Math.round(8 + L * 2.5) });
        objs.push({ kind: 'barrel', x: -side, z: z + 4, hp: 18 * D, max: 18 * D, rew: 'troops', v: Math.round(5 + L * 1.6) });
        z += 15;
      }
    }
    // 首领血量：按“会选门的玩家、正常升级”胜率约 80% 调出来的曲线（16 关以后放缓）
    const bossHp = 1850 * Math.pow(1.27, Math.min(L, 16) - 1) * Math.pow(1.12, Math.max(0, L - 16)) * (L <= 2 ? 0.75 : 1);
    return { L, objs, len: z, boss: { hp: bossHp, max: bossHp, z: z + 10, x: 0, spd: 1.25, hitT: 0, active: false } };
  }

  /* ---------- 一局 ---------- */
  function newRun(L, up, seed) {
    const S = stats(up), lv = makeLevel(L, seed);
    for (const o of lv.objs) if (o.kind === 'gate' && o.op === '+') o.v = Math.round(o.v * S.gateMul);
    return { L, S, lv, objs: lv.objs, boss: lv.boss, n: S.n0, x: 0, weapon: S.gun, t: 0, dist: 0, phase: 'run', kills: 0, peak: S.n0, events: [], r: rng((seed || 1) * 31 + L) };
  }
  const width = n => Math.min(4.2, 0.55 + Math.sqrt(Math.max(1, n)) * 0.26);
  function dps(st) { return st.n * st.S.dmg * st.S.rate * WEAPONS[st.weapon].mul; }
  function applyGate(st, g) {
    const before = st.n; const v = g.v;
    if (g.op === '+') st.n += v; else if (g.op === '-') st.n -= v; else if (g.op === '×') st.n *= v; else if (g.op === '÷') st.n = Math.floor(st.n / v);
    st.n = Math.max(0, Math.min(MAXN, Math.round(st.n))); st.peak = Math.max(st.peak, st.n);
    st.events.push({ e: 'gate', op: g.op, v, from: before, to: st.n, good: st.n >= before });
  }
  function gateValue(n, g) { // 用于提示和机器人：穿过后人数
    const v = g.v; let m = n;
    if (g.op === '+') m += v; else if (g.op === '-') m -= v; else if (g.op === '×') m *= v; else m = Math.floor(n / v);
    return Math.max(0, Math.min(MAXN, Math.round(m)));
  }
  function tick(st, dt, tx) {
    if (st.phase === 'win' || st.phase === 'lose') return;
    st.t += dt;
    // 移动队伍（有最大速度，手感更像在“带队”）
    if (tx != null) { const w = width(st.n); tx = Math.max(-ROAD + w * 0.6, Math.min(ROAD - w * 0.6, tx)); const d = tx - st.x; st.x += Math.sign(d) * Math.min(Math.abs(d), 11 * dt); }
    const w = width(st.n);
    const scroll = st.phase === 'run' ? SPEED * dt : 0;
    st.dist += scroll;
    // 世界前进 + 怪物向我们追来并靠拢
    for (const o of st.objs) {
      o.z -= scroll;
      if (o.kind === 'enemy' && o.hp > 0 && o.z < RANGE + 4) { o.z -= o.spd * dt; const dx = st.x - o.x; o.x += Math.sign(dx) * Math.min(Math.abs(dx), 0.7 * dt); }
    }
    // 射击：总火力按距离从近到远分配给队伍前方的目标
    let budget = dps(st) * dt;
    const lane = o => (o.kind === 'gate' ? (st.x + w * 0.5 > o.x0 && st.x - w * 0.5 < o.x1) : Math.abs(o.x - st.x) < w + 1.3);
    const targets = st.objs.filter(o => o.z > 0.2 && o.z < RANGE && lane(o) && (o.kind === 'gate' ? o.shoot && !o.done && !(o.op === '+' && o.v >= o.cap) : o.hp > 0)).sort((a, b) => a.z - b.z);
    let firstTarget = null;
    if (st.phase === 'boss' && st.boss.z < RANGE) targets.push(st.boss);
    for (const o of targets) {
      if (budget <= 0) break;
      if (!firstTarget) firstTarget = o;
      if (o.kind === 'gate') {
        // 打门：- 门变小、÷ 门不变、+ 门变大（只接受剩余火力的一部分）
        const use = budget * 0.6; o.prog += use; budget -= use;
        while (o.prog >= o.step) { o.prog -= o.step; if (o.op === '-') { o.v--; if (o.v <= 0) { o.op = '+'; o.v = 1; st.events.push({ e: 'flip' }); } } else if (o.v < o.cap) o.v++; else { o.prog = 0; break; } }
        continue;
      }
      const take = Math.min(o.hp, budget); o.hp -= take; budget -= take;
      if (o === st.boss) { st.events.push({ e: 'bossHit', v: take }); if (o.hp <= 0) { st.phase = 'win'; st.events.push({ e: 'win' }); return; } continue; }
      if (o.hp <= 0) {
        if (o.kind === 'enemy') { st.kills += o.str; st.events.push({ e: 'kill', x: o.x, z: o.z, big: o.big }); }
        if (o.kind === 'barrel') { if (o.rew === 'weapon') { st.weapon = Math.min(WEAPONS.length - 1, st.weapon + 1); st.events.push({ e: 'weapon', w: st.weapon, x: o.x, z: o.z }); } else { st.n = Math.min(MAXN, st.n + o.v); st.peak = Math.max(st.peak, st.n); st.events.push({ e: 'troops', v: o.v, x: o.x, z: o.z }); } }
      }
    }
    st.aim = firstTarget;
    // 碰撞
    for (const o of st.objs) {
      if (o.done) continue;
      if (o.kind === 'enemy' && o.hp > 0 && o.z < 0.7) {
        if (Math.abs(o.x - st.x) < w + 0.5) { const lost = Math.min(st.n, o.str); st.n -= lost; o.hp = 0; o.done = true; st.events.push({ e: 'bite', lost, x: o.x }); }
        else if (o.z < -3) o.done = true;
      }
      if (o.kind === 'gate' && o.z <= 0) { o.done = true; const other = st.objs.find(q => q !== o && q.kind === 'gate' && Math.abs(q.z - o.z) < 0.01); if (!other || !other.used) { const inside = st.x >= o.x0 && st.x < o.x1; if (inside) { o.used = true; applyGate(st, o); } } }
      if (o.kind === 'barrel' && o.z <= 0.5) { o.done = true; if (o.hp > 0 && Math.abs(o.x - st.x) < w + 0.9) { const lost = Math.max(1, Math.round(st.n * 0.25 * st.S.tough)); st.n -= lost; st.events.push({ e: 'crash', lost }); } }
    }
    st.objs = st.objs.filter(o => o.z > -6 && !(o.kind !== 'gate' && o.hp <= 0));
    if (st.n <= 0) { st.n = 0; st.phase = 'lose'; st.events.push({ e: 'lose' }); return; }
    // 关底首领
    if (st.phase === 'run' && st.dist >= st.lv.len) { st.phase = 'boss'; st.boss.active = true; st.boss.z = RANGE + 6; st.events.push({ e: 'boss' }); }
    if (st.phase === 'boss') {
      const B = st.boss;
      if (B.z > 1.2) B.z -= B.spd * dt;
      else { B.hitT -= dt; if (B.hitT <= 0) { B.hitT = 0.55; const lost = Math.min(st.n, Math.ceil((2 + st.n * 0.07) * st.S.tough)); st.n -= lost; st.events.push({ e: 'stomp', lost }); if (st.n <= 0) { st.phase = 'lose'; st.events.push({ e: 'lose' }); } } }
    }
  }
  const reward = (st, win) => Math.round((st.kills * 0.6 + (win ? 30 + st.L * 8 : 8)) * ((st.S && st.S.coin) || 1));
  // 星级：剩下的兵越多星越高（相对整局最多人数）
  const stars = st => st.phase !== 'win' ? 0 : st.n >= st.peak * 0.6 ? 3 : st.n >= st.peak * 0.3 ? 2 : 1;

  return { stars, ROAD, RANGE, SPEED, UPG, upCost, stats, WEAPONS, makeLevel, newRun, tick, width, dps, gateValue, reward, rng };
});
