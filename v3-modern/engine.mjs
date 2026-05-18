// VOID LANCE — v3 modern. Pure deterministic simulation.
// No DOM, no canvas, no Math.random, no Date. Seeded PRNG, fixed timestep.
// Single source of truth for gameplay. Presentation (render/audio) reads
// state + g.events; it never feeds back into the simulation.

export const W = 960;
export const H = 540;
export const DT = 1 / 60;

// Play band: the ship moves on both axes inside this rectangle.
export const BAND = { x0: 40, x1: 560, y0: 44, y1: H - 44 };

// ---- seeded PRNG (mulberry32) -------------------------------------------
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- tuning -------------------------------------------------------------
const PLAYER = {
  maxHp: 100,
  speed: 318,        // vertical px/s
  speedX: 286,       // fore/aft px/s
  r: 13,
  fireCd: 0.135,     // s between shots
  bulletSpeed: 690,
  bulletDmgEnemy: 1,
  bulletDmgBoss: 5,
  invuln: 0.85,      // s after a hit
  lives: 3,
};

// Enemy archetypes — distinct flight + toughness + threat (PRD §1.3).
export const ENEMY_TYPES = [
  'drone', 'weaver', 'arc', 'tank', 'darter', 'gunner', 'striker',
];
const ARCH = {
  drone:   { hp: 2, r: 14, speed: 232, contact: 10, score: 100 },
  weaver:  { hp: 3, r: 15, speed: 168, contact: 11, score: 150 },
  arc:     { hp: 3, r: 16, speed: 205, contact: 12, score: 175 },
  tank:    { hp: 9, r: 30, speed: 88,  contact: 18, score: 400 },
  darter:  { hp: 1, r: 9,  speed: 360, contact: 7,  score: 120 },
  gunner:  { hp: 3, r: 17, speed: 96,  contact: 12, score: 220, eBulletDmg: 10, eBulletSpeed: 262 },
  striker: { hp: 8, r: 16, speed: 250, contact: 20, score: 240 },
};

// Five bosses — distinct silhouette + distinct weapon; HP AND attack-rate
// (bulletsPerCycle / fireInterval) strictly increasing (PRD §1.4).
export const BOSS_DEFS = [
  // bpc = actual bullets fired per cycle (honest); attackRate = bpc / fi.
  // nova = an unavoidable expanding shockwave (sectors 3-5): small escalating
  // chip damage you must tank — genuine late-game jeopardy, fair & readable.
  { id: 'SENTINEL',    sil: 'arrow',    pattern: 'aimed-spread', hp: 60,  bpc: 3,  fi: 1.10, bspd: 224, nova: 0,  novaEvery: 0 },
  { id: 'WARDEN',      sil: 'ring',     pattern: 'radial-360',   hp: 95,  bpc: 12, fi: 1.35, bspd: 196, nova: 0,  novaEvery: 0 },
  { id: 'HIVE_MIND',   sil: 'orb',      pattern: 'spiral',       hp: 140, bpc: 10, fi: 0.80, bspd: 195, nova: 6, novaEvery: 3.6 },
  { id: 'DREADNOUGHT', sil: 'fortress', pattern: 'aimed-stream', hp: 200, bpc: 14, fi: 0.95, bspd: 226, nova: 4, novaEvery: 4.2 },
  { id: 'ANNIHILATOR', sil: 'starcore', pattern: 'radial-aimed', hp: 280, bpc: 22, fi: 0.80, bspd: 216, nova: 6, novaEvery: 5.0 },
];
export function bossAttackRate(d) { return d.bpc / d.fi; }

// Per-sector pacing. Difficulty climbs: sectors 1–3 survivable even by a
// stationary ship; 4–5 lethal to a non-dodger (PRD §1.5).
const SECT = [
  null,
  { len: 1180, spawnEvery: 52, gunners: 1, aimMul: 1.00, bossBulletMul: 1.00, waveSet: 0 },
  { len: 1240, spawnEvery: 46, gunners: 1, aimMul: 1.05, bossBulletMul: 1.00, waveSet: 1 },
  { len: 1320, spawnEvery: 48, gunners: 2, aimMul: 1.06, bossBulletMul: 1.04, waveSet: 2 },
  { len: 1420, spawnEvery: 30, gunners: 3, aimMul: 1.20, bossBulletMul: 1.02, waveSet: 3 },
  { len: 1420, spawnEvery: 54, gunners: 4, aimMul: 1.12, bossBulletMul: 1.00, waveSet: 4 },
];

