// VOID LANCE — Version 1 (70s vector / oscilloscope)
// Pure deterministic simulation. No DOM, no canvas, no Math.random, no Date.
// Seeded PRNG (mulberry32), fixed timestep. Single source of truth.

export const W = 960;
export const H = 540;
export const DT = 1 / 60;

// ---------------------------------------------------------------------------
// Deterministic PRNG (mulberry32)
// ---------------------------------------------------------------------------
function rng(g) {
  let t = (g._rng = (g._rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function rrange(g, a, b) { return a + (b - a) * rng(g); }

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------
export const TUNE = {
  scrollSpeed: 150,
  playMinX: 60, playMaxX: 520, playMinY: 50, playMaxY: 490,
  accel: 2100, maxSpeed: 360, damping: 7.5,
  playerR: 12, maxHp: 100, invulnF: 45, fireCd: 5,
  pbSpeed: 760, pbDmg: 3,
  dmgBullet: 8, dmgBossBullet: 8, dmgContact: 14, dmgTankRam: 22, dmgBossRam: 34,
};

// Enemy archetypes: distinct flight + toughness + threat.
export const ENEMY = {
  drone:  { r: 11, hp: 4,  speed: 230, dmg: TUNE.dmgContact },
  weaver: { r: 13, hp: 6,  speed: 165, dmg: TUNE.dmgContact },
  arc:    { r: 13, hp: 6,  speed: 205, dmg: 14 * 1 },
  tank:   { r: 26, hp: 30, speed: 95,  dmg: TUNE.dmgTankRam },
  darter: { r: 8,  hp: 2,  speed: 330, dmg: 10 },
  gunner: { r: 14, hp: 7,  speed: 120, dmg: TUNE.dmgContact, fireCd: 78, bSpeed: 250 },
};
export const ENEMY_TYPES = ['drone', 'weaver', 'arc', 'tank', 'darter', 'gunner'];

// Five distinct bosses. Monotonic: HP up AND attackRate up.
// attackRate = bulletsPerCycle / fireInterval.
export const BOSSES = [
  { id: 'SENTINEL',    pattern: 'aimed-spread',  hp: 70,  bulletsPerCycle: 3,  fireInterval: 72, bSpeed: 175, r: 34 },
  { id: 'WARDEN',      pattern: 'radial-burst',  hp: 110, bulletsPerCycle: 12, fireInterval: 96, bSpeed: 165, r: 36 },
  { id: 'HIVE-MIND',   pattern: 'rotating-spiral', hp: 170, bulletsPerCycle: 6, fireInterval: 34, bSpeed: 205, r: 32 },
  { id: 'DREADNOUGHT', pattern: 'spread-stream', hp: 240, bulletsPerCycle: 7,  fireInterval: 33, bSpeed: 205, r: 40 },
  { id: 'ANNIHILATOR', pattern: 'radial-aimed',  hp: 285, bulletsPerCycle: 13, fireInterval: 40, bSpeed: 215, r: 38 },
];
export function bossAttackRate(k) {
  const b = BOSSES[k - 1];
  return b.bulletsPerCycle / b.fireInterval;
}

// ---------------------------------------------------------------------------
// Sector / wave script (deterministic, scroll/time based — never kill-gated)
// ---------------------------------------------------------------------------
function sectorPreFrames(k) { return 540 + k * 96; }            // scroll/time before boss
function sectorRoster(k) {
  return [
    ['drone', 'drone', 'weaver'],
    ['drone', 'weaver', 'arc', 'gunner'],
    ['weaver', 'arc', 'gunner', 'tank'],
    ['drone', 'darter', 'arc', 'gunner', 'tank'],
    ['darter', 'weaver', 'arc', 'gunner', 'tank', 'drone'],
  ][k - 1];
}
function waveGap(k) { return 86 - k * 7; }                       // denser later

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------
export function createGame(seed = 1, opts = {}) {
  const g = {
    seed: seed >>> 0,
    _rng: (seed >>> 0) || 1,
    state: 'title',
    resumeState: 'play',
    frame: 0,
    sector: opts.startSector || 1,
    startSector: opts.startSector || 1,
    sectorFrame: 0,
    scrollX: 0,
    dist: 0,
    score: 0,
    lives: 1,
    player: null,
    enemies: [],
    pbullets: [],
    ebullets: [],
    boss: null,
    bossSpawned: false,
    sectorClears: 0,
    events: [],
    input: { up: 0, down: 0, left: 0, right: 0, fire: 0, pause: 0, mute: 0, confirm: 0 },
    _prevInput: { pause: 0, mute: 0, confirm: 0 },
    muted: 0,
    enemyTypesSeen: {},
    bossLog: [],
    stats: { hits: 0, nearmiss: 0, shotsHitEnemies: 0, playerDamaged: 0, minHullPct: 100 },
    over: false,
  };
  return g;
}

function newPlayer() {
  return {
    x: 200, y: H / 2, vx: 0, vy: 0,
    hp: TUNE.maxHp, maxHp: TUNE.maxHp,
    invuln: 60, fireCd: 0, alive: true,
  };
}

export function setInput(g, partial) {
  for (const k in partial) g.input[k] = partial[k] ? 1 : 0;
}

function emit(g, type, x, y, size) { g.events.push({ type, x: x | 0, y: y | 0, size: size || 1, f: g.frame }); }

function startSector(g, k) {
  g.sector = k;
  g.sectorFrame = 0;
  g.scrollX = 0;
  g.enemies.length = 0;
  g.pbullets.length = 0;
  g.ebullets.length = 0;
  g.boss = null;
  g.bossSpawned = false;
  if (g.player) { g.player.hp = g.player.maxHp; g.player.invuln = 60; }
  g.state = 'play';
  emit(g, 'sectorstart', W / 2, 60, k);
}

function startGame(g) {
  g.player = newPlayer();
  g.score = 0;
  g.lives = 1;
  g.sectorClears = 0;
  startSector(g, g.startSector);
}

// ---------------------------------------------------------------------------
// Spawning
// ---------------------------------------------------------------------------
function spawnEnemy(g, type, y, extra) {
  const e = ENEMY[type];
  const en = {
    type, x: W + 36, y,
    vx: -e.speed, vy: 0,
    hp: e.hp, maxHp: e.hp, r: e.r,
    t: 0, fireCd: e.fireCd || 0, alive: true,
    phase: rrange(g, 0, Math.PI * 2), amp: rrange(g, 28, 62),
    baseY: y, striker: extra && extra.striker ? 1 : 0,
  };
  g.enemies.push(en);
  g.enemyTypesSeen[type] = 1;
}

function doWaves(g) {
  if (g.state !== 'play') return;
  const k = g.sector;
  const pre = sectorPreFrames(k);
  const gap = waveGap(k);
  const f = g.sectorFrame;
  if (f < 60 || f > pre - 50) return;
  if ((f - 60) % gap !== 0) return;
  const w = ((f - 60) / gap) | 0;
  const roster = sectorRoster(k);
  const size = 1 + ((k / 2) | 0) + (w % 2);
  const striker = (w % 4) === 3;
  for (let i = 0; i < size; i++) {
    let type = roster[(w + i) % roster.length];
    let y;
    if (striker && i === 0) {
      type = 'drone';
      y = g.player ? g.player.y : H / 2;
      spawnEnemy(g, type, y, { striker: 1 });
    } else {
      y = 80 + ((w * 53 + i * 121) % (H - 160));
      spawnEnemy(g, type, y);
    }
  }
}

function spawnBoss(g) {
  const k = g.sector;
  const def = BOSSES[k - 1];
  g.boss = {
    k, id: def.id, pattern: def.pattern,
    x: W + 80, y: H / 2, ty: H / 2,
    hp: def.hp, maxHp: def.hp, r: def.r,
    t: 0, fireCd: 90, cyc: 0, angle: 0,
    enterDone: false, alive: true, def,
  };
  g.bossSpawned = true;
  g.state = 'boss';
  if (!g.bossLog.find((b) => b.k === k)) g.bossLog.push({ k, id: def.id, pattern: def.pattern });
  emit(g, 'bosswarn', W / 2, H / 2, k);
}

// ---------------------------------------------------------------------------
// Bullets
// ---------------------------------------------------------------------------
function ebullet(g, x, y, ang, sp) {
  g.ebullets.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 210, alive: true });
}

function bossFire(g) {
  const b = g.boss, p = g.player;
  if (!b.enterDone) return;
  b.fireCd--;
  if (b.fireCd > 0) return;
  b.fireCd = b.def.fireInterval;
  b.cyc++;
  const sp = b.def.bSpeed;
  const aim = Math.atan2(p.y - b.y, p.x - b.x);
  switch (b.pattern) {
    case 'aimed-spread': {
      for (let i = -1; i <= 1; i++) ebullet(g, b.x, b.y, aim + i * 0.20, sp);
      break;
    }
    case 'radial-burst': {
      const n = b.def.bulletsPerCycle;
      for (let i = 0; i < n; i++) ebullet(g, b.x, b.y, (i / n) * Math.PI * 2 + b.cyc * 0.15, sp);
      break;
    }
    case 'rotating-spiral': {
      const n = b.def.bulletsPerCycle;
      b.angle += 0.42;
      for (let i = 0; i < n; i++) ebullet(g, b.x, b.y, b.angle + (i / n) * Math.PI * 2, sp);
      break;
    }
    case 'spread-stream': {
      for (let i = -1.5; i <= 1.5; i++) ebullet(g, b.x, b.y, aim + i * 0.17, sp);
      for (let i = -1; i <= 1; i++) ebullet(g, b.x, b.y - 18 + i * 18, Math.PI, sp);
      break;
    }
    case 'radial-aimed': {
      const n = 9;
      for (let i = 0; i < n; i++) ebullet(g, b.x, b.y, (i / n) * Math.PI * 2 + b.cyc * 0.22, sp);
      for (let i = -1.5; i <= 1.5; i++) ebullet(g, b.x, b.y, aim + i * 0.13, sp);
      break;
    }
  }
  emit(g, 'bossfire', b.x, b.y, 1);
}

// ---------------------------------------------------------------------------
// Step
// ---------------------------------------------------------------------------
function edge(g, key) {
  const now = g.input[key], was = g._prevInput[key];
  g._prevInput[key] = now;
  return now && !was;
}

export function step(g) {
  g.frame++;
  g.events.length = 0;

  // global state transitions on edges
  if (edge(g, 'mute')) g.muted ^= 1;
  if (g.state === 'title') {
    if (edge(g, 'confirm')) { startGame(g); }
    g.frame; // title idles deterministically
    return;
  }
  if (g.state === 'victory' || g.state === 'defeat') {
    if (edge(g, 'confirm')) { g.state = 'title'; g.over = false; }
    return;
  }
  if (g.state === 'pause') {
    if (edge(g, 'pause') || edge(g, 'confirm')) g.state = g.resumeState;
    return;
  }
  if (edge(g, 'pause')) { g.resumeState = g.state; g.state = 'pause'; return; }

  const playing = (g.state === 'play' || g.state === 'boss');
  if (!playing) return;

  const p = g.player;

  // ---- player movement (slight inertia, Asteroids lineage) ----
  let ax = 0, ay = 0;
  if (g.input.left) ax -= 1;
  if (g.input.right) ax += 1;
  if (g.input.up) ay -= 1;
  if (g.input.down) ay += 1;
  p.vx += ax * TUNE.accel * DT;
  p.vy += ay * TUNE.accel * DT;
  const dmp = Math.max(0, 1 - TUNE.damping * DT);
  if (ax === 0) p.vx *= dmp;
  if (ay === 0) p.vy *= dmp;
  const sp2 = Math.hypot(p.vx, p.vy);
  if (sp2 > TUNE.maxSpeed) { p.vx = p.vx / sp2 * TUNE.maxSpeed; p.vy = p.vy / sp2 * TUNE.maxSpeed; }
  p.x += p.vx * DT; p.y += p.vy * DT;
  if (p.x < TUNE.playMinX) { p.x = TUNE.playMinX; p.vx = 0; }
  if (p.x > TUNE.playMaxX) { p.x = TUNE.playMaxX; p.vx = 0; }
  if (p.y < TUNE.playMinY) { p.y = TUNE.playMinY; p.vy = 0; }
  if (p.y > TUNE.playMaxY) { p.y = TUNE.playMaxY; p.vy = 0; }
  if (Math.abs(p.vx) + Math.abs(p.vy) > 40) emit(g, 'thrust', p.x, p.y, 1);

  // ---- fire ----
  if (p.fireCd > 0) p.fireCd--;
  if (g.input.fire && p.fireCd <= 0) {
    p.fireCd = TUNE.fireCd;
    g.pbullets.push({ x: p.x + 16, y: p.y, vx: TUNE.pbSpeed, vy: 0, alive: true });
    emit(g, 'shot', p.x + 16, p.y, 1);
  }

  // ---- scroll / progression ----
  if (g.state === 'play') {
    g.scrollX += TUNE.scrollSpeed * DT;
    g.sectorFrame++;
    g.dist += TUNE.scrollSpeed * DT;
    doWaves(g);
    if (g.sectorFrame >= sectorPreFrames(g.sector) && !g.bossSpawned) spawnBoss(g);
  } else {
    g.dist += 1; // strictly monotonic during boss too (no scroll backward)
  }

  if (p.invuln > 0) p.invuln--;

  // ---- enemies ----
  for (const e of g.enemies) {
    if (!e.alive) continue;
    e.t++;
    const ed = ENEMY[e.type];
    switch (e.type) {
      case 'drone':
        e.x += e.vx * DT;
        if (e.striker && g.player) e.y += Math.sign((p.y - e.y)) * 60 * DT;
        break;
      case 'weaver':
        e.x += e.vx * DT;
        e.y = e.baseY + Math.sin(e.t * 0.06 + e.phase) * e.amp;
        break;
      case 'arc': {
        e.x += e.vx * DT;
        const dive = Math.sin(Math.min(Math.PI, e.t * 0.022));
        e.y = e.baseY + dive * 150 * (e.phase > Math.PI ? -1 : 1);
        break;
      }
      case 'tank':
        e.x += e.vx * DT;
        e.y += Math.sin(e.t * 0.02) * 14 * DT;
        break;
      case 'darter':
        e.x += e.vx * DT;
        e.y += Math.sin(e.t * 0.33 + e.phase) * 220 * DT + (rng(g) - 0.5) * 3;
        break;
      case 'gunner': {
        e.x += e.vx * DT * (e.x > W - 240 ? 1 : 0.35);
        e.y += Math.sin(e.t * 0.03) * 30 * DT;
        e.fireCd--;
        if (e.fireCd <= 0 && e.x < W - 60 && g.player) {
          e.fireCd = ed.fireCd;
          const a = Math.atan2(p.y - e.y, p.x - e.x);
          ebullet(g, e.x, e.y, a, ed.bSpeed);
          emit(g, 'efire', e.x, e.y, 1);
        }
        break;
      }
    }
    if (e.y < 30) { e.y = 30; } if (e.y > H - 30) { e.y = H - 30; }
    if (e.x < -50) e.alive = false;
  }

  // ---- boss ----
  if (g.boss && g.boss.alive) {
    const b = g.boss;
    b.t++;
    if (!b.enterDone) {
      b.x += (W - 190 - b.x) * 0.045;
      if (b.x <= W - 188) { b.x = W - 190; b.enterDone = true; }
    } else {
      b.ty = H / 2 + Math.sin(b.t * 0.018) * 150;
      b.y += (b.ty - b.y) * 0.05;
      b.x = W - 190 + Math.sin(b.t * 0.012) * 28;
    }
    bossFire(g);
  }

  // ---- player bullets ----
  for (const pb of g.pbullets) {
    if (!pb.alive) continue;
    pb.x += pb.vx * DT;
    if (pb.x > W + 20) { pb.alive = false; continue; }
    for (const e of g.enemies) {
      if (!e.alive) continue;
      if (Math.hypot(pb.x - e.x, pb.y - e.y) < e.r + 4) {
        pb.alive = false;
        e.hp -= TUNE.pbDmg;
        g.stats.shotsHitEnemies++;
        emit(g, 'spark', pb.x, pb.y, 1);
        if (e.hp <= 0) {
          e.alive = false;
          g.score += 25;
          emit(g, 'explosion', e.x, e.y, e.r);
        }
        break;
      }
    }
    if (!pb.alive) continue;
    const b = g.boss;
    if (b && b.alive && b.enterDone && Math.hypot(pb.x - b.x, pb.y - b.y) < b.r + 4) {
      pb.alive = false;
      b.hp -= TUNE.pbDmg;
      emit(g, 'bosshit', pb.x, pb.y, 1);
      if (b.hp <= 0) {
        b.alive = false;
        g.score += 500;
        emit(g, 'bossdeath', b.x, b.y, b.r);
      }
    }
  }

  // ---- enemy bullets ----
  for (const eb of g.ebullets) {
    if (!eb.alive) continue;
    eb.x += eb.vx * DT; eb.y += eb.vy * DT;
    eb.life--;
    if (eb.life <= 0 || eb.x < -30 || eb.x > W + 30 || eb.y < -30 || eb.y > H + 30) { eb.alive = false; continue; }
    const d = Math.hypot(eb.x - p.x, eb.y - p.y);
    if (d < TUNE.playerR + 4) {
      eb.alive = false;
      hurt(g, eb.isBossKind ? TUNE.dmgBossBullet : TUNE.dmgBossBullet);
    } else if (d < TUNE.playerR + 22 && p.invuln <= 0) {
      g.stats.nearmiss++;
    }
  }

  // ---- contact damage ----
  for (const e of g.enemies) {
    if (!e.alive) continue;
    if (Math.hypot(e.x - p.x, e.y - p.y) < e.r + TUNE.playerR) {
      const dmg = e.type === 'tank' ? TUNE.dmgTankRam : ENEMY[e.type].dmg;
      hurt(g, dmg);
      e.hp -= TUNE.pbDmg * 2;
      if (e.hp <= 0) { e.alive = false; emit(g, 'explosion', e.x, e.y, e.r); }
    }
  }
  if (g.boss && g.boss.alive && g.boss.enterDone) {
    const b = g.boss;
    if (Math.hypot(b.x - p.x, b.y - p.y) < b.r + TUNE.playerR) hurt(g, TUNE.dmgBossRam);
  }

  // ---- compaction ----
  g.enemies = g.enemies.filter((e) => e.alive);
  g.pbullets = g.pbullets.filter((b) => b.alive);
  g.ebullets = g.ebullets.filter((b) => b.alive);

  // ---- hull tracking ----
  const pct = (p.hp / p.maxHp) * 100;
  if (pct < g.stats.minHullPct) g.stats.minHullPct = pct;

  // ---- death ----
  if (p.hp <= 0 && p.alive) {
    p.alive = false;
    emit(g, 'explosion', p.x, p.y, 30);
    g.lives--;
    if (g.lives <= 0) { g.state = 'defeat'; g.over = true; emit(g, 'defeat', W / 2, H / 2, 1); return; }
    p.hp = p.maxHp; p.alive = true; p.invuln = 90; p.x = 200; p.y = H / 2; p.vx = 0; p.vy = 0;
  }

  // ---- sector complete ----
  if (g.bossSpawned && g.boss && !g.boss.alive) {
    g.sectorClears++;
    emit(g, 'sectorclear', W / 2, H / 2, g.sector);
    if (g.sector >= 5) { g.state = 'victory'; g.over = true; emit(g, 'victory', W / 2, H / 2, 1); return; }
    startSector(g, g.sector + 1);
  }
}

function hurt(g, dmg) {
  const p = g.player;
  if (p.invuln > 0 || !p.alive) return;
  p.hp -= dmg;
  p.invuln = TUNE.invulnF;
  g.stats.hits++;
  g.stats.playerDamaged++;
  emit(g, 'hit', p.x, p.y, dmg);
}

// ---------------------------------------------------------------------------
// Deterministic checksum
// ---------------------------------------------------------------------------
export function checksum(g) {
  let h = 2166136261 >>> 0;
  const mix = (v) => { h ^= (v | 0); h = Math.imul(h, 16777619) >>> 0; };
  mix(g.frame); mix(g.sector); mix(Math.round(g.scrollX));
  mix(Math.round(g.dist)); mix(g.score); mix(g.lives);
  mix(g.state.length * 7 + g.state.charCodeAt(0));
  if (g.player) { mix(Math.round(g.player.x * 8)); mix(Math.round(g.player.y * 8)); mix(Math.round(g.player.hp)); mix(g.player.invuln); }
  mix(g.enemies.length); mix(g.pbullets.length); mix(g.ebullets.length);
  if (g.boss) { mix(Math.round(g.boss.x)); mix(Math.round(g.boss.y)); mix(g.boss.hp); mix(g.boss.cyc); }
  for (const e of g.enemies) { mix(Math.round(e.x)); mix(Math.round(e.y)); mix(e.hp); }
  for (const b of g.ebullets) { mix(Math.round(b.x)); mix(Math.round(b.y)); }
  return h >>> 0;
}
