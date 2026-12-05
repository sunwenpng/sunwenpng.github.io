/*
 * 团子消消勇者 · 核心逻辑（无 DOM，可在 Node 里跑平衡模拟）
 * 棋盘 7×7；格子 {id, c(颜色0-4, -1=石头), sp(特殊: row/col/bomb/rainbow), ob(障碍: ice/poison)}
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.M3 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const N = 7, NC = 5;

  /* ---------- 英雄 ---------- */
  const HEROES = [
    { id: 'sword', name: '剑士团', color: '#ff5a6a', role: 'atk', per: 4, need: 24, skill: '旋风斩', sdesc: '清除整整一行，并造成 40 点伤害' },
    { id: 'mage', name: '法师团', color: '#ffc531', role: 'atk', per: 3.2, need: 20, skill: '陨石术', sdesc: '炸开中间 3×3，并造成 55 点伤害' },
    { id: 'archer', name: '射手团', color: '#b072ff', role: 'atk', per: 3.6, crit: 0.25, need: 24, skill: '五连射', sdesc: '射出 5 支箭，每支 12 点，无视护盾，可暴击' },
    { id: 'knight', name: '骑士团', color: '#4ea8ff', role: 'shield', per: 2.4, need: 22, skill: '坚守', sdesc: '获得 40 护盾，敌人攻击推迟 2 回合' },
    { id: 'priest', name: '牧师团', color: '#4fd27a', role: 'heal', per: 2, need: 22, skill: '圣光', sdesc: '回复 30 生命，并清除所有石头、冰冻和毒' },
  ];
  const lvMul = lv => 1 + 0.12 * (lv - 1);
  const upCost = lv => 40 + (lv - 1) * 35;
  const MAXLV = 10;

  /* ---------- 怪物与关卡 ---------- */
  // skill: stone 变石头 / ice 冰冻 / poison 毒 / shield 自己加护盾 / heal 回血 / rage 半血后更快
  const MON = {
    slime: { name: '果冻史莱姆', hp: 150, atk: 12, cd: 3, skills: [], look: { c: '#7ad66a', acc: '' } },
    rock: { name: '石头怪', hp: 210, atk: 14, cd: 3, skills: ['stone'], look: { c: '#9a9aa8', acc: '🪨' } },
    shroom: { name: '毒蘑菇', hp: 200, atk: 11, cd: 2, skills: ['poison'], look: { c: '#d8584a', acc: '🍄' } },
    golem: { name: '大石像', hp: 620, atk: 20, cd: 3, skills: ['stone', 'shield'], boss: 1, look: { c: '#8a8070', acc: '🗿' } },
    wolf: { name: '冰狼', hp: 330, atk: 18, cd: 2, skills: ['ice'], look: { c: '#a8d8ff', acc: '🐺' } },
    snowman: { name: '雪人卫兵', hp: 420, atk: 20, cd: 3, skills: ['shield'], look: { c: '#f4f8ff', acc: '⛄' } },
    icemage: { name: '冰晶法师', hp: 440, atk: 22, cd: 3, skills: ['ice', 'heal'], look: { c: '#7fb6ff', acc: '🔮' } },
    dragon: { name: '冰霜巨龙', hp: 1100, atk: 28, cd: 3, skills: ['ice', 'rage'], boss: 1, look: { c: '#5aa0e8', acc: '🐉' } },
    imp: { name: '小恶魔', hp: 520, atk: 24, cd: 2, skills: ['poison'], look: { c: '#c0405a', acc: '😈' } },
    skel: { name: '骷髅骑士', hp: 700, atk: 34, cd: 3, skills: ['shield'], look: { c: '#e8e2d4', acc: '💀' } },
    garg: { name: '石像鬼', hp: 760, atk: 30, cd: 3, skills: ['stone', 'ice'], look: { c: '#6a6a7a', acc: '🦇' } },
    warlock: { name: '黑魔导', hp: 780, atk: 32, cd: 3, skills: ['heal', 'poison'], look: { c: '#5a3a8a', acc: '🧙' } },
    king: { name: '毛球魔王', hp: 2000, atk: 40, cd: 3, skills: ['stone', 'ice', 'poison', 'shield', 'rage'], boss: 1, look: { c: '#7a3a9a', acc: '👑' } },
  };
  const CHAPTERS = [
    { name: '团子草原', bg: ['#bff0b0', '#7fcf8a'], stages: [['slime'], ['rock'], ['slime', 'slime'], ['shroom', 'rock'], ['golem']] },
    { name: '冰雪山谷', bg: ['#e6f4ff', '#9fcbf0'], stages: [['wolf'], ['snowman', 'wolf'], ['wolf', 'shroom'], ['icemage', 'snowman'], ['dragon']] },
    { name: '魔王城', bg: ['#5a3a6a', '#2a1a3a'], stages: [['imp', 'imp'], ['skel'], ['garg', 'imp'], ['warlock', 'skel'], ['king']] },
  ];
  const STAGES = [];
  // 每关的怪物血量倍率（用平衡模拟自动调出来的，见 HPK）
  const HPK = [1.02, 0.9, 1.27, 1.39, 1.02, 1.14, 0.6, 1.02, 0.72, 1.02, 0.78, 0.72, 0.9, 0.62, 0.85];
  const ATKK = [2.6, 2.4, 3.3, 1.13, 1.94, 1.2, 2.0, 1.26, 2.2, 1.8, 0.81, 1.45, 1.58, 1.65, 1.25];
  CHAPTERS.forEach((ch, ci) => ch.stages.forEach((st, si) => STAGES.push({ ch: ci, idx: si, mons: st, id: (ci + 1) + '-' + (si + 1), boss: si === 4, hpk: HPK[ci * 5 + si], atkk: ATKK[ci * 5 + si] })));
  const stageReward = i => 30 + i * 12;
  const BASE_HP = 120;

  /* ---------- 随机 ---------- */
  function rng(seed) { let s = seed >>> 0 || 1; const f = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; f.state = () => s; f.set = v => { s = v; }; return f; }

  /* ---------- 棋盘 ---------- */
  let GID = 1;
  const gem = (c, sp) => ({ id: GID++, c, sp: sp || null, ob: null });
  function cell(b, r, c) { return r >= 0 && c >= 0 && r < N && c < N ? b[r][c] : null; }
  function newBoard(rnd) {
    for (let tries = 0; tries < 50; tries++) {
      const b = [];
      for (let r = 0; r < N; r++) { b.push([]); for (let c = 0; c < N; c++) {
        let col; do { col = Math.floor(rnd() * NC); } while ((c >= 2 && b[r][c - 1].c === col && b[r][c - 2].c === col) || (r >= 2 && b[r - 1][c].c === col && b[r - 2][c].c === col));
        b[r].push(gem(col)); } }
      if (findMoves(b).length) return b;
    }
    throw new Error('board');
  }
  const swappable = g => g && g.c >= 0 && g.ob !== 'ice';
  function matchable(g) { return g && g.c >= 0 && g.sp !== 'rainbow'; }
  // 找出所有三连（横、竖）
  function runs(b) {
    const out = [];
    for (let r = 0; r < N; r++) { let c = 0; while (c < N) { const g = b[r][c]; if (!matchable(g)) { c++; continue; } let e = c + 1; while (e < N && matchable(b[r][e]) && b[r][e].c === g.c) e++; if (e - c >= 3) out.push({ dir: 'h', r, c0: c, c1: e - 1, color: g.c, cells: Array.from({ length: e - c }, (_, k) => [r, c + k]) }); c = e; } }
    for (let c = 0; c < N; c++) { let r = 0; while (r < N) { const g = b[r][c]; if (!matchable(g)) { r++; continue; } let e = r + 1; while (e < N && matchable(b[e][c]) && b[e][c].c === g.c) e++; if (e - r >= 3) out.push({ dir: 'v', c, r0: r, r1: e - 1, color: g.c, cells: Array.from({ length: e - r }, (_, k) => [r + k, c]) }); r = e; } }
    return out;
  }
  function findMoves(b) {
    const mv = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) for (const [dr, dc] of [[0, 1], [1, 0]]) {
      const r2 = r + dr, c2 = c + dc; if (r2 >= N || c2 >= N) continue;
      const A = b[r][c], B = b[r2][c2]; if (!swappable(A) || !swappable(B)) continue;
      if (A.sp === 'rainbow' || B.sp === 'rainbow') { mv.push([r, c, r2, c2]); continue; }
      if (A.c === B.c) continue;
      b[r][c] = B; b[r2][c2] = A; const ok = runs(b).length > 0; b[r][c] = A; b[r2][c2] = B;
      if (ok) mv.push([r, c, r2, c2]);
    }
    return mv;
  }
  function snapshot(b) { return b.map(row => row.map(g => g ? { id: g.id, c: g.c, sp: g.sp, ob: g.ob } : null)); }

  // 计算一次消除：返回要清掉的格子、要生成的特殊块
  function groupRuns(rs) {
    // 共享格子的连线合并为一组（L/T 形）
    const groups = [];
    for (const r of rs) {
      let g = groups.find(G => G.color === r.color && G.runs.some(o => o.cells.some(([a, b2]) => r.cells.some(([x, y]) => x === a && y === b2))));
      if (g) g.runs.push(r); else groups.push({ color: r.color, runs: [r] });
    }
    return groups;
  }
  function explode(b, start, clear, rnd, ctx) {
    // 把特殊块触发的范围加入 clear
    const stack = [...start];
    while (stack.length) {
      const [r, c] = stack.pop(); const g = b[r][c]; if (!g || !g.sp || g.fired) continue; g.fired = true;
      const add = (rr, cc) => { const k = rr * N + cc; if (rr < 0 || cc < 0 || rr >= N || cc >= N || clear.has(k)) return; clear.add(k); stack.push([rr, cc]); };
      if (g.sp === 'row') { for (let k = 0; k < N; k++) add(r, k); ctx.fx.push({ t: 'row', r }); }
      else if (g.sp === 'col') { for (let k = 0; k < N; k++) add(k, c); ctx.fx.push({ t: 'col', c }); }
      else if (g.sp === 'bomb') { for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) add(r + dr, c + dc); ctx.fx.push({ t: 'bomb', r, c }); }
      else if (g.sp === 'rainbow') { const col = ctx.rainbowColor != null ? ctx.rainbowColor : Math.floor(rnd() * NC); for (let rr = 0; rr < N; rr++) for (let cc = 0; cc < N; cc++) if (b[rr][cc] && b[rr][cc].c === col) add(rr, cc); ctx.fx.push({ t: 'rainbow', r, c, color: col }); }
    }
  }
  // 执行清除 → 重力 → 补充，记录一步
  function applyClear(b, clear, made, rnd, ctx, mult) {
    const step = { clear: [], made: [], broke: [], mult, fx: ctx.fx.splice(0) };
    const counts = new Array(NC).fill(0);
    // 相邻的石头被震碎、冰冻解除
    const nearStone = new Set();
    for (const k of clear) { const r = Math.floor(k / N), c = k % N; for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const g = cell(b, r + dr, c + dc); if (g && g.c === -1) nearStone.add((r + dr) * N + c + dc); } }
    for (const k of nearStone) clear.add(k);
    for (const k of clear) {
      const r = Math.floor(k / N), c = k % N, g = b[r][c]; if (!g) continue;
      const keep = made.find(m => m.r === r && m.c === c);
      if (g.c === -1) step.broke.push({ r, c, id: g.id });
      else { counts[g.c]++; step.clear.push({ r, c, id: g.id, color: g.c, sp: g.sp, ob: g.ob }); }
      if (keep) { b[r][c] = gem(keep.color, keep.sp); step.made.push({ r, c, id: b[r][c].id, color: keep.color, sp: keep.sp }); }
      else b[r][c] = null;
    }
    // 重力
    for (let c = 0; c < N; c++) {
      let w = N - 1;
      for (let r = N - 1; r >= 0; r--) if (b[r][c]) { if (w !== r) { b[w][c] = b[r][c]; b[r][c] = null; } w--; }
      for (let r = w; r >= 0; r--) b[r][c] = gem(Math.floor(rnd() * NC));
    }
    step.counts = counts; step.board = snapshot(b);
    return step;
  }
  // 从当前棋盘开始连锁，直到没有可消的
  function cascade(b, rnd, swapAt, firstClear, ctx) {
    const steps = []; let mult = 1, chain = 0;
    ctx = ctx || { fx: [] };
    let pending = firstClear || null;
    for (let guard = 0; guard < 40; guard++) {
      const clear = new Set(), made = [];
      if (pending) { for (const k of pending) clear.add(k); pending = null; }
      const rs = runs(b);
      if (!rs.length && !clear.size) break;
      for (const G of groupRuns(rs)) {
        const cells = new Map(); for (const r of G.runs) for (const [x, y] of r.cells) cells.set(x * N + y, [x, y]);
        for (const k of cells.keys()) clear.add(k);
        const longest = Math.max(...G.runs.map(r => r.cells.length));
        let sp = null;
        if (longest >= 5) sp = 'rainbow';
        else if (G.runs.length >= 2) sp = 'bomb';
        else if (longest === 4) sp = G.runs[0].dir === 'h' ? 'col' : 'row';
        if (sp) {
          let at = null;
          if (swapAt) for (const p of swapAt) if (cells.has(p[0] * N + p[1])) { at = p; break; }
          if (!at) { const arr = [...cells.values()]; at = arr[Math.floor(arr.length / 2)]; }
          made.push({ r: at[0], c: at[1], color: G.color, sp });
        }
      }
      // 被消掉的特殊块会引爆
      const trig = []; for (const k of clear) { const r = Math.floor(k / N), c = k % N; if (b[r][c] && b[r][c].sp && !made.some(m => m.r === r && m.c === c && b[r][c].sp === null)) trig.push([r, c]); }
      explode(b, trig, clear, rnd, ctx);
      // 新生成特殊块的位置如果被其他爆炸覆盖，就不生成
      const step = applyClear(b, clear, made, rnd, ctx, mult);
      steps.push(step); chain++; mult = 1 + chain * 0.25; swapAt = null;
    }
    // 没有可走的步就洗牌
    if (!findMoves(b).length) { shuffle(b, rnd); steps.push({ shuffle: true, clear: [], made: [], broke: [], counts: new Array(NC).fill(0), mult: 0, fx: [], board: snapshot(b) }); }
    return steps;
  }
  function shuffle(b, rnd) {
    for (let t = 0; t < 60; t++) {
      const list = []; for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (b[r][c] && b[r][c].c >= 0 && !b[r][c].ob) list.push(b[r][c]);
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      let k = 0; for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (b[r][c] && b[r][c].c >= 0 && !b[r][c].ob) b[r][c] = list[k++];
      if (!runs(b).length && findMoves(b).length) return;
    }
    // 实在不行就重开
    const nb = newBoard(rnd); for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) b[r][c] = nb[r][c];
  }
  function trySwap(b, r1, c1, r2, c2, rnd) {
    if (Math.abs(r1 - r2) + Math.abs(c1 - c2) !== 1) return null;
    const A = b[r1][c1], B = b[r2][c2]; if (!swappable(A) || !swappable(B)) return null;
    const ctx = { fx: [] };
    if (A.sp === 'rainbow' || B.sp === 'rainbow') {
      b[r1][c1] = B; b[r2][c2] = A;
      const rb = A.sp === 'rainbow' ? [r2, c2] : [r1, c1], other = A.sp === 'rainbow' ? B : A;
      ctx.rainbowColor = other.sp === 'rainbow' ? null : other.c;
      const first = new Set([rb[0] * N + rb[1]]);
      if (other.sp === 'rainbow') { for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) first.add(r * N + c); }
      else { const os = other.sp; for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (b[r][c] && b[r][c].c === other.c) { first.add(r * N + c); if (os && !b[r][c].sp && os !== 'rainbow') b[r][c].sp = os; } }
      explode(b, [rb], first, rnd, ctx);
      return cascade(b, rnd, null, first, ctx);
    }
    b[r1][c1] = B; b[r2][c2] = A;
    if (!runs(b).length) { b[r1][c1] = A; b[r2][c2] = B; return null; }
    return cascade(b, rnd, [[r2, c2], [r1, c1]], null, ctx);
  }

  /* ---------- 战斗 ---------- */
  function newBattle(stageIdx, lvs, seed) {
    const rnd = rng(seed || 12345);
    const S = STAGES[stageIdx];
    const maxHp = Math.round(BASE_HP * (1 + 0.08 * ((lvs[3] || 1) - 1)));
    const bt = { S, stageIdx, rnd, lvs: lvs.slice(), b: newBoard(rnd), wave: 0, hp: maxHp, maxHp, shield: 0, gauge: new Array(NC).fill(0), moves: 0, over: null, log: [], mon: null };
    spawnMon(bt);
    return bt;
  }
  function spawnMon(bt) {
    const key = bt.S.mons[bt.wave], M = MON[key];
    const hp = Math.round(M.hp * (bt.S.hpk || 1));
    bt.mon = { key, name: M.name, hp, max: hp, atk: M.atk * 1.3 * (bt.S.atkk || 1), cd: M.cd, cdMax: M.cd, shield: 0, skills: M.skills.slice(), boss: !!M.boss, look: M.look, sk: 0, raged: false };
  }
  // 把消除结果转成伤害/护盾/治疗
  function applySteps(bt, steps, out) {
    const m = bt.mon;
    for (let si = 0; si < steps.length; si++) {
      const st = steps[si], o0 = out.length;
      for (let c = 0; c < NC; c++) {
        const n = st.counts[c]; if (!n) continue;
        const H = HEROES[c], k = lvMul(bt.lvs[c] || 1) * st.mult;
        bt.gauge[c] = Math.min(H.need, bt.gauge[c] + n);
        if (H.role === 'atk') { let d = n * H.per * k; let crit = false; if (H.crit && bt.rnd() < H.crit) { d *= 2; crit = true; } dealDamage(bt, d, c, crit, out); }
        else if (H.role === 'shield') { const v = Math.round(n * H.per * k); bt.shield = Math.min(bt.maxHp, bt.shield + v); out.push({ t: 'shield', v, hero: c }); }
        else if (H.role === 'heal') { const v = Math.round(n * H.per * k); const before = bt.hp; bt.hp = Math.min(bt.maxHp, bt.hp + v); out.push({ t: 'heal', v: bt.hp - before, hero: c }); }
      }
      for (let i = o0; i < out.length; i++) out[i].step = si;
    }
  }
  function dealDamage(bt, d, hero, crit, out, pierce) {
    const m = bt.mon; if (!m || m.hp <= 0) return;
    d = Math.round(d);
    let absorbed = 0;
    if (!pierce && m.shield > 0) { absorbed = Math.min(m.shield, d); m.shield -= absorbed; d -= absorbed; }
    m.hp = Math.max(0, m.hp - d);
    out.push({ t: 'dmg', v: d, absorbed, hero, crit: !!crit });
  }
  function poisonCount(b) { let n = 0; for (const row of b) for (const g of row) if (g && g.ob === 'poison') n++; return n; }
  // 敌人回合
  function enemyTurn(bt, out) {
    const m = bt.mon; if (!m || m.hp <= 0) return;
    // 毒：每回合按毒块数量掉血
    const pc = poisonCount(bt.b);
    if (pc) { const v = pc * 2; hurtPlayer(bt, v, out, 'poison'); }
    m.cd--;
    if (m.cd > 0) return;
    // 攻击
    hurtPlayer(bt, Math.round(m.atk), out, 'atk');
    out.push({ t: 'attack', v: Math.round(m.atk) });
    // 护盾挡过一次后剩一半；怪物越打越凶（+8%），战斗不会无限拖下去
    bt.shield = Math.floor(bt.shield / 2);
    m.atk *= 1.08;
    // 技能（轮流）
    const sks = m.skills.filter(s => s !== 'rage');
    if (sks.length) { const s = sks[m.sk++ % sks.length]; castMonSkill(bt, s, out); }
    if (m.skills.includes('rage') && !m.raged && m.hp < m.max * 0.5) { m.raged = true; m.cdMax = Math.max(2, m.cdMax - 1); out.push({ t: 'rage' }); }
    m.cd = m.cdMax;
  }
  function hurtPlayer(bt, v, out, kind) {
    let absorbed = 0; if (bt.shield > 0) { absorbed = Math.min(bt.shield, v); bt.shield -= absorbed; v -= absorbed; }
    bt.hp = Math.max(0, bt.hp - v); out.push({ t: 'hurt', v, absorbed, kind });
  }
  function randomCells(bt, n, filter) {
    const list = []; for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { const g = bt.b[r][c]; if (g && filter(g)) list.push([r, c]); }
    const out = []; while (out.length < n && list.length) out.push(list.splice(Math.floor(bt.rnd() * list.length), 1)[0]); return out;
  }
  function castMonSkill(bt, s, out) {
    const m = bt.mon, cells = [];
    if (s === 'stone') { for (const [r, c] of randomCells(bt, bt.S.ch + 2, g => g.c >= 0 && !g.sp && !g.ob)) { bt.b[r][c] = { id: GID++, c: -1, sp: null, ob: null }; cells.push([r, c]); } }
    else if (s === 'ice') { for (const [r, c] of randomCells(bt, 3 + bt.S.ch, g => g.c >= 0 && !g.ob)) { bt.b[r][c].ob = 'ice'; cells.push([r, c]); } }
    else if (s === 'poison') { for (const [r, c] of randomCells(bt, 3, g => g.c >= 0 && !g.ob)) { bt.b[r][c].ob = 'poison'; cells.push([r, c]); } }
    else if (s === 'shield') { m.shield += Math.round(m.max * 0.12); }
    else if (s === 'heal') { const v = Math.round(m.max * 0.1); m.hp = Math.min(m.max, m.hp + v); }
    out.push({ t: 'mskill', s, cells });
    if (!findMoves(bt.b).length) { shuffle(bt.b, bt.rnd); out.push({ t: 'shuffle' }); }
  }
  function checkOver(bt, out) {
    if (bt.mon.hp <= 0) {
      out.push({ t: 'kill', name: bt.mon.name });
      bt.wave++;
      if (bt.wave >= bt.S.mons.length) { bt.over = 'win'; out.push({ t: 'win' }); return; }
      spawnMon(bt); bt.hp = Math.min(bt.maxHp, bt.hp + Math.round(bt.maxHp * 0.15)); out.push({ t: 'next', name: bt.mon.name });
    }
    if (bt.hp <= 0) { bt.over = 'lose'; out.push({ t: 'lose' }); }
  }
  function playerMove(bt, r1, c1, r2, c2) {
    if (bt.over) return null;
    const steps = trySwap(bt.b, r1, c1, r2, c2, bt.rnd);
    if (!steps) return null;
    bt.moves++;
    const out = [];
    applySteps(bt, steps, out); checkOver(bt, out);
    const enemy = [];
    if (!bt.over && out.every(o => o.t !== 'next')) { enemyTurn(bt, enemy); checkOver(bt, enemy); }
    return { steps, out, enemy };
  }
  function canCast(bt, h) { return !bt.over && bt.gauge[h] >= HEROES[h].need; }
  function castSkill(bt, h) {
    if (!canCast(bt, h)) return null;
    bt.gauge[h] = 0;
    const out = [], k = lvMul(bt.lvs[h] || 1), ctx = { fx: [] };
    let steps = [];
    if (h === 0) { // 旋风斩：清一行（选石头/障碍最多的一行，否则中间）
      let best = 3, bs = -1; for (let r = 0; r < N; r++) { let s = 0; for (const g of bt.b[r]) if (g && (g.c < 0 || g.ob)) s++; if (s > bs) { bs = s; best = r; } }
      const first = new Set(); for (let c = 0; c < N; c++) first.add(best * N + c); ctx.fx.push({ t: 'row', r: best });
      dealDamage(bt, 40 * k, 0, false, out); steps = cascade(bt.b, bt.rnd, null, first, ctx);
    } else if (h === 1) {
      const first = new Set(); for (let r = 2; r <= 4; r++) for (let c = 2; c <= 4; c++) first.add(r * N + c); ctx.fx.push({ t: 'bomb', r: 3, c: 3 });
      dealDamage(bt, 55 * k, 1, false, out); steps = cascade(bt.b, bt.rnd, null, first, ctx);
    } else if (h === 2) {
      for (let i = 0; i < 5; i++) { const crit = bt.rnd() < HEROES[2].crit; dealDamage(bt, 12 * k * (crit ? 2 : 1), 2, crit, out, true); }
    } else if (h === 3) {
      bt.shield = Math.min(bt.maxHp, bt.shield + Math.round(40 * k)); bt.mon.cd += 2; out.push({ t: 'shield', v: Math.round(40 * k), hero: 3 }, { t: 'delay' });
    } else if (h === 4) {
      const before = bt.hp; bt.hp = Math.min(bt.maxHp, bt.hp + Math.round(30 * k)); out.push({ t: 'heal', v: bt.hp - before, hero: 4 });
      const first = new Set(); for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { const g = bt.b[r][c]; if (g && g.c === -1) first.add(r * N + c); else if (g && g.ob) g.ob = null; }
      if (first.size) steps = cascade(bt.b, bt.rnd, null, first, ctx);
    }
    applySteps(bt, steps, out); checkOver(bt, out);
    return { steps, out, skill: h };
  }
  function stars(bt) { if (bt.over !== 'win') return 0; const k = bt.hp / bt.maxHp; return k >= 0.6 ? 3 : k >= 0.3 ? 2 : 1; }

  return { HPK, ATKK, N, NC, HEROES, MON, CHAPTERS, STAGES, MAXLV, lvMul, upCost, stageReward, rng, newBoard, findMoves, runs, trySwap, newBattle, playerMove, castSkill, canCast, stars, snapshot, poisonCount };
});