// Wave templates cycled through within a sector. Each entry is a list of
// {type, dy} spawned together at the right edge.
const WAVES = [
  [ // set 0 (sector 1) — gentle, mostly body-contact
    [['drone', -120], ['drone', -60], ['drone', 0]],
    [['weaver', 40]],
    [['darter', -80], ['darter', 80]],
    [['arc', -140]],
  ],
  [ // set 1
    [['drone', -90], ['drone', -30], ['drone', 30], ['drone', 90]],
    [['weaver', -60], ['weaver', 60]],
    [['tank', 0]],
    [['darter', -110], ['darter', -40], ['darter', 30]],
  ],
  [ // set 2 (sector 3) — body-contact pressure, NO aimed fire (naive-fair);
    // skilled jeopardy here comes from the boss nova
    [['drone', -90], ['weaver', 0], ['drone', 90]],
    [['arc', -120], ['arc', 120]],
    [['weaver', -50], ['darter', 30], ['darter', -30]],
    [['tank', -50], ['drone', 60]],
  ],
  [ // set 3 (sector 4) — relentless lane strikers (punishes passivity)
    [['striker', 0], ['striker', 0], ['gunner', -90], ['gunner', 90]],
    [['striker', 0], ['arc', -120], ['arc', 120]],
    [['striker', 0], ['tank', -40], ['darter', 110]],
    [['striker', 0], ['striker', 0], ['weaver', -70], ['weaver', 70]],
  ],
  [ // set 4 — heavy: strikers, gunner walls, tanks
    [['striker', 0], ['gunner', -110], ['gunner', -40], ['gunner', 60]],
    [['tank', -60], ['tank', 70], ['darter', 0]],
    [['striker', 0], ['arc', -120], ['arc', 0], ['arc', 120]],
    [['gunner', -90], ['gunner', 0], ['gunner', 90], ['striker', 0]],
  ],
];

// ---- helpers ------------------------------------------------------------
function rnd(g) { return g._rng(); }
function rrange(g, a, b) { return a + (b - a) * g._rng(); }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function pushEvent(g, e) { g.events.push(e); }

function spawnParticles(g, x, y, n, opt) {
  opt = opt || {};
  const spd = opt.spd || 150;
  const kind = opt.kind || 'spark';
  const color = opt.color || '#9fd8ff';
  const life = opt.life || 0.5;
  for (let i = 0; i < n; i++) {
    const a = rrange(g, 0, Math.PI * 2);
    const s = rrange(g, spd * 0.25, spd);
    g.particles.push({
      x, y,
      vx: Math.cos(a) * s + (opt.vx || 0),
      vy: Math.sin(a) * s + (opt.vy || 0),
      life: rrange(g, life * 0.6, life),
      maxLife: life,
      kind, color,
      r: opt.r || rrange(g, 1.4, 3.2),
    });
  }
}

function explode(g, x, y, big) {
  const n = big ? 46 : 20;
  spawnParticles(g, x, y, n, {
    spd: big ? 360 : 220, life: big ? 0.95 : 0.55,
    kind: 'fire', color: big ? '#ffd27a' : '#ffae5c', r: big ? 3.4 : 2.4,
  });
  spawnParticles(g, x, y, big ? 22 : 10, {
    spd: big ? 280 : 170, life: big ? 0.8 : 0.45,
    kind: 'debris', color: '#8fa0b8', r: big ? 2.8 : 2.0,
  });
  g.particles.push({ x, y, life: big ? 0.5 : 0.32, maxLife: big ? 0.5 : 0.32,
    kind: 'shock', color: big ? '#fff2c8' : '#bfe4ff', r: big ? 10 : 6, ring: true });
  pushEvent(g, { type: big ? 'bigExplosion' : 'explosion', x, y });
  g.shake = Math.max(g.shake, big ? 16 : 6);
  if (big) g.flash = Math.max(g.flash, 0.7);
}

