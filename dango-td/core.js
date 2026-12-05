/*
 * 团子守卫战 · 核心逻辑（无 DOM，可在 Node 里跑平衡模拟）
 * 坐标单位：格子。地图 9 列 × 13 行，格子中心为 (x+0.5, y+0.5)。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TD = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const COLS = 9, ROWS = 13, MAXLV = 5, WAVES = 30;

  /* ---------- 地图：路径拐点（敌人从第一个点走到最后一个点） ---------- */
  const MAPS = [
    { id: 0, name: '青草小径', theme: 'grass', hp: 0.88, pts: [[1, -1], [1, 2], [7, 2], [7, 5], [1, 5], [1, 8], [7, 8], [7, 11], [4, 11], [4, 13]] },
    { id: 1, name: '雪原回廊', theme: 'snow', hp: 1.02, pts: [[-1, 1], [6, 1], [6, 4], [2, 4], [2, 7], [7, 7], [7, 10], [1, 10], [1, 13]] },
    { id: 2, name: '熔岩迷城', theme: 'lava', hp: 1.36, pts: [[4, -1], [4, 1], [1, 1], [1, 11], [7, 11], [7, 4], [4, 4], [4, 8]] },
  ];
  // tr=true：横屏时把地图转置成 13 列 × 9 行（塔位编号不变，转屏不会丢塔）
  function buildMap(m, tr) {
    const path = [], seen = new Set(), segs = [];
    let total = 0;
    for (let i = 0; i < m.pts.length - 1; i++) {
      const [x0, y0] = m.pts[i], [x1, y1] = m.pts[i + 1];
      const len = Math.abs(x1 - x0) + Math.abs(y1 - y0);
      segs.push({ x0: x0 + 0.5, y0: y0 + 0.5, x1: x1 + 0.5, y1: y1 + 0.5, len, d0: total });
      total += len;
      const sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
      for (let k = 0; k <= len; k++) {
        const cx = x0 + sx * k, cy = y0 + sy * k;
        if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) continue;
        const key = cx + ',' + cy; if (!seen.has(key)) { seen.add(key); path.push([cx, cy]); }
      }
    }
    // 建塔位：贴着路（八邻域）的空格子
    const slots = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (seen.has(x + ',' + y)) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) if (seen.has((x + dx) + ',' + (y + dy))) { near = true; break; }
      if (near) slots.push({ x, y, i: slots.length });
    }
    // 每个塔位的“覆盖度”：2.6 格内有多少路径格（给机器人和提示用）
    for (const s of slots) { let c = 0; for (const [px, py] of path) if (Math.hypot(px - s.x, py - s.y) <= 2.6) c++; s.cover = c; }
    // 相邻关系
    for (const s of slots) s.nb = slots.filter(o => o !== s && Math.max(Math.abs(o.x - s.x), Math.abs(o.y - s.y)) === 1).map(o => o.i);
    if (tr) {
      for (const sg of segs) { [sg.x0, sg.y0] = [sg.y0, sg.x0]; [sg.x1, sg.y1] = [sg.y1, sg.x1]; }
      for (const c of path) { const t = c[0]; c[0] = c[1]; c[1] = t; }
      for (const sl of slots) { const t = sl.x; sl.x = sl.y; sl.y = t; }
      const set = new Set(path.map(c => c[0] + ',' + c[1]));
      return { ...m, segs, total, path, pathSet: set, slots, cols: ROWS, rows: COLS, tr: true };
    }
    return { ...m, segs, total, path, pathSet: seen, slots, cols: COLS, rows: ROWS, tr: false };
  }
  function posAt(M, d) {
    if (d <= 0) { const s = M.segs[0]; return [s.x0, s.y0]; }
    for (const s of M.segs) if (d <= s.d0 + s.len) { const k = (d - s.d0) / s.len; return [s.x0 + (s.x1 - s.x0) * k, s.y0 + (s.y1 - s.y0) * k]; }
    const s = M.segs[M.segs.length - 1]; return [s.x1, s.y1];
  }

  /* ---------- 塔 ---------- */
  const TOWERS = {
    shot: { name: '弹弓团', color: '#ff8fb0', dmg: 11, rate: 1.7, range: 2.5, desc: '射得快的单体攻击' },
    fire: { name: '火焰团', color: '#ff8a3d', dmg: 7, rate: 0.9, range: 2.2, splash: 0.95, burn: 0.5, desc: '范围伤害并点燃（持续掉血）' },
    ice: { name: '冰霜团', color: '#7fd4ff', dmg: 4, rate: 1.25, range: 2.4, slow: 0.35, desc: '减速；被冻住的敌人受到的伤害 +15%' },
    bolt: { name: '雷电团', color: '#ffd23f', dmg: 9, rate: 0.85, range: 2.4, chain: 3, desc: '连锁闪电，无视铁甲，对护盾双倍' },
    honey: { name: '蜂蜜团', color: '#c98bff', dmg: 34, rate: 0.36, range: 4.0, boss: 2, desc: '超远射程的狙击，打首领和精英伤害翻倍' },
  };
  const TYPES = Object.keys(TOWERS);
  const LV_DMG = 2.35, LV_RANGE = 0.22, LV_RATE = 1.06;

  /* ---------- 敌人 ---------- */
  const ENEMIES = {
    norm: { name: '团团怪', hp: 1, spd: 1.0, gold: 1 },
    fast: { name: '跑跑怪', hp: 0.6, spd: 1.75, gold: 1 },
    armor: { name: '铁甲怪', hp: 1.3, spd: 0.8, armor: 0.5, gold: 1.4 },
    shield: { name: '护盾怪', hp: 0.9, spd: 0.95, shield: 0.8, gold: 1.4 },
    split: { name: '分裂怪', hp: 1.1, spd: 0.95, split: 2, gold: 1.2 },
    mini: { name: '小团怪', hp: 0.32, spd: 1.35, gold: 0.4 },
    elite: { name: '精英怪', hp: 6, spd: 0.85, armor: 0.25, gold: 5, elite: 1 },
    boss: { name: '毛球大王', hp: 34, spd: 0.5, armor: 0.25, gold: 25, boss: 1, leak: 10 },
  };
  const DIFF = [
    { name: '简单', hp: 0.72, gold: 1.15, lives: 30 },
    { name: '普通', hp: 1.12, gold: 1.0, lives: 20 },
    { name: '困难', hp: 1.36, gold: 0.92, lives: 15 },
  ];
  function waveHp(w) { return 26 * Math.pow(1.158, w - 1) * (1 + Math.max(0, w - 20) * 0.03); }
  function waveDef(w) {
    const list = [];
    const n = 7 + Math.floor(w * 0.85);
    const pool = ['norm'];
    if (w >= 3) pool.push('fast');
    if (w >= 5) pool.push('armor');
    if (w >= 8) pool.push('shield');
    if (w >= 11) pool.push('split');
    // 主题波：每个类型都会有一波“特训”
    const theme = { 4: 'fast', 7: 'armor', 12: 'shield', 14: 'split', 17: 'fast', 23: 'armor', 26: 'shield' }[w];
    for (let i = 0; i < n; i++) {
      const t = theme && i % 2 === 0 ? theme : pool[(i * 7 + w * 3) % pool.length];
      list.push({ t, gap: t === 'fast' ? 0.5 : 0.8 });
    }
    if (w % 5 === 0 && w % 10 !== 0) for (let i = 0; i < Math.floor(w / 5); i++) list.push({ t: 'elite', gap: 1.2 });
    if (w % 10 === 0) { list.push({ t: 'boss', gap: 2.5 }); if (w === 30) list.push({ t: 'elite', gap: 1 }, { t: 'elite', gap: 1 }); }
    return list;
  }

  /* ---------- 祝福卡（每 5 波三选一） ---------- */
  const CARDS = [
    { id: 'dmgAll', name: '团结一心', desc: '所有塔伤害 +18%', apply: g => { g.mod.dmg *= 1.18; } },
    { id: 'rateAll', name: '加速训练', desc: '所有塔攻速 +15%', apply: g => { g.mod.rate *= 1.15; } },
    { id: 'cheap', name: '老顾客折扣', desc: '召唤费用永久 -18%', apply: g => { g.mod.cost *= 0.82; } },
    { id: 'gold', name: '招财团子', desc: '击败敌人金币 +30%', apply: g => { g.mod.gold *= 1.3; } },
    { id: 'interest', name: '存钱罐', desc: '每波利息上限 +25，利率 10%→15%', apply: g => { g.mod.intCap += 25; g.mod.intRate = 0.15; } },
    { id: 'lucky', name: '幸运召唤', desc: '召唤时 25% 机会直接是 2 级', apply: g => { g.mod.lucky += 0.25; } },
    { id: 'crit', name: '会心一击', desc: '所有攻击 12% 机会造成 2.5 倍伤害', apply: g => { g.mod.crit += 0.12; } },
    { id: 'lives', name: '团子之家', desc: '生命 +8，之后每波回复 1 点', apply: g => { g.lives += 8; g.mod.regen += 1; } },
    { id: 'range', name: '望远镜', desc: '所有塔射程 +0.5 格', apply: g => { g.mod.range += 0.5; } },
    { id: 'reso', name: '共鸣增幅', desc: '相邻共鸣效果翻倍（每种 +10% → +20%）', apply: g => { g.mod.reso *= 2; } },
    { id: 'fireUp', name: '烈焰', desc: '火焰团：溅射范围 +40%，燃烧伤害翻倍', apply: g => { g.mod.splash *= 1.4; g.mod.burn *= 2; } },
    { id: 'iceUp', name: '极寒', desc: '冰霜团：减速 35%→50%，易伤 15%→30%', apply: g => { g.mod.slow = 0.5; g.mod.vuln = 0.3; } },
    { id: 'boltUp', name: '超导', desc: '雷电团：连锁 +2 个目标，衰减更小', apply: g => { g.mod.chain += 2; g.mod.chainFall = 0.9; } },
    { id: 'honeyUp', name: '蜜糖穿甲', desc: '蜂蜜团：伤害 +60%，并使目标破甲 3 秒', apply: g => { g.mod.honey *= 1.6; g.mod.pierce = 1; } },
    { id: 'shotUp', name: '连珠弹', desc: '弹弓团：每次射两发', apply: g => { g.mod.multishot = 2; } },
  ];

  /* ---------- 随机数 ---------- */
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  /* ---------- 游戏状态 ---------- */
  function newGame(mapIdx, diff, seed, tr) {
    const M = buildMap(MAPS[mapIdx || 0], tr);
    const D = DIFF[diff == null ? 1 : diff];
    return {
      M, D, diff: diff == null ? 1 : diff, rnd: rng(seed || (Date.now() & 0xffffffff)), seed,
      wave: 0, phase: 'build', gold: 100, lives: D.lives, summons: 0, towers: new Array(M.slots.length).fill(null),
      enemies: [], queue: [], spawnT: 0, t: 0, events: [], cards: null, picked: [], eid: 1, stats: { kills: 0, leaks: 0, dmg: {} },
      mod: { dmg: 1, rate: 1, cost: 1, gold: 1, intCap: 20, intRate: 0.1, lucky: 0, crit: 0, regen: 0, range: 0, reso: 1, splash: 1, burn: 1, slow: 0.35, vuln: 0.15, chain: 0, chainFall: 0.8, honey: 1, pierce: 0, multishot: 1 },
    };
  }
  const summonCost = g => Math.round((30 + g.summons * 6) * g.mod.cost);

  function towerStats(g, slotIdx) {
    const T = g.towers[slotIdx]; if (!T) return null;
    const B = TOWERS[T.type], lv = T.lv;
    // 相邻共鸣：周围每有一种“不同类型”的塔，伤害 +10%
    const kinds = new Set();
    for (const j of g.M.slots[slotIdx].nb) { const o = g.towers[j]; if (o && o.type !== T.type) kinds.add(o.type); }
    const reso = 1 + kinds.size * 0.1 * g.mod.reso;
    let dmg = B.dmg * Math.pow(LV_DMG, lv - 1) * g.mod.dmg * reso;
    if (T.type === 'honey') dmg *= g.mod.honey;
    return {
      dmg, reso: kinds.size, rate: B.rate * Math.pow(LV_RATE, lv - 1) * g.mod.rate,
      range: B.range + LV_RANGE * (lv - 1) + g.mod.range,
      splash: B.splash ? B.splash * g.mod.splash * (1 + 0.08 * (lv - 1)) : 0,
      chain: B.chain ? B.chain + g.mod.chain + (lv >= 4 ? 1 : 0) : 0,
      slow: B.slow ? Math.min(0.7, g.mod.slow + 0.03 * (lv - 1)) : 0,
    };
  }

  /* ---------- 玩家操作 ---------- */
  function emptySlots(g) { const out = []; g.towers.forEach((t, i) => { if (!t) out.push(i); }); return out; }
  function summon(g, slotIdx) {
    const cost = summonCost(g);
    if (g.gold < cost || g.phase === 'card' || g.phase === 'win' || g.phase === 'lose') return null;
    if (slotIdx == null) { const e = emptySlots(g); if (!e.length) return null; slotIdx = e[Math.floor(g.rnd() * e.length)]; }
    if (g.towers[slotIdx]) return null;
    g.gold -= cost; g.summons++;
    const type = TYPES[Math.floor(g.rnd() * TYPES.length)];
    const lv = g.rnd() < g.mod.lucky ? 2 : 1;
    g.towers[slotIdx] = { type, lv, cd: 0, value: cost, id: g.eid++ };
    g.events.push({ e: 'summon', slot: slotIdx, type, lv });
    return slotIdx;
  }
  function canMerge(g, a, b) { const A = g.towers[a], B = g.towers[b]; return !!(A && B && a !== b && A.type === B.type && A.lv === B.lv && A.lv < MAXLV); }
  function merge(g, a, b) {
    if (!canMerge(g, a, b)) return false;
    const B = g.towers[b]; B.lv++; B.value += g.towers[a].value; g.towers[a] = null;
    g.events.push({ e: 'merge', slot: b, from: a, lv: B.lv, type: B.type }); return true;
  }
  function move(g, a, b) {
    if (a === b || !g.towers[a]) return false;
    if (canMerge(g, a, b)) return merge(g, a, b);
    const t = g.towers[b]; g.towers[b] = g.towers[a]; g.towers[a] = t; g.events.push({ e: 'move', from: a, to: b }); return true;
  }
  function sell(g, a) { const T = g.towers[a]; if (!T) return 0; const v = Math.floor(T.value * 0.5); g.gold += v; g.towers[a] = null; g.events.push({ e: 'sell', slot: a, gold: v }); return v; }
  function startWave(g) {
    if (g.phase !== 'build') return false;
    g.wave++; g.phase = 'wave'; g.queue = waveDef(g.wave); g.spawnT = 0.3; g.events.push({ e: 'wave', wave: g.wave });
    return true;
  }
  function chooseCard(g, i) {
    if (g.phase !== 'card' || !g.cards || !g.cards[i]) return false;
    const c = g.cards[i]; c.apply(g); g.picked.push(c.id); g.cards = null; g.phase = 'build'; g.events.push({ e: 'card', id: c.id }); return true;
  }

  /* ---------- 模拟 ---------- */
  function spawn(g, t, d, parentHpBase) {
    const E = ENEMIES[t];
    const base = parentHpBase || waveHp(g.wave) * g.D.hp * (g.M.hp || 1);
    const hp = base * E.hp;
    const e = { id: g.eid++, t, hp, max: hp, sh: E.shield ? hp * E.shield : 0, shMax: E.shield ? hp * E.shield : 0, d: d || 0, spd: E.spd, slowT: 0, burnT: 0, burnD: 0, pierceT: 0, x: 0, y: 0 };
    const p = posAt(g.M, e.d); e.x = p[0]; e.y = p[1];
    g.enemies.push(e); return e;
  }
  function hurt(g, e, dmg, src) {
    if (e.hp <= 0) return 0;
    const E = ENEMIES[e.t];
    if (e.slowT > 0) dmg *= 1 + g.mod.vuln;
    if (src !== 'bolt' && E.armor && !(e.pierceT > 0)) dmg *= 1 - E.armor;
    if (e.sh > 0) { const k = src === 'bolt' ? 2 : 1; const take = Math.min(e.sh, dmg * k); e.sh -= take; dmg -= take / k; if (dmg <= 0) return take; }
    e.hp -= dmg; g.stats.dmg[src] = (g.stats.dmg[src] || 0) + dmg;
    if (e.hp <= 0) kill(g, e);
    return dmg;
  }
  function kill(g, e) {
    const E = ENEMIES[e.t];
    const gold = Math.max(1, Math.round((3 + g.wave / 3) * E.gold * g.mod.gold * g.D.gold));
    g.gold += gold; g.stats.kills++;
    g.events.push({ e: 'kill', id: e.id, x: e.x, y: e.y, gold, t: e.t });
    if (E.split) for (let i = 0; i < E.split; i++) { const m = spawn(g, 'mini', Math.max(0, e.d - 0.3 * i), e.max / E.hp); m.x = e.x; m.y = e.y; }
  }
  function inRange(g, tx, ty, r) { const out = []; for (const e of g.enemies) if (e.hp > 0 && (e.x - tx) * (e.x - tx) + (e.y - ty) * (e.y - ty) <= r * r) out.push(e); return out; }

  function tick(g, dt) {
    if (g.phase !== 'wave') return;
    g.t += dt;
    // 出怪
    if (g.queue.length) { g.spawnT -= dt; if (g.spawnT <= 0) { const q = g.queue.shift(); spawn(g, q.t); g.spawnT = q.gap; if (q.t === 'boss') g.events.push({ e: 'boss' }); } }
    // 敌人移动与状态
    for (const e of g.enemies) {
      if (e.hp <= 0) continue;
      if (e.burnT > 0) { e.burnT -= dt; hurt(g, e, e.burnD * dt, 'fire'); if (e.hp <= 0) continue; }
      e.slowT -= dt; e.pierceT -= dt;
      const sp = e.spd * (e.slowT > 0 ? 1 - g.mod.slow : 1);
      e.d += sp * dt;
      const p = posAt(g.M, e.d); e.x = p[0]; e.y = p[1];
      if (e.d >= g.M.total) {
        const E = ENEMIES[e.t]; const lost = E.leak || (E.elite ? 3 : 1);
        g.lives -= lost; e.hp = 0; e.leaked = true; g.stats.leaks++; g.events.push({ e: 'leak', lost, t: e.t });
      }
    }
    // 塔攻击
    for (let i = 0; i < g.towers.length; i++) {
      const T = g.towers[i]; if (!T) continue;
      T.cd -= dt; if (T.cd > 0) continue;
      const S = towerStats(g, i), s = g.M.slots[i], tx = s.x + 0.5, ty = s.y + 0.5;
      const cands = inRange(g, tx, ty, S.range); if (!cands.length) { T.cd = 0; continue; }
      let tgt;
      if (T.type === 'honey') tgt = cands.reduce((a, b) => (ENEMIES[b.t].boss || ENEMIES[b.t].elite ? b.max * 100 : b.hp) > (ENEMIES[a.t].boss || ENEMIES[a.t].elite ? a.max * 100 : a.hp) ? b : a);
      else if (T.type === 'ice') tgt = cands.reduce((a, b) => (a.slowT > 0) === (b.slowT > 0) ? (b.d > a.d ? b : a) : (a.slowT > 0 ? b : a));
      else tgt = cands.reduce((a, b) => b.d > a.d ? b : a);
      T.cd = 1 / S.rate;
      const crit = g.rnd() < g.mod.crit ? 2.5 : 1;
      const dmg = S.dmg * crit;
      const shots = T.type === 'shot' ? g.mod.multishot : 1;
      for (let k = 0; k < shots; k++) {
        const target = k === 0 ? tgt : (cands.filter(e => e !== tgt && e.hp > 0)[0] || tgt);
        if (!target || target.hp <= 0) continue;
        g.events.push({ e: 'shot', slot: i, type: T.type, lv: T.lv, x: target.x, y: target.y, crit: crit > 1 });
        if (T.type === 'fire') {
          for (const e of inRange(g, target.x, target.y, S.splash)) { hurt(g, e, dmg, 'fire'); if (e.hp > 0) { e.burnT = 2; e.burnD = Math.max(e.burnD, S.dmg * TOWERS.fire.burn * g.mod.burn); } }
        } else if (T.type === 'bolt') {
          let cur = target, mult = 1; const hit = new Set();
          for (let c = 0; c < S.chain && cur; c++) {
            hit.add(cur); hurt(g, cur, dmg * mult, 'bolt'); mult *= g.mod.chainFall;
            let best = null, bd = 2.2;
            for (const e of g.enemies) if (e.hp > 0 && !hit.has(e)) { const d = Math.hypot(e.x - cur.x, e.y - cur.y); if (d < bd) { bd = d; best = e; } }
            if (best) g.events.push({ e: 'chain', x0: cur.x, y0: cur.y, x1: best.x, y1: best.y });
            cur = best;
          }
        } else if (T.type === 'honey') {
          const E = ENEMIES[target.t]; hurt(g, target, dmg * (E.boss || E.elite ? TOWERS.honey.boss : 1), 'honey'); if (g.mod.pierce) target.pierceT = 3;
        } else if (T.type === 'ice') {
          hurt(g, target, dmg, 'ice'); target.slowT = 1.6;
        } else hurt(g, target, dmg, 'shot');
      }
    }
    g.enemies = g.enemies.filter(e => e.hp > 0);
    if (g.lives <= 0) { g.lives = 0; g.phase = 'lose'; g.events.push({ e: 'lose' }); return; }
    // 波次结束
    if (!g.queue.length && !g.enemies.length) {
      const bonus = Math.round((15 + g.wave * 2) * g.D.gold);
      const interest = Math.min(g.mod.intCap, Math.floor(g.gold * g.mod.intRate));
      g.gold += bonus + interest; g.lives += g.mod.regen;
      g.events.push({ e: 'waveEnd', wave: g.wave, bonus, interest });
      if (g.wave >= WAVES) { g.phase = 'win'; g.events.push({ e: 'win' }); return; }
      if (g.wave % 5 === 0) {
        const pool = CARDS.filter(c => !g.picked.includes(c.id)); const opts = [];
        while (opts.length < 3 && pool.length) opts.push(pool.splice(Math.floor(g.rnd() * pool.length), 1)[0]);
        g.cards = opts; g.phase = 'card'; g.events.push({ e: 'cards' });
      } else g.phase = 'build';
    }
  }

  return { COLS, ROWS, MAXLV, WAVES, MAPS, TOWERS, TYPES, ENEMIES, DIFF, CARDS, buildMap, posAt, waveDef, waveHp, newGame, summonCost, towerStats, summon, canMerge, merge, move, sell, startWave, chooseCard, tick, emptySlots };
});
