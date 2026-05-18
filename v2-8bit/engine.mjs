// VOID LANCE v2 — 80s/90s 8-bit. Pure deterministic simulation.
// No DOM, no canvas, no Math.random, no Date. Seeded mulberry32, fixed timestep.
// Single source of truth for gameplay. The browser shell and the headless
// playtest both drive THIS module through the same real-control input object.

export const DT = 1 / 60;
export const WORLD = { W: 320, H: 200 };

// Player play band (snappy, arcade — no inertia).
const PX_MIN = 16, PX_MAX = 150, PY_MIN = 14, PY_MAX = 186;
const PLAYER = {
  maxHp: 100, speed: 142, fireCd: 0.13, bulletDmg: 3, bulletSpd: 380,
  w: 13, h: 9, hbw: 9, hbh: 6, invulnHit: 0.55, invulnSpawn: 0.9, lives: 2
};

// 6 distinct enemy archetypes (PRD §1.3 / §3). Each: different flight,
// different toughness, different threat, distinct multi-colour pixel sprite.
export const ARCHETYPES = ['drone', 'weaver', 'arc', 'tank', 'darter', 'gunner'];
const ESPEC = {
  drone:  { hp: 2, w: 11, h: 9,  spd: 156, contact: 12, score: 100 },
  weaver: { hp: 3, w: 12, h: 10, spd: 112, contact: 12, score: 150 },
  arc:    { hp: 3, w: 13, h: 11, spd: 132, contact: 14, score: 170 },
  tank:   { hp: 9, w: 24, h: 20, spd: 56,  contact: 22, score: 400 },
  darter: { hp: 1, w: 7,  h: 7,  spd: 236, contact: 10, score: 120 },
  gunner: { hp: 3, w: 14, h: 12, spd: 70,  contact: 13, score: 220, fireEvery: 1.55 }
};

// 5 distinct bosses, 5 distinct silhouettes, 5 distinct weapon systems.
// Monotonic (PRD §1.4): bossHP strictly increasing AND attackRate strictly
// increasing, attackRate = bulletsPerCycle / fireInterval.
export const BOSSES = [
  { id: 'SENTINEL',    pattern: 'aimed-spread',  hp: 70,  fireInterval: 1.40, bulletsPerCycle: 3,  w: 34, h: 40, bspd: 150, contact: 20 },
  { id: 'WARDEN',      pattern: 'radial-burst',  hp: 105, fireInterval: 1.55, bulletsPerCycle: 12, w: 40, h: 40, bspd: 124, contact: 20 },
  { id: 'HIVEMIND',    pattern: 'spiral',        hp: 150, fireInterval: 0.22, bulletsPerCycle: 2,  w: 38, h: 38, bspd: 178, contact: 20 },
  { id: 'DREADNOUGHT', pattern: 'spread-stream', hp: 200, fireInterval: 1.00, bulletsPerCycle: 10, w: 46, h: 46, bspd: 150, contact: 22 },
  { id: 'ANNIHILATOR', pattern: 'ring-aimed',    hp: 260, fireInterval: 1.10, bulletsPerCycle: 16, w: 44, h: 44, bspd: 156, contact: 24 }
];
export function bossAttackRate(k) { const b = BOSSES[k - 1]; return b.bulletsPerCycle / b.fireInterval; }

// Per-sector wave tuning. Difficulty escalates sector→sector. Later sectors:
// shorter spawn interval, bigger waves, deadlier mix, more striker (lane-aimed)
// pressure so a passive ship is punished.
const SECTORS = [
  { wave: 14.0, spawn: 1.15, batch: [1, 2], striker: 0.05, mix: { drone: 5, weaver: 3, arc: 2, darter: 2, gunner: 1, tank: 0 } },
  { wave: 15.5, spawn: 0.98, batch: [1, 2], striker: 0.12, mix: { drone: 4, weaver: 3, arc: 3, darter: 3, gunner: 2, tank: 1 } },
  { wave: 17.0, spawn: 0.66, batch: [2, 3], striker: 0.30, mix: { drone: 3, weaver: 3, arc: 3, darter: 5, gunner: 6, tank: 1 } },
  { wave: 18.5, spawn: 0.56, batch: [2, 4], striker: 0.42, mix: { drone: 3, weaver: 3, arc: 4, darter: 6, gunner: 7, tank: 3 } },
  { wave: 20.0, spawn: 0.44, batch: [3, 5], striker: 0.54, mix: { drone: 3, weaver: 4, arc: 4, darter: 7, gunner: 9, tank: 4 } }
];