// ---- spawning -----------------------------------------------------------
function makeEnemy(g, type, y) {
  const a = ARCH[type];
  const e = {
    type, x: W + 30 + rrange(g, 0, 24), y: clamp(y, BAND.y0 + 8, BAND.y1 - 8),
    vx: -a.speed, vy: 0, hp: a.hp, maxHp: a.hp, r: a.r,
    contact: a.contact, score: a.score,
    t: 0, phase: rrange(g, 0, Math.PI * 2), baseY: 0, fireCd: rrange(g, 0.4, 1.1),
    dead: false,
  };
  e.baseY = e.y;
  if (type === 'striker') e.baseY = g.player.y; // locks onto the player's lane
  return e;
}

function spawnWave(g) {
  const s = SECT[g.sector];
  const set = WAVES[s.waveSet];
  const grp = set[g._waveIdx % set.length];
  g._waveIdx++;
  const cy = (BAND.y0 + BAND.y1) / 2;
  for (const [type, dy] of grp) {
    g.enemies.push(makeEnemy(g, type, cy + dy + rrange(g, -14, 14)));
    g._typesSeen[type] = true;
  }
}

function spawnBoss(g) {
  const d = BOSS_DEFS[g.sector - 1];
  const mul = SECT[g.sector].bossBulletMul;
  g.boss = {
    id: d.id, sil: d.sil, pattern: d.pattern,
    x: W + 120, y: H / 2, tx: W - 168,
    hp: d.hp, maxHp: d.hp, r: 46,
    bpc: d.bpc, fi: d.fi, bspd: d.bspd * mul,
    novaDmg: d.nova, novaEvery: d.novaEvery, novaCd: (d.novaEvery || 0) + 1.0,
    nova: null,
    fireCd: 1.4, cycle: 0, spin: 0, t: 0,
    bob: rrange(g, 0, Math.PI * 2), entered: false, dead: false,
  };
  g.bossLog[g.sector - 1] = { id: d.id, pattern: d.pattern, hp: d.hp,
    rate: bossAttackRate(d) };
  pushEvent(g, { type: 'warning', sector: g.sector });
  pushEvent(g, { type: 'bossIntro', id: d.id });
}

// ---- enemy fire ---------------------------------------------------------
function eShoot(g, x, y, ang, spd, dmg) {
  g.eBullets.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
    r: 5, dmg });
  pushEvent(g, { type: 'eShoot', x, y });
}

function updateEnemy(g, e) {
  e.t += DT;
  const a = ARCH[e.type];
  switch (e.type) {
    case 'drone':
      e.x += e.vx * DT; break;
    case 'weaver':
      e.x += e.vx * DT;
      e.y = e.baseY + Math.sin(e.t * 3.0 + e.phase) * 64; break;
    case 'arc':
      e.x += e.vx * DT;
      e.y = e.baseY + Math.sin(e.t * 1.5 + e.phase) * 150 * Math.min(1, e.t * 0.9);
      break;
    case 'tank':
      e.x += e.vx * DT;
      e.y += Math.sin(e.t * 0.8) * 14 * DT * 60; break;
    case 'darter':
      e.x += e.vx * DT;
      e.y = e.baseY + Math.sin(e.t * 9 + e.phase) * 30
        + Math.sin(e.t * 2.3) * 70; break;
    case 'gunner': {
      e.x += e.vx * DT * (e.x > W - 220 ? 1 : 0.18);
      e.y += Math.sin(e.t * 1.1 + e.phase) * 22 * DT * 60;
      e.fireCd -= DT;
      if (e.x < W - 60 && e.fireCd <= 0) {
        const s = SECT[g.sector];
        e.fireCd = 1.35 / s.aimMul;
        const ang = Math.atan2(g.player.y - e.y, g.player.x - e.x);
        eShoot(g, e.x - e.r, e.y, ang, a.eBulletSpeed * s.bossBulletMul, a.eBulletDmg);
      }
      break;
    }
    case 'striker':
      // homing ram: steers toward the player's lane (punishes a non-dodger;
      // a ship that leaves the lane outruns the limited turn rate)
      e.x += e.vx * DT * 1.18;
      e.y += clamp(g.player.y - e.y, -266, 266) * DT; break;
  }
  if (e.x < -50) e.dead = true;
}

// ---- boss fire ----------------------------------------------------------
function bossFire(g, b) {
  const p = g.player;
  const aim = Math.atan2(p.y - b.y, p.x - b.x);
  b.cycle++;
  switch (b.pattern) {
    case 'aimed-spread': {
      const n = b.bpc, spread = 0.42;
      for (let i = 0; i < n; i++) {
        const a = aim + (i - (n - 1) / 2) * (spread / Math.max(1, n - 1)) * 2;
        eShoot(g, b.x, b.y, a, b.bspd, 13);
      }
      break;
    }
    case 'radial-360': {
      const n = b.bpc;
      b.spin += 0.21;
      for (let i = 0; i < n; i++) {
        const a = b.spin + (i / n) * Math.PI * 2;
        eShoot(g, b.x, b.y, a, b.bspd, 12);
      }
      break;
    }
    case 'spiral': {
      // rotating arms (sparse at range) + a converging aimed accent so an
      // engaging pilot can't thread it forever (sector-3 jeopardy)
      // pure rotating spiral (fans out at range — fair to a non-dodger);
      // sector-3 skilled jeopardy comes from the unavoidable nova
      const nr = b.bpc;
      b.spin += 0.52;
      for (let i = 0; i < nr; i++) {
        const a = b.spin + (i / nr) * Math.PI * 2;
        eShoot(g, b.x, b.y, a, b.bspd, 12);
      }
      break;
    }
    case 'aimed-stream': {
      const n = b.bpc - 3, spread = 0.5;
      for (let i = 0; i < n; i++) {
        const a = aim + (i - (n - 1) / 2) * (spread / Math.max(1, n - 1)) * 2;
        eShoot(g, b.x, b.y, a, b.bspd, 8);
      }
      // straight horizontal stream toward the player's lane
      eShoot(g, b.x, b.y, Math.PI, b.bspd * 1.30, 9);
      eShoot(g, b.x, b.y - 16, Math.PI, b.bspd * 1.30, 9);
      eShoot(g, b.x, b.y + 16, Math.PI, b.bspd * 1.30, 9);
      break;
    }
    case 'radial-aimed': {
      const n = b.bpc - 4;
      b.spin += 0.17;
      for (let i = 0; i < n; i++) {
        const a = b.spin + (i / n) * Math.PI * 2;
        eShoot(g, b.x, b.y, a, b.bspd * 0.92, 9);
      }
      for (let i = 0; i < 4; i++) {
        const a = aim + (i - 1.5) * 0.17;
        eShoot(g, b.x, b.y, a, b.bspd * 1.0, 9);
      }
      break;
    }
  }
  pushEvent(g, { type: 'bossShoot', id: b.id });
}

function updateBoss(g, b) {
  b.t += DT;
  if (!b.entered) {
    b.x += (b.tx - b.x) * Math.min(1, DT * 2.4);
    if (b.x <= b.tx + 2) { b.x = b.tx; b.entered = true; }
  }
  b.bob += DT;
  b.y = H / 2 + Math.sin(b.bob * 1.1) * 132;
  if (b.entered) {
    b.fireCd -= DT;
    if (b.fireCd <= 0) { b.fireCd = b.fi; bossFire(g, b); }
    // unavoidable expanding shockwave (nova) — must be tanked
    if (b.novaDmg > 0) {
      if (!b.nova) {
        b.novaCd -= DT;
        if (b.novaCd <= 0) {
          b.novaCd = b.novaEvery;
          b.nova = { r: b.r, hit: false };
          pushEvent(g, { type: 'novaStart', x: b.x, y: b.y });
          g.particles.push({ x: b.x, y: b.y, life: 0.9, maxLife: 0.9,
            kind: 'shock', color: '#ff8a5c', r: b.r, ring: true });
        }
      } else {
        b.nova.r += 560 * DT;
        const p = g.player;
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (!b.nova.hit && b.nova.r >= d) {
          b.nova.hit = true;
          hitPlayer(g, b.novaDmg, p.x, p.y);
          pushEvent(g, { type: 'novaHit' });
        }
        if (b.nova.r > 1200) b.nova = null;
      }
    }
  }
}