const E_BULLET_DMG = 11, BOSS_BULLET_DMG = 13;

// ---- deterministic PRNG (mulberry32) -------------------------------------
function rnd(g) {
  let a = (g.rs + 0x6D2B79F5) | 0; g.rs = a;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function rrange(g, lo, hi) { return lo + (hi - lo) * rnd(g); }
function pick(g, arr) { return arr[(rnd(g) * arr.length) | 0]; }

function aabb(ax, ay, aw, ah, bx, by, bw, bh) {
  return Math.abs(ax - bx) * 2 < (aw + bw) && Math.abs(ay - by) * 2 < (ah + bh);
}

function emit(g, t, x, y) { g.events.push({ t, x: x | 0, y: y | 0 }); }

function spawnParticles(g, x, y, n, hue, spd) {
  for (let i = 0; i < n; i++) {
    const a = rrange(g, 0, Math.PI * 2), s = rrange(g, spd * 0.3, spd);
    g.particles.push({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      life: rrange(g, 0.25, 0.62), age: 0, hue
    });
  }
}

// ---- construction --------------------------------------------------------
export function createGame(seed, opts = {}) {
  const startSector = Math.max(1, Math.min(5, opts.startSector || 1));
  const g = {
    seed: seed >>> 0, rs: (seed >>> 0) ^ 0x9E3779B9,
    tick: 0, time: 0,
    state: opts.startSector ? 'play' : 'title',
    prevState: 'play',
    sector: startSector,
    scrollX: 0, sectorStartTick: 0,
    paused: false, muted: false,
    score: 0, lives: PLAYER.lives,
    pPrev: { pause: false, mute: false, enter: false },
    player: {
      x: 40, y: WORLD.H / 2, hp: PLAYER.maxHp, maxHp: PLAYER.maxHp,
      invuln: 0, cd: 0, alive: true, moving: false
    },
    enemies: [], pbullets: [], ebullets: [], particles: [], events: [],
    boss: null, spawnT: 0, waveOver: false, bossDead: false,
    bossSpawned: false, sectorClearT: 0,
    stats: { hits: 0, nearmiss: 0, minHull: PLAYER.maxHp, enemyTypes: {}, bossInfo: [] }
  };
  if (opts.startSector) beginWave(g);
  return g;
}

function beginWave(g) {
  g.state = 'play';
  g.sectorStartTick = g.tick;
  g.waveOver = false; g.bossSpawned = false; g.boss = null; g.bossDead = false;
  g.enemies.length = 0; g.ebullets.length = 0; g.pbullets.length = 0;
  g.spawnT = 0.6;
  g.player.x = 40; g.player.y = WORLD.H / 2;
  g.player.hp = g.player.maxHp; g.player.invuln = PLAYER.invulnSpawn;
  g.stats.minHull = g.player.hp;
}

// ---- spawning ------------------------------------------------------------
function spawnEnemy(g, type, lockY) {
  const s = ESPEC[type];
  const y = lockY != null ? lockY : rrange(g, 24, WORLD.H - 24);
  const e = {
    type, x: WORLD.W + s.w, y, hp: s.hp, w: s.w, h: s.h,
    spd: s.spd, contact: s.contact, score: s.score,
    t: 0, baseY: y, phase: rrange(g, 0, Math.PI * 2),
    fireCd: type === 'gunner' ? rrange(g, 0.4, s.fireEvery) : 0,
    diveY: 0, dived: false
  };
  if (type === 'arc') e.diveY = rrange(g, 30, WORLD.H - 30);
  g.enemies.push(e);
  g.stats.enemyTypes[type] = (g.stats.enemyTypes[type] || 0) + 1;
}

function doSpawn(g) {
  const cfg = SECTORS[g.sector - 1];
  const types = [];
  for (const k in cfg.mix) for (let i = 0; i < cfg.mix[k]; i++) types.push(k);
  const n = (cfg.batch[0] + Math.floor(rnd(g) * (cfg.batch[1] - cfg.batch[0] + 1))) | 0;
  const striker = rnd(g) < cfg.striker;
  for (let i = 0; i < n; i++) {
    const type = pick(g, types);
    // Striker waves lock onto the player's current lane to punish passivity.
    const lockY = striker ? g.player.y + rrange(g, -10, 10) : null;
    spawnEnemy(g, type, lockY);
  }
  g.spawnT = cfg.spawn * rrange(g, 0.85, 1.15);
}

function spawnBoss(g) {
  const b = BOSSES[g.sector - 1];
  g.boss = {
    id: b.id, pattern: b.pattern, x: WORLD.W + 40, y: WORLD.H / 2,
    hp: b.hp, maxHp: b.hp, w: b.w, h: b.h, bspd: b.bspd, contact: b.contact,
    fireInterval: b.fireInterval, bpc: b.bulletsPerCycle,
    cd: 1.0, ang: 0, t: 0, entering: true, hitFlash: 0
  };
  g.bossSpawned = true; g.state = 'boss';
  if (!g.stats.bossInfo[g.sector - 1])
    g.stats.bossInfo[g.sector - 1] = { id: b.id, pattern: b.pattern, hp: b.hp, rate: b.bulletsPerCycle / b.fireInterval };
  emit(g, 'sfx:warning', g.player.x, g.player.y);
}

// ---- enemy AI ------------------------------------------------------------
function updateEnemies(g) {
  const p = g.player;
  for (let i = g.enemies.length - 1; i >= 0; i--) {
    const e = g.enemies[i];
    e.t += DT;
    switch (e.type) {
      case 'drone':
        e.x -= e.spd * DT; break;
      case 'weaver':
        e.x -= e.spd * DT;
        e.y = e.baseY + Math.sin(e.t * 4.2 + e.phase) * 34; break;
      case 'arc':
        e.x -= e.spd * DT;
        if (!e.dived && e.x < WORLD.W * 0.7) { e.dived = true; }
        if (e.dived) e.y += Math.sign(e.diveY - e.y) * Math.min(Math.abs(e.diveY - e.y), e.spd * 0.9 * DT);
        break;
      case 'tank':
        e.x -= e.spd * DT;
        e.y = e.baseY + Math.sin(e.t * 1.4 + e.phase) * 10; break;
      case 'darter':
        e.x -= e.spd * DT;
        e.y += Math.sin(e.t * 13 + e.phase) * 2.4; break;
      case 'gunner':
        e.x -= e.spd * DT;
        e.y = e.baseY + Math.sin(e.t * 1.8 + e.phase) * 16;
        e.fireCd -= DT;
        if (e.fireCd <= 0 && e.x < WORLD.W - 8 && e.x > 30) {
          e.fireCd = ESPEC.gunner.fireEvery;
          const dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy) || 1;
          g.ebullets.push({ x: e.x, y: e.y, vx: dx / d * 168, vy: dy / d * 168, dmg: E_BULLET_DMG, r: 3, boss: false });
          emit(g, 'sfx:efire', e.x, e.y);
        }
        break;
    }
    e.y = Math.max(8, Math.min(WORLD.H - 8, e.y));
    if (e.x < -e.w - 4) g.enemies.splice(i, 1);
  }
}