// ---- damage / collisions ------------------------------------------------
function hitPlayer(g, dmg, sx, sy) {
  const p = g.player;
  if (p.invuln > 0 || !p.alive) return;
  p.hp -= dmg;
  p.invuln = PLAYER.invuln;
  g.shake = Math.max(g.shake, 9);
  g.flash = Math.max(g.flash, 0.32);
  g.vignette = 1;
  g.stats.hits++;
  spawnParticles(g, sx, sy, 14, { spd: 240, life: 0.5, kind: 'fire',
    color: '#ff6b6b', r: 2.6 });
  pushEvent(g, { type: 'playerHurt', x: p.x, y: p.y });
  if (p.hp <= 0) {
    p.hp = 0; p.alive = false;
    explode(g, p.x, p.y, true);
    p.lives--;
    pushEvent(g, { type: 'playerDown' });
    if (p.lives > 0) {
      p.respawn = 1.4;
    } else {
      g.state = 'defeat';
      g._statesSeen.defeat = true;
      pushEvent(g, { type: 'gameOver' });
    }
  }
}

function circHit(ax, ay, ar, bx, by, br) {
  const dx = ax - bx, dy = ay - by, rr = ar + br;
  return dx * dx + dy * dy <= rr * rr;
}

// ---- input edge ---------------------------------------------------------
function edge(g, input, key) {
  const now = !!input[key];
  const was = !!g._prevInput[key];
  return now && !was;
}

// ---- main step ----------------------------------------------------------
export function step(g, input) {
  input = input || {};
  g.t++;
  g.time += DT;
  g.events.length = 0;

  // global toggles available in most states
  if (edge(g, input, 'mute')) { g.muted = !g.muted; pushEvent(g, { type: 'ui' }); }

  if (g.state === 'title') {
    g._statesSeen.title = true;
    g.titleT += DT;
    if (edge(g, input, 'enter')) {
      startRun(g);
    }
    g._prevInput = { ...input };
    g._tickChecksum(g);
    return;
  }

  if (g.state === 'victory' || g.state === 'defeat') {
    g._statesSeen[g.state] = true;
    g.endT += DT;
    // particles keep animating on the end screens
    updateParticles(g);
    if (edge(g, input, 'enter')) {
      resetToTitle(g);
    }
    g._prevInput = { ...input };
    g._tickChecksum(g);
    return;
  }

  // pause toggle (P/Esc) — works from play or boss
  if (g.state === 'play' || g.state === 'boss') {
    if (edge(g, input, 'pause')) {
      g._paused = !g._paused;
      g.state = g._paused ? 'pause' : g._underState;
      if (g._paused) { g._statesSeen.pause = true; pushEvent(g, { type: 'ui' }); }
      g._prevInput = { ...input };
      g._tickChecksum(g);
      return;
    }
  } else if (g.state === 'pause') {
    g._statesSeen.pause = true;
    if (edge(g, input, 'pause') || edge(g, input, 'enter')) {
      g._paused = false;
      g.state = g._underState;
    }
    g._prevInput = { ...input };
    g._tickChecksum(g);
    return;
  }

  // ---- live simulation (play / boss) ----
  g._statesSeen[g.state] = true;
  g.scroll += g.scrollSpeed * DT; // strictly monotonic — never gated by kills

  const p = g.player;

  // respawn handling
  if (!p.alive) {
    if (p.respawn > 0) {
      p.respawn -= DT;
      updateParticles(g);
      updateBullets(g);
      if (p.respawn <= 0) {
        p.alive = true; p.hp = p.maxHp; p.invuln = 2.0;
        p.x = BAND.x0 + 90; p.y = H / 2; p.vx = p.vy = 0;
        pushEvent(g, { type: 'respawn' });
      }
    }
    g._prevInput = { ...input };
    g._tickChecksum(g);
    return;
  }

  // movement (both axes), clamped to the play band
  let mx = 0, my = 0;
  if (input.up) my -= 1;
  if (input.down) my += 1;
  if (input.left) mx -= 1;
  if (input.right) mx += 1;
  p.vy = my * PLAYER.speed;
  p.vx = mx * PLAYER.speedX;
  p.x = clamp(p.x + p.vx * DT, BAND.x0, BAND.x1);
  p.y = clamp(p.y + p.vy * DT, BAND.y0, BAND.y1);
  g.thrust = (mx !== 0 || my !== 0) ? 1 : 0.18;
  if (mx !== 0 || my !== 0) {
    spawnParticles(g, p.x - 16, p.y, 1, { spd: 36, life: 0.28, kind: 'thrust',
      color: '#7fd6ff', vx: -120, r: 2.0 });
  }

  // fire
  if (p.invuln > 0) p.invuln -= DT;
  p.fireCd -= DT;
  if (input.fire && p.fireCd <= 0) {
    p.fireCd = PLAYER.fireCd;
    g.pBullets.push({ x: p.x + 18, y: p.y - 4, vx: PLAYER.bulletSpeed, vy: 0, r: 4 });
    g.pBullets.push({ x: p.x + 18, y: p.y + 4, vx: PLAYER.bulletSpeed, vy: 0, r: 4 });
    pushEvent(g, { type: 'pShoot', x: p.x + 18, y: p.y });
    spawnParticles(g, p.x + 22, p.y, 2, { spd: 60, life: 0.16, kind: 'muzzle',
      color: '#bff3ff', vx: 220, r: 1.8 });
  }

  // ---- spawning / sector progress ----
  if (g.state === 'play') {
    g.sectorScroll += g.scrollSpeed * DT;
    g._spawnT -= 1;
    if (g._spawnT <= 0) {
      g._spawnT = SECT[g.sector].spawnEvery;
      spawnWave(g);
    }
    if (g.sectorScroll >= SECT[g.sector].len) {
      g.state = 'boss';
      g._underState = 'boss';
      g._statesSeen.boss = true;
      spawnBoss(g);
    }
  } else {
    g._underState = 'boss';
  }

  // ---- update entities ----
  for (const e of g.enemies) if (!e.dead) updateEnemy(g, e);
  if (g.boss && !g.boss.dead) updateBoss(g, g.boss);
  updateBullets(g);
  updateParticles(g);

  // ---- collisions ----
  // player bullets vs enemies
  for (const bl of g.pBullets) {
    if (bl.dead) continue;
    for (const e of g.enemies) {
      if (e.dead) continue;
      if (circHit(bl.x, bl.y, bl.r, e.x, e.y, e.r)) {
        bl.dead = true;
        e.hp -= PLAYER.bulletDmgEnemy;
        spawnParticles(g, bl.x, e.y, 5, { spd: 150, life: 0.28,
          kind: 'spark', color: '#cfe9ff', r: 1.8 });
        pushEvent(g, { type: 'enemyHit', x: bl.x, y: e.y });
        if (e.hp <= 0) {
          e.dead = true;
          g.score += e.score;
          g.kills++;
          explode(g, e.x, e.y, e.type === 'tank');
        }
        break;
      }
    }
    // player bullets vs boss
    const b = g.boss;
    if (!bl.dead && b && !b.dead && b.entered &&
        circHit(bl.x, bl.y, bl.r, b.x, b.y, b.r)) {
      bl.dead = true;
      b.hp -= PLAYER.bulletDmgBoss;
      spawnParticles(g, bl.x, bl.y, 6, { spd: 180, life: 0.3,
        kind: 'spark', color: '#ffd9a0', r: 2.0 });
      pushEvent(g, { type: 'bossHit', x: bl.x, y: bl.y, hp: b.hp });
      if (b.hp <= 0) {
        b.hp = 0; b.dead = true;
        bossDefeated(g);
      }
    }
  }

  // enemy bullets vs player
  for (const bl of g.eBullets) {
    if (bl.dead) continue;
    if (circHit(bl.x, bl.y, bl.r, p.x, p.y, PLAYER.r)) {
      bl.dead = true;
      hitPlayer(g, bl.dmg, bl.x, bl.y);
    } else {
      const dx = bl.x - p.x, dy = bl.y - p.y;
      if (dx * dx + dy * dy < 34 * 34) g.stats.nearmiss++;
    }
  }

  // enemy bodies vs player
  for (const e of g.enemies) {
    if (e.dead) continue;
    if (circHit(e.x, e.y, e.r, p.x, p.y, PLAYER.r)) {
      hitPlayer(g, e.contact, (e.x + p.x) / 2, (e.y + p.y) / 2);
      e.hp -= 2;
      if (e.hp <= 0 && !e.dead) {
        e.dead = true; g.score += e.score; g.kills++;
        explode(g, e.x, e.y, e.type === 'tank');
      }
    }
  }

  // boss body vs player
  const b = g.boss;
  if (b && !b.dead && b.entered &&
      circHit(b.x, b.y, b.r, p.x, p.y, PLAYER.r)) {
    hitPlayer(g, 16, (b.x + p.x) / 2, (b.y + p.y) / 2);
  }

  // hull% tracking for jeopardy metric
  const hp = Math.max(0, p.hp) / p.maxHp * 100;
  if (hp < g.stats.minHullPct) g.stats.minHullPct = hp;

  // cull
  g.enemies = g.enemies.filter((e) => !e.dead);
  g.pBullets = g.pBullets.filter((b2) => !b2.dead && b2.x < W + 40 && b2.x > -40
    && b2.y > -40 && b2.y < H + 40);
  g.eBullets = g.eBullets.filter((b2) => !b2.dead && b2.x > -40 && b2.x < W + 40
    && b2.y > -40 && b2.y < H + 40);
  if (g.particles.length > 1400) g.particles.splice(0, g.particles.length - 1400);

  // decay presentation values (deterministic; read by shell)
  g.shake = Math.max(0, g.shake - 38 * DT);
  g.flash = Math.max(0, g.flash - 2.3 * DT);
  g.vignette = Math.max(0, g.vignette - 1.6 * DT);

  g._prevInput = { ...input };
  g._tickChecksum(g);
}