// ---- boss AI -------------------------------------------------------------
function updateBoss(g) {
  const b = g.boss, p = g.player;
  b.t += DT;
  if (b.hitFlash > 0) b.hitFlash -= DT;
  const holdX = WORLD.W - 54;
  if (b.entering) {
    b.x -= 64 * DT;
    if (b.x <= holdX) { b.x = holdX; b.entering = false; }
  } else {
    b.x = holdX + Math.sin(b.t * 0.8) * 6;
    b.y = WORLD.H / 2 + Math.sin(b.t * 0.95) * 52;
  }
  if (b.entering) return;
  b.cd -= DT;
  if (b.cd > 0) return;
  b.cd = b.fireInterval;
  const fire = (ang, spd) => g.ebullets.push({
    x: b.x, y: b.y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
    dmg: BOSS_BULLET_DMG, r: 3, boss: true
  });
  const aim = Math.atan2(p.y - b.y, p.x - b.x);
  switch (b.pattern) {
    case 'aimed-spread':
      for (let i = -1; i <= 1; i++) fire(aim + i * 0.22, b.bspd);
      break;
    case 'radial-burst':
      for (let i = 0; i < 12; i++) fire((i / 12) * Math.PI * 2 + b.t * 0.5, b.bspd);
      break;
    case 'spiral':
      b.ang += 0.42;
      fire(b.ang, b.bspd);
      fire(b.ang + Math.PI, b.bspd);
      break;
    case 'spread-stream':
      for (let i = -2; i <= 2; i++) fire(aim + i * 0.16, b.bspd);
      for (let i = -2; i <= 2; i++) fire(Math.PI + i * 0.05, b.bspd * 1.05);
      break;
    case 'ring-aimed':
      for (let i = 0; i < 11; i++) fire((i / 11) * Math.PI * 2 + b.t * 0.35, b.bspd * 0.92);
      for (let i = -2; i <= 2; i++) fire(aim + i * 0.13, b.bspd * 1.12); // includes dead-centre
      break;
  }
  emit(g, 'sfx:bossfire', b.x, b.y);
}