function updateBullets(g) {
  for (const bl of g.pBullets) { bl.x += bl.vx * DT; bl.y += bl.vy * DT; }
  for (const bl of g.eBullets) { bl.x += bl.vx * DT; bl.y += bl.vy * DT; }
}

function updateParticles(g) {
  for (const pt of g.particles) {
    pt.life -= DT;
    if (pt.ring) { pt.r += 220 * DT; continue; }
    pt.x += (pt.vx || 0) * DT;
    pt.y += (pt.vy || 0) * DT;
    if (pt.vx) pt.vx *= 0.96;
    if (pt.vy) pt.vy *= 0.96;
  }
  g.particles = g.particles.filter((pt) => pt.life > 0);
}

function bossDefeated(g) {
  const b = g.boss;
  // freeze the just-completed sector's stats before any reset (harness reads)
  g.lastSector = {
    k: g.sector,
    hits: g.stats.hits,
    nearmiss: g.stats.nearmiss,
    minHullPct: g.stats.minHullPct,
    steps: g.t - g._sectorStartTick,
  };
  explode(g, b.x, b.y, true);
  explode(g, b.x - 30, b.y + 20, true);
  explode(g, b.x + 26, b.y - 18, true);
  g.score += 2500 + g.sector * 500;
  g.shake = 24; g.flash = 1;
  pushEvent(g, { type: 'bossDeath', id: b.id, sector: g.sector });
  pushEvent(g, { type: 'sectorClear', sector: g.sector });
  g.eBullets = [];
  if (g.sector >= 5) {
    g.state = 'victory';
    g._statesSeen.victory = true;
    pushEvent(g, { type: 'victory' });
  } else {
    g.sector++;
    g.boss = null;
    g.enemies = [];
    g.state = 'play';
    g._underState = 'play';
    g.sectorScroll = 0;
    g.sectorLen = SECT[g.sector].len;
    g._sectorStartTick = g.t;
    g._spawnT = 30;
    g._waveIdx = 0;
    g.stats = freshStats(g.stats);
    pushEvent(g, { type: 'sectorStart', sector: g.sector });
  }
}

function freshStats(prev) {
  return { hits: 0, nearmiss: 0, minHullPct: 100, steps: 0 };
}

// ---- lifecycle ----------------------------------------------------------
function startRun(g) {
  g.state = 'play';
  g._underState = 'play';
  g._statesSeen.play = true;
  g.sector = 1;
  g.scroll = 0;
  g.sectorScroll = 0;
  g.sectorLen = SECT[1].len;
  g._sectorStartTick = g.t;
  g._spawnT = 40;
  g._waveIdx = 0;
  g.score = 0;
  g.kills = 0;
  g.enemies = [];
  g.pBullets = [];
  g.eBullets = [];
  g.particles = [];
  g.boss = null;
  g.stats = freshStats();
  const p = g.player;
  p.x = BAND.x0 + 90; p.y = H / 2; p.vx = p.vy = 0;
  p.hp = p.maxHp; p.invuln = 1.2; p.alive = true; p.lives = PLAYER.lives;
  p.fireCd = 0; p.respawn = 0;
  pushEvent(g, { type: 'launch' });
  pushEvent(g, { type: 'sectorStart', sector: 1 });
}

function resetToTitle(g) {
  g.state = 'title';
  g.titleT = 0;
  g.enemies = [];
  g.pBullets = [];
  g.eBullets = [];
  g.boss = null;
}

// ---- factory ------------------------------------------------------------
export function createGame(seed) {
  const g = {
    seed: seed >>> 0,
    state: 'title',
    t: 0, time: 0, titleT: 0, endT: 0,
    sector: 1, scroll: 0, sectorScroll: 0, sectorLen: SECT[1].len,
    scrollSpeed: 60,
    score: 0, kills: 0,
    enemies: [], pBullets: [], eBullets: [], particles: [], boss: null,
    events: [],
    shake: 0, flash: 0, vignette: 0, thrust: 0.18,
    muted: false,
    bossLog: [null, null, null, null, null],
    player: {
      x: BAND.x0 + 90, y: H / 2, vx: 0, vy: 0,
      hp: PLAYER.maxHp, maxHp: PLAYER.maxHp, invuln: 0,
      alive: true, lives: PLAYER.lives, fireCd: 0, respawn: 0, r: PLAYER.r,
    },
    stats: freshStats(),
    lastSector: null,
    _sectorStartTick: 0,
    _rng: mulberry32(seed >>> 0),
    _prevInput: {},
    _waveIdx: 0,
    _spawnT: 40,
    _paused: false,
    _underState: 'play',
    _typesSeen: {},
    _statesSeen: {
      title: true, play: false, pause: false, boss: false,
      victory: false, defeat: false,
    },
    _cs: 2166136261 >>> 0,
  };
  g._tickChecksum = (gg) => {
    let h = gg._cs >>> 0;
    const fold = (v) => {
      v = (v | 0);
      h ^= v;
      h = Math.imul(h, 16777619) >>> 0;
    };
    fold(gg.t);
    fold(Math.round(gg.player.x * 16));
    fold(Math.round(gg.player.y * 16));
    fold(Math.round(gg.player.hp * 8));
    fold(gg.player.lives);
    fold(gg.sector);
    fold(Math.round(gg.scroll));
    fold(gg.enemies.length);
    fold(gg.pBullets.length);
    fold(gg.eBullets.length);
    fold(gg.particles.length);
    fold(gg.boss ? Math.round(gg.boss.hp * 8) : -1);
    fold(gg.boss ? Math.round(gg.boss.x * 8) : -1);
    fold(gg.score);
    fold(gg.kills);
    let ex = 0;
    for (const e of gg.enemies) ex = (ex + Math.round(e.x) + Math.round(e.y) * 7) | 0;
    fold(ex);
    gg._cs = h >>> 0;
  };
  return g;
}

export function checksum(g) { return g._cs >>> 0; }

// expose archetype / boss tables for assertions
export function enemyArchetypeCount() { return ENEMY_TYPES.length; }