// ---- player damage -------------------------------------------------------
function hurtPlayer(g, dmg) {
  const p = g.player;
  if (p.invuln > 0) return false;
  p.hp -= dmg;
  p.invuln = PLAYER.invulnHit;
  g.stats.hits++;
  emit(g, 'sfx:hurt', p.x, p.y);
  spawnParticles(g, p.x, p.y, 10, 'hurt', 150);
  if (p.hp <= 0) {
    p.hp = 0;
    g.lives--;
    spawnParticles(g, p.x, p.y, 28, 'hurt', 230);
    emit(g, 'sfx:pdeath', p.x, p.y);
    if (g.lives < 0) { g.state = 'defeat'; }
    else {
      p.hp = p.maxHp; p.invuln = PLAYER.invulnSpawn;
      p.x = 40; p.y = WORLD.H / 2;
    }
  }
  return true;
}

// ---- main fixed-step -----------------------------------------------------
export function step(g, input) {
  const inp = input || {};
  // edge-triggered controls
  const pauseEdge = !!inp.pause && !g.pPrev.pause;
  const muteEdge = !!inp.mute && !g.pPrev.mute;
  const enterEdge = !!inp.enter && !g.pPrev.enter;
  g.pPrev.pause = !!inp.pause; g.pPrev.mute = !!inp.mute; g.pPrev.enter = !!inp.enter;

  if (muteEdge) { g.muted = !g.muted; emit(g, 'sfx:ui', 0, 0); }

  if (g.state === 'title') {
    g.tick++; g.time += DT;
    if (enterEdge) { g.sector = 1; beginWave(g); emit(g, 'sfx:ui', 0, 0); }
    return g;
  }
  if (g.state === 'victory' || g.state === 'defeat') {
    g.tick++; g.time += DT;
    if (enterEdge) { Object.assign(g, freshFrom(g)); }
    return g;
  }

  if (pauseEdge) {
    if (g.state === 'pause') { g.state = g.prevState; emit(g, 'sfx:ui', 0, 0); }
    else { g.prevState = g.state; g.state = 'pause'; emit(g, 'sfx:ui', 0, 0); }
  }
  if (g.state === 'pause') { g.tick++; return g; }

  g.events.length = 0;
  g.tick++; g.time += DT;
  g.scrollX += 60 * DT; // strictly monotonic — never gated by kills

  const p = g.player;
  if (p.invuln > 0) p.invuln -= DT;

  // ---- player movement (snappy, no inertia) ----
  let mx = 0, my = 0;
  if (inp.left) mx -= 1; if (inp.right) mx += 1;
  if (inp.up) my -= 1; if (inp.down) my += 1;
  p.moving = (mx !== 0 || my !== 0);
  p.x = Math.max(PX_MIN, Math.min(PX_MAX, p.x + mx * PLAYER.speed * DT));
  p.y = Math.max(PY_MIN, Math.min(PY_MAX, p.y + my * PLAYER.speed * DT));

  // ---- player fire ----
  if (p.cd > 0) p.cd -= DT;
  if (inp.fire && p.cd <= 0) {
    p.cd = PLAYER.fireCd;
    g.pbullets.push({ x: p.x + 8, y: p.y, vx: PLAYER.bulletSpd, vy: 0, dmg: PLAYER.bulletDmg });
    emit(g, 'sfx:shot', p.x + 8, p.y);
  }

  // ---- wave / boss phase progression (time/scroll based) ----
  const cfg = SECTORS[g.sector - 1];
  if (!g.waveOver) {
    g.spawnT -= DT;
    if (g.spawnT <= 0) doSpawn(g);
    if ((g.tick - g.sectorStartTick) * DT >= cfg.wave) g.waveOver = true;
  } else if (!g.bossSpawned && g.enemies.length === 0) {
    spawnBoss(g);
  } else if (!g.bossSpawned) {
    // let stragglers clear; no new spawns
  }

  updateEnemies(g);
  if (g.boss) updateBoss(g);

  // ---- player bullets ----
  for (let i = g.pbullets.length - 1; i >= 0; i--) {
    const b = g.pbullets[i];
    b.x += b.vx * DT;
    if (b.x > WORLD.W + 8) { g.pbullets.splice(i, 1); continue; }
    let hit = false;
    for (let j = g.enemies.length - 1; j >= 0; j--) {
      const e = g.enemies[j];
      if (aabb(b.x, b.y, 6, 3, e.x, e.y, e.w, e.h)) {
        e.hp -= b.dmg; hit = true;
        spawnParticles(g, b.x, b.y, 3, 'spark', 90);
        if (e.hp <= 0) {
          g.score += e.score;
          spawnParticles(g, e.x, e.y, 14, 'boom', 180);
          emit(g, 'sfx:boom', e.x, e.y);
          g.enemies.splice(j, 1);
        }
        break;
      }
    }
    if (!hit && g.boss && !g.boss.entering && !g.bossDead &&
        aabb(b.x, b.y, 6, 3, g.boss.x, g.boss.y, g.boss.w, g.boss.h)) {
      g.boss.hp -= b.dmg; g.boss.hitFlash = 0.06; hit = true;
      spawnParticles(g, b.x, b.y, 3, 'spark', 110);
      emit(g, 'sfx:bosshit', b.x, b.y);
      if (g.boss.hp <= 0) g.bossDead = true; // resolved after loops
    }
    if (hit) g.pbullets.splice(i, 1);
  }

  // ---- enemy bullets ----
  for (let i = g.ebullets.length - 1; i >= 0; i--) {
    const b = g.ebullets[i];
    b.x += b.vx * DT; b.y += b.vy * DT;
    if (b.x < -8 || b.x > WORLD.W + 8 || b.y < -8 || b.y > WORLD.H + 8) {
      g.ebullets.splice(i, 1); continue;
    }
    const dx = Math.abs(b.x - p.x), dy = Math.abs(b.y - p.y);
    if (dx < 14 && dy < 12 && !(dx * 2 < (PLAYER.hbw + b.r * 2) && dy * 2 < (PLAYER.hbh + b.r * 2)))
      g.stats.nearmiss++;
    if (aabb(b.x, b.y, b.r * 2, b.r * 2, p.x, p.y, PLAYER.hbw, PLAYER.hbh)) {
      if (hurtPlayer(g, b.dmg)) { g.ebullets.splice(i, 1); }
      else g.ebullets.splice(i, 1);
    }
  }

  // ---- contact damage ----
  for (let j = g.enemies.length - 1; j >= 0; j--) {
    const e = g.enemies[j];
    if (aabb(e.x, e.y, e.w, e.h, p.x, p.y, PLAYER.hbw, PLAYER.hbh)) {
      hurtPlayer(g, e.contact);
      e.hp -= 2;
      spawnParticles(g, e.x, e.y, 6, 'boom', 140);
      if (e.hp <= 0) { g.score += e.score; emit(g, 'sfx:boom', e.x, e.y); g.enemies.splice(j, 1); }
    }
  }
  if (g.boss && !g.boss.entering &&
      aabb(g.boss.x, g.boss.y, g.boss.w * 0.8, g.boss.h * 0.8, p.x, p.y, PLAYER.hbw, PLAYER.hbh))
    hurtPlayer(g, g.boss.contact);

  // ---- particles (deterministic; presentation only, no sim feedback) ----
  for (let i = g.particles.length - 1; i >= 0; i--) {
    const pt = g.particles[i];
    pt.age += DT; pt.x += pt.vx * DT; pt.y += pt.vy * DT;
    pt.vx *= 0.92; pt.vy *= 0.92;
    if (pt.age >= pt.life) g.particles.splice(i, 1);
  }

  // Resolve boss death once, after all entity iteration (no mid-loop resets).
  if (g.bossDead && g.boss) { g.bossDead = false; onBossDead(g); }

  if (g.player.hp < g.stats.minHull) g.stats.minHull = g.player.hp;
  return g;
}

function onBossDead(g) {
  const b = g.boss;
  g.score += 2000 + g.sector * 500;
  spawnParticles(g, b.x, b.y, 60, 'boom', 260);
  spawnParticles(g, b.x, b.y, 40, 'spark', 180);
  emit(g, 'sfx:bossdeath', b.x, b.y);
  emit(g, 'sfx:sectorclear', b.x, b.y);
  g.boss = null;
  if (g.sector >= 5) { g.state = 'victory'; }
  else { g.sector++; beginWave(g); }
}

function freshFrom(g) {
  return createGame(g.seed);
}

// Expose immutable monotonic table for invariant checks.
export function bossTable() {
  return BOSSES.map((b, i) => ({
    k: i + 1, id: b.id, pattern: b.pattern, hp: b.hp,
    attackRate: b.bulletsPerCycle / b.fireInterval
  }));
}
