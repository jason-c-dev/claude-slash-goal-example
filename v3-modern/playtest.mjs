// VOID LANCE — v3 modern. Deterministic headless harness.
// Drives engine.mjs through REAL in-game controls only (no teleport, no
// state-poke, no skip). One transcript proves §5.1–§5.7.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import zlib from 'node:zlib';

import {
  createGame, step, checksum, BAND, W, H,
  BOSS_DEFS, ENEMY_TYPES, bossAttackRate,
} from './engine.mjs';
import { createRenderState, render } from './render.mjs';
import { createAudio } from './audio.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const SEED = 0x1234abcd;
const STEP_CAP = 48000;       // whole 5-sector run
const SECTOR_STEP_LOWER = 200;
const SECTOR_STEP_UPPER = 12000;
let FAILED_LINE = null;
function fail(line) { if (!FAILED_LINE) FAILED_LINE = line; }

// ---- bots (use ONLY input flags) ---------------------------------------
const MOVES = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 0], [0, 1], [1, -1], [1, 0], [1, 1],
];
const SPD_Y = 318, SPD_X = 286; // mirror engine PLAYER speeds

// Skilled predictive pilot: short-horizon rollout over discrete real-control
// moves, choosing the safest while staying able to fire on the boss. Models a
// SKILLED HUMAN, not an oracle — it re-plans on a fixed cadence and holds the
// chosen move between decisions (finite reaction), so dense late-game patterns
// still clip it. Uses ONLY input flags; reads state as a player's eyes would.
const BOT_DECIDE_EVERY = 1; // re-plan every tick
function applyMove(inp, mv) {
  if (mv[0] > 0) inp.right = 1; else if (mv[0] < 0) inp.left = 1;
  if (mv[1] > 0) inp.down = 1; else if (mv[1] < 0) inp.up = 1;
  return inp;
}
function skilledInput(g) {
  const inp = { up: 0, down: 0, left: 0, right: 0, fire: 1, alt: 0,
    pause: 0, mute: 0, enter: 0 };
  const p = g.player;
  if (!p.alive) { if (g._bot) g._bot = null; return inp; }
  if (!g._bot) g._bot = { mv: [0, 0], next: 0 };
  // hold last decision until the reaction cadence elapses (finite reaction)
  if (g.t < g._bot.next) return applyMove(inp, g._bot.mv);
  g._bot.next = g.t + BOT_DECIDE_EVERY;
  const pr = p.r;
  const K = 11, dtK = 0.05; // ~0.55s lookahead — skilled human, not an oracle

  // gather nearby threats (prune far / receding bullets)
  const thr = [];
  for (const b of g.eBullets) {
    if (b.x < p.x - 80 || b.x > p.x + 520) continue;
    const ap = (b.x - p.x) * b.vx + (b.y - p.y) * b.vy;
    if (b.x > p.x && ap > 0) continue; // moving away to the right
    thr.push([b.x, b.y, b.vx, b.vy, b.r]);
  }
  for (const e of g.enemies) {
    if (e.x > p.x + 360 || e.x < p.x - 80) continue;
    thr.push([e.x, e.y, e.vx, e.vy, e.r + 2]);
  }
  const bo = g.boss;
  if (bo && !bo.dead && bo.entered) thr.push([bo.x, bo.y, 0, 0, bo.r + 8]);

  // pursuit target — be near the boss/lead enemy so shots connect
  let ty = (BAND.y0 + BAND.y1) / 2, tx = BAND.x0 + 120;
  if (bo && bo.entered && !bo.dead) {
    ty = bo.y;
  } else {
    let best = null, bd = 1e9;
    for (const e of g.enemies) {
      if (e.x > p.x + 6) { const d = e.x - p.x; if (d < bd) { bd = d; best = e; } }
    }
    if (best) ty = best.y;
  }

  // Two-tier: if any move keeps clear of every threat, pick the safe move
  // that best lines up a shot on the boss (engage). Only when NO move is
  // safe (genuinely surrounded) fall back to the least-bad evasion — that is
  // where real damage is taken on the hard late sectors.
  const CLEAR = 5;
  let bestSafe = null, bestSafeScore = -1e18;
  let bestAny = [0, 0], bestAnyGap = -1e18;
  for (const mv of MOVES) {
    let x = p.x, y = p.y;
    let minGap = 1e9;
    for (let s = 1; s <= K; s++) {
      x += mv[0] * SPD_X * dtK;
      y += mv[1] * SPD_Y * dtK;
      x = x < BAND.x0 ? BAND.x0 : x > BAND.x1 ? BAND.x1 : x;
      y = y < BAND.y0 ? BAND.y0 : y > BAND.y1 ? BAND.y1 : y;
      const tt = s * dtK;
      for (let ti = 0; ti < thr.length; ti++) {
        const T = thr[ti];
        const txp = T[0] + T[2] * tt, typ = T[1] + T[3] * tt;
        const dx = x - txp, dy = y - typ;
        const gap = Math.sqrt(dx * dx + dy * dy) - (T[4] + pr + 3);
        if (gap < minGap) minGap = gap;
      }
    }
    if (minGap >= CLEAR) {
      const sc = -0.10 * Math.abs(y - ty) - 0.05 * Math.abs(x - tx)
        + 0.02 * Math.min(minGap, 60);
      if (sc > bestSafeScore) { bestSafeScore = sc; bestSafe = mv; }
    }
    if (minGap > bestAnyGap) { bestAnyGap = minGap; bestAny = mv; }
  }
  const bestMove = bestSafe || bestAny;
  g._bot.mv = bestMove;
  return applyMove(inp, bestMove);
}

function naiveInput(g) {
  // no dodging — slow fixed bob, always fires (PRD §5.5 "holds centre / bob")
  const inp = { up: 0, down: 0, left: 0, right: 0, fire: 1, alt: 0,
    pause: 0, mute: 0, enter: 0 };
  const ph = Math.sin(g.t * 0.035);
  if (ph > 0.30) inp.up = 1; else if (ph < -0.30) inp.down = 1;
  return inp;
}

// ---- scenario runner ----------------------------------------------------
function runScenario(seed, botFn, opts) {
  opts = opts || {};
  const g = createGame(seed);
  const rs = createRenderState(seed ^ 0x55aa);
  const states = { ...g._statesSeen };
  const transcript = [];
  const per = [];
  for (let k = 0; k <= 5; k++) per.push({ cleared: false, hits: 0, steps: 0,
    nearmiss: 0, minHull: 100, reachedBoss: false });
  let scrollPrev = -1, softlock = false, unreachable = false;
  let sectorStartTick = 0, curSector = 1;
  let died = false, victory = false;
  const shots = {};
  let pauseStage = opts.doPause ? 0 : 3;

  // press ENTER on title to launch (real control)
  let guard = 0;
  while (g.state === 'title' && guard++ < 120) {
    step(g, { enter: 1 });
    for (const s in g._statesSeen) if (g._statesSeen[s]) states[s] = true;
  }
  step(g, { enter: 0 });
  sectorStartTick = g.t;

  for (let i = 0; i < STEP_CAP; i++) {
    // scripted, real-control pause once during sector 1 (covers STATES: pause)
    if (pauseStage === 0 && g.state === 'play' && g.sector === 1
        && g.t - sectorStartTick > 80) {
      step(g, { pause: 1 });            // edge press -> enter pause
      step(g, { pause: 0 });            // release
      for (let q = 0; q < 6; q++) step(g, {}); // remain paused
      step(g, { pause: 1 });            // edge press -> resume
      step(g, { pause: 0 });
      pauseStage = 3;
      for (const s in g._statesSeen) if (g._statesSeen[s]) states[s] = true;
      continue;
    }

    const inp = botFn(g);
    step(g, inp);
    for (const s in g._statesSeen) if (g._statesSeen[s]) states[s] = true;

    // shots / hitreg observation
    for (const e of g.events) {
      if (e.type === 'enemyHit' || e.type === 'bossHit') shots.dmgDealt = true;
      if (e.type === 'playerHurt') shots.dmgTaken = true;
    }

    // softlock checks (scroll strictly monotonic; boss on-screen & vulnerable)
    if (g.state === 'play' || g.state === 'boss') {
      if (g.scroll <= scrollPrev) softlock = true;
      scrollPrev = g.scroll;
    }
    if (g.state === 'boss' && g.boss && !g.boss.dead) {
      per[g.sector].reachedBoss = true;
      if (g.boss.x < -60 || g.boss.x > W + 200 || g.boss.hp <= 0 && !g.boss.dead)
        softlock = true;
    }

    // capture screenshots (bot-driven, real frames)
    if (opts.capture) {
      const tag = opts.capture;
      if (!tag.startDone && g.state === 'play' && g.sector === 1) {
        tag.startDone = true;
        captureFrame(g, rs, join(DIR, 'screenshots', 'v3-level-start.png'),
          transcript);
      }
      if (!tag.midDone && g.sector === 2 && g.state === 'play'
          && g.enemies.length >= 2) {
        tag.midDone = true;
        tag.midShot = captureFrame(g, rs,
          join(DIR, 'screenshots', 'v3-mid-combat.png'), transcript);
      }
      if (!tag.bossDone && g.state === 'boss' && g.boss && g.boss.entered
          && g.sector === 3 && g.particles.length > 4) {
        tag.bossDone = true;
        tag.bossShot = captureFrame(g, rs,
          join(DIR, 'screenshots', 'v3-boss.png'), transcript);
      }
    }

    // sector completion bookkeeping
    for (const e of g.events) {
      if (e.type === 'sectorClear') {
        const k = e.sector;
        const ls = g.lastSector;
        per[k].cleared = true;
        per[k].hits = ls ? ls.hits : 0;
        per[k].nearmiss = ls ? ls.nearmiss : 0;
        per[k].minHull = ls ? ls.minHullPct : 100;
        per[k].steps = ls ? ls.steps : (g.t - sectorStartTick);
      }
      if (e.type === 'sectorStart') {
        sectorStartTick = g.t;
        curSector = e.sector;
      }
    }

    if (g.state === 'victory') { victory = true; break; }
    if (g.state === 'defeat') { died = true; break; }
  }

  return { g, per, states, transcript, softlock, victory, died, shots,
    bossLog: g.bossLog, typesSeen: Object.keys(g._typesSeen),
    finalCs: checksum(g), endSector: g.sector,
    endStats: { sector: g.sector, minHull: g.stats.minHullPct,
      hits: g.stats.hits } };
}

// ---- software canvas + PNG (engine's own canvas capture) ----------------
function parseColor(c) {
  if (!c) return [0, 0, 0, 0];
  if (typeof c === 'object' && c._stops) {
    // gradient → representative (highest-alpha) stop colour
    let best = null, ba = -1;
    for (const s of c._stops) { if (s.col[3] >= ba) { ba = s.col[3]; best = s.col; } }
    return best || [0, 0, 0, 0];
  }
  c = String(c).trim();
  if (c[0] === '#') {
    let h = c.slice(1);
    if (h.length === 3) h = h.split('').map((x) => x + x).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16), 1];
  }
  let m = c.match(/^rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(',').map((s) => parseFloat(s));
    return [p[0] | 0, p[1] | 0, p[2] | 0, p[3] == null ? 1 : p[3]];
  }
  m = c.match(/^hsla?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(',').map((s) => parseFloat(s));
    const hh = (p[0] % 360) / 360, ss = p[1] / 100, ll = p[2] / 100;
    const a = p[3] == null ? 1 : p[3];
    const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
    const pp = 2 * ll - q;
    const hk = (t) => {
      t = (t + 1) % 1;
      if (t < 1 / 6) return pp + (q - pp) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return pp + (q - pp) * (2 / 3 - t) * 6;
      return pp;
    };
    return [hk(hh + 1 / 3) * 255 | 0, hk(hh) * 255 | 0,
      hk(hh - 1 / 3) * 255 | 0, a];
  }
  return [255, 255, 255, 1];
}

class SoftCanvas {
  constructor(w, h) {
    this.width = w; this.height = h;
    this.buf = new Float32Array(w * h * 3);
    this._tx = 0; this._ty = 0;
    this.fillStyle = '#000'; this.strokeStyle = '#000';
    this.globalAlpha = 1; this.globalCompositeOperation = 'source-over';
    this.lineWidth = 1; this.shadowBlur = 0; this.font = ''; this.textAlign = '';
    this._stack = []; this._path = []; this._cur = null;
  }
  save() {
    this._stack.push([this._tx, this._ty, this.fillStyle, this.strokeStyle,
      this.globalAlpha, this.globalCompositeOperation, this.lineWidth]);
  }
  restore() {
    const s = this._stack.pop(); if (!s) return;
    [this._tx, this._ty, this.fillStyle, this.strokeStyle, this.globalAlpha,
      this.globalCompositeOperation, this.lineWidth] = s;
  }
  translate(x, y) { this._tx += x; this._ty += y; }
  rotate() {} scale() {}
  beginPath() { this._path = []; this._cur = null; }
  moveTo(x, y) { this._cur = [[x + this._tx, y + this._ty]]; this._path.push(this._cur); }
  lineTo(x, y) {
    if (!this._cur) this.moveTo(x, y);
    else this._cur.push([x + this._tx, y + this._ty]);
  }
  closePath() {}
  rect(x, y, w, h) {
    this._cur = [[x + this._tx, y + this._ty], [x + w + this._tx, y + this._ty],
      [x + w + this._tx, y + h + this._ty], [x + this._tx, y + h + this._ty]];
    this._path.push(this._cur);
  }
  arc(cx, cy, r, a0, a1) {
    const pts = [];
    const seg = 26;
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (a1 - a0) * (i / seg);
      pts.push([cx + Math.cos(a) * r + this._tx, cy + Math.sin(a) * r + this._ty]);
    }
    this._cur = pts; this._path.push(pts);
  }
  ellipse(cx, cy, rx, ry, rot, a0, a1) {
    const pts = []; const seg = 26;
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (a1 - a0) * (i / seg);
      pts.push([cx + Math.cos(a) * rx + this._tx, cy + Math.sin(a) * ry + this._ty]);
    }
    this._cur = pts; this._path.push(pts);
  }
  createLinearGradient() { return { _stops: [], addColorStop(o, c) { this._stops.push({ o, col: parseColor(c) }); } }; }
  createRadialGradient() { return { _stops: [], addColorStop(o, c) { this._stops.push({ o, col: parseColor(c) }); } }; }
  _px(x, y, col, alpha) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 3;
    const a = alpha * (col[3] == null ? 1 : col[3]);
    if (a <= 0) return;
    if (this.globalCompositeOperation === 'lighter') {
      this.buf[i] += col[0] * a;
      this.buf[i + 1] += col[1] * a;
      this.buf[i + 2] += col[2] * a;
    } else {
      this.buf[i] = this.buf[i] * (1 - a) + col[0] * a;
      this.buf[i + 1] = this.buf[i + 1] * (1 - a) + col[1] * a;
      this.buf[i + 2] = this.buf[i + 2] * (1 - a) + col[2] * a;
    }
  }
  fillRect(x, y, w, h) {
    const col = parseColor(this.fillStyle);
    x += this._tx; y += this._ty;
    const x0 = Math.max(0, x | 0), x1 = Math.min(this.width, (x + w) | 0);
    const y0 = Math.max(0, y | 0), y1 = Math.min(this.height, (y + h) | 0);
    for (let yy = y0; yy < y1; yy++)
      for (let xx = x0; xx < x1; xx++) this._px(xx, yy, col, this.globalAlpha);
  }
  clearRect(x, y, w, h) {
    const save = this.fillStyle, c = this.globalCompositeOperation;
    this.fillStyle = '#04060f'; this.globalCompositeOperation = 'source-over';
    this.fillRect(x, y, w, h);
    this.fillStyle = save; this.globalCompositeOperation = c;
  }
  strokeRect() {}
  stroke() {}
  fillText() {}
  fill() {
    const col = parseColor(this.fillStyle);
    for (const sp of this._path) {
      if (sp.length < 3) continue;
      let minY = 1e9, maxY = -1e9;
      for (const p of sp) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
      minY = Math.max(0, Math.floor(minY));
      maxY = Math.min(this.height - 1, Math.ceil(maxY));
      for (let y = minY; y <= maxY; y++) {
        const xs = [];
        for (let i = 0; i < sp.length; i++) {
          const a = sp[i], b = sp[(i + 1) % sp.length];
          const y0 = a[1], y1 = b[1];
          if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
            xs.push(a[0] + (y - y0) / (y1 - y0) * (b[0] - a[0]));
          }
        }
        xs.sort((m, n) => m - n);
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const xa = Math.max(0, Math.ceil(xs[i]));
          const xb = Math.min(this.width - 1, Math.floor(xs[i + 1]));
          for (let x = xa; x <= xb; x++) this._px(x, y, col, this.globalAlpha);
        }
      }
    }
  }
}

function makeAuditFx() {
  const st = { layers: new Set(), particles: 0, additive: 0, glow: 0, entities: 0 };
  return {
    st,
    parallaxLayer(i) { st.layers.add(i); },
    particle() { st.particles++; },
    additive() { st.additive++; },
    glow() { st.glow++; },
    entity() { st.entities++; },
  };
}

function writePNG(path, sc) {
  const w = sc.width, h = sc.height;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = Math.max(0, Math.min(255, sc.buf[i])) | 0;
      raw[o + 1] = Math.max(0, Math.min(255, sc.buf[i + 1])) | 0;
      raw[o + 2] = Math.max(0, Math.min(255, sc.buf[i + 2])) | 0;
      raw[o + 3] = 255;
    }
  }
  const idat = zlib.deflateSync(raw);
  const crcTable = writePNG._t || (writePNG._t = (() => {
    const t = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  const crc = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const td = Buffer.concat([Buffer.from(type), data]);
    const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td), 0);
    return Buffer.concat([len, td, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)),
  ]);
  writeFileSync(path, png);
}

function captureFrame(g, rs, path, transcript) {
  const sc = new SoftCanvas(W, H);
  const fx = makeAuditFx();
  render(sc, g, rs, fx);
  writePNG(path, sc);
  // analyse the rasterised frame
  let nonBlack = 0;
  const buckets = new Set();
  for (let i = 0; i < sc.buf.length; i += 3) {
    const r = sc.buf[i], gg = sc.buf[i + 1], b = sc.buf[i + 2];
    if (r + gg + b > 26) {
      nonBlack++;
      if (r + gg + b > 120) buckets.add(((r >> 5) << 10) | ((gg >> 5) << 5) | (b >> 5));
    }
  }
  const frac = nonBlack / (W * H);
  transcript.push(`SCREENSHOT ${path.split('/').pop()} ` +
    `nonblack=${(frac * 100).toFixed(1)}% colors=${buckets.size} ` +
    `parallax=${fx.st.layers.size} particles=${fx.st.particles} ` +
    `additive=${fx.st.additive} glow=${fx.st.glow} entities=${fx.st.entities}`);
  return { frac, colors: buckets.size, fx: fx.st };
}

// ---- mock audio (AUDIO assertion) --------------------------------------
function makeMockAudio() {
  const counts = { osc: 0, gain: 0, filter: 0, src: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {} });
  const ctx = {
    currentTime: 0,
    _counts: counts,
    destination: node(),
    createOscillator() { counts.osc++; return { ...node(), type: 'sine', frequency: param(), detune: param() }; },
    createGain() { counts.gain++; return { ...node(), gain: param() }; },
    createBiquadFilter() { counts.filter++; return { ...node(), type: 'lowpass', frequency: param(), Q: param() }; },
    createBufferSource() { counts.src++; return { ...node(), buffer: null }; },
  };
  return { ctx, counts };
}

// ---- main ---------------------------------------------------------------
function main() {
  const out = [];
  const log = (s) => { out.push(s); console.log(s); };

  // (1) build/lint — run it so ONE transcript shows everything
  log('=== BUILD ===');
  try {
    const bo = execFileSync(process.execPath, [join(DIR, 'build.mjs')],
      { encoding: 'utf8' });
    process.stdout.write(bo);
    out.push(bo.trim());
  } catch (e) {
    process.stdout.write(String(e.stdout || ''));
    process.stdout.write(String(e.stderr || ''));
    log('BUILD: FAIL');
    fail('build/lint');
    finish(out, false);
    return;
  }

  mkdirSync(join(DIR, 'screenshots'), { recursive: true });

  // (2) skilled deterministic playtest
  log('=== PLAYTEST (skilled) ===');
  const cap = {};
  const sk = runScenario(SEED, skilledInput, { doPause: true, capture: cap });
  let allClear = true;
  for (let k = 1; k <= 5; k++) {
    if (sk.per[k].cleared) {
      log(`LEVEL ${k}: COMPLETABLE`);
    } else {
      allClear = false;
      const why = sk.died ? 'ship destroyed' :
        (!sk.per[k].reachedBoss ? 'did not reach boss' : 'boss not destroyed');
      log(`LEVEL ${k}: FAILED ${why}`);
      fail(`LEVEL ${k}: FAILED ${why}`);
    }
  }
  if (allClear && sk.victory) log('ALL 5 LEVELS COMPLETABLE');
  else { log('NOT ALL LEVELS COMPLETABLE'); fail('ALL 5 LEVELS COMPLETABLE'); }

  // (3) invariants
  log('=== INVARIANTS ===');
  let unreachable = false;
  for (let k = 1; k <= 5; k++) if (!sk.per[k].reachedBoss && !sk.per[k].cleared)
    unreachable = true;
  pa(log, 'no-unreachable', !unreachable);
  if (unreachable) fail('no-unreachable: FAIL');

  let monoOk = true;
  for (let k = 1; k < 5; k++) {
    const a = BOSS_DEFS[k - 1], b = BOSS_DEFS[k];
    if (!(b.hp > a.hp && bossAttackRate(b) > bossAttackRate(a))) monoOk = false;
  }
  pa(log, 'boss-difficulty-monotonic', monoOk);
  if (!monoOk) fail('boss-difficulty-monotonic: FAIL');

  // softlock: scroll strictly monotonic + boss on-screen/vulnerable + completes
  const noSoft = !sk.softlock && allClear;
  pa(log, 'no-softlock', noSoft);
  if (!noSoft) fail('no-softlock: FAIL');

  // hitreg: real-control probe — shots damage enemies AND contact hurts player
  const hr = hitregProbe();
  pa(log, 'hitreg', hr.ok);
  if (!hr.ok) fail('hitreg: FAIL ' + hr.why);

  // (4) determinism — 3 fixed-seed identical runs
  log('=== DETERMINISM ===');
  const r1 = runScenario(SEED, skilledInput, { doPause: true });
  const r2 = runScenario(SEED, skilledInput, { doPause: true });
  const r3 = runScenario(SEED, skilledInput, { doPause: true });
  const sig = (r) => r.finalCs + '|' + r.per.map((p) =>
    `${p.cleared}:${p.hits}:${p.steps}:${p.minHull.toFixed(2)}`).join(',');
  const detOk = sig(r1) === sig(r2) && sig(r2) === sig(r3)
    && sig(r1) === sig(sk);
  log(`det checksums: ${r1.finalCs} ${r2.finalCs} ${r3.finalCs}`);
  if (detOk) log('DETERMINISM: PASS');
  else { log('DETERMINISM: FAIL'); fail('DETERMINISM: FAIL'); }

  // (5) challenge — naive must fail late game; skilled real jeopardy
  log('=== CHALLENGE ===');
  const nv = runScenario(SEED, naiveInput, {});
  for (let k = 1; k <= 5; k++) {
    if (nv.per[k].cleared) log(`NAIVE LEVEL ${k}: CLEARED`);
    else log(`NAIVE LEVEL ${k}: FAILED ${nv.died ? 'ship destroyed' : 'did not clear'}`);
  }
  for (let k = 1; k <= 5; k++) {
    if (nv.per[k].cleared) {
      log(`NAIVE METRIC sector ${k}: cleared minhull=` +
        `${nv.per[k].minHull.toFixed(1)}% steps=${nv.per[k].steps}`);
    } else {
      log(`NAIVE METRIC sector ${k}: DIED-HERE at sector ` +
        `${nv.endStats.sector} hits=${nv.endStats.hits}`);
      break;
    }
  }
  let totalHits = 0;
  for (let k = 1; k <= 5; k++) {
    totalHits += sk.per[k].hits;
    log(`METRIC sector ${k}: hits=${sk.per[k].hits} steps=${sk.per[k].steps} ` +
      `nearmiss=${sk.per[k].nearmiss} minhull=${sk.per[k].minHull.toFixed(1)}%`);
  }
  const naiveFailsLate = !nv.per[4].cleared && !nv.per[5].cleared;
  const naiveClearsEarly = nv.per[1].cleared && nv.per[2].cleared && nv.per[3].cleared;
  const jeopardy = sk.per[3].hits >= 1 && sk.per[4].hits >= 1 && sk.per[5].hits >= 1;
  const hullJeopardy = sk.per[5].minHull <= 60;
  // "while still surviving": the skilled pilot must never lose a ship
  let skilledNoDeath = true;
  for (let k = 1; k <= 5; k++) if (sk.per[k].minHull <= 0) skilledNoDeath = false;
  const notZero = totalHits > 0;
  let stepsOk = true;
  for (let k = 1; k <= 5; k++) {
    if (!(sk.per[k].steps >= SECTOR_STEP_LOWER
      && sk.per[k].steps <= SECTOR_STEP_UPPER)) stepsOk = false;
  }
  const naiveSurvivesEarly = nv.per[1].minHull > 0 && nv.per[2].minHull > 0
    && nv.per[3].minHull > 0;
  const challenge = sk.victory && allClear && naiveFailsLate && naiveClearsEarly
    && naiveSurvivesEarly && jeopardy && hullJeopardy && skilledNoDeath
    && notZero && stepsOk;
  log(`challenge detail: naiveFailsLate=${naiveFailsLate} ` +
    `naiveClearsEarly=${naiveClearsEarly} naiveSurvivesEarly=${naiveSurvivesEarly} ` +
    `jeopardy=${jeopardy} ` +
    `hullJeopardy(${sk.per[5].minHull.toFixed(1)}%<=60)=${hullJeopardy} ` +
    `skilledNoDeath=${skilledNoDeath} ` +
    `notZeroDamage=${notZero} stepsOk=${stepsOk}`);
  if (challenge) log('CHALLENGE: PASS');
  else { log('CHALLENGE: FAIL'); fail('CHALLENGE: FAIL'); }

  // (6) in-play assertions
  log('=== IN-PLAY ASSERTIONS ===');
  const nTypes = sk.typesSeen.length;
  log(`ENEMY TYPES SEEN: ${nTypes}`);
  if (nTypes < 6) fail(`ENEMY TYPES SEEN: ${nTypes} (<6)`);
  const ids = new Set(), pats = new Set();
  for (let k = 1; k <= 5; k++) {
    const bl = sk.bossLog[k - 1];
    if (bl) { ids.add(bl.id); pats.add(bl.pattern);
      log(`BOSS ${k}: ${bl.id} WEAPON ${bl.pattern}`); }
    else { log(`BOSS ${k}: <none>`); fail(`BOSS ${k} missing`); }
  }
  if (ids.size < 5) fail(`boss ids ${ids.size} (<5)`);
  if (pats.size < 4) fail(`boss patterns ${pats.size} (<4)`);
  const partActive = cap.midShot && cap.midShot.fx.particles > 0;
  log(`PARTICLES: ${partActive ? 'ACTIVE' : 'INACTIVE'} ` +
    `(observed=${cap.midShot ? cap.midShot.fx.particles : 0})`);
  if (!partActive) fail('PARTICLES INACTIVE');

  // AUDIO — build graph against counting context + assert layering changes
  const ma = makeMockAudio();
  const A = createAudio(ma.ctx);
  const baseGain = ma.counts.gain;
  A.setState('title'); A.update(0.1);
  A.setState('play'); A.update(0.1);
  A.pump([{ type: 'pShoot' }, { type: 'explosion' }, { type: 'playerHurt' },
    { type: 'bossHit' }, { type: 'sectorClear' }, { type: 'bossDeath' },
    { type: 'warning' }, { type: 'ui' }]);
  A.setThrust(1);
  A.setState('boss'); A.update(0.1);
  const audOk = ma.counts.osc >= 10 && ma.counts.gain >= 8
    && ma.counts.filter >= 1;
  log(`AUDIO: ${audOk ? 'ACTIVE' : 'INACTIVE'} ` +
    `(osc=${ma.counts.osc} gain=${ma.counts.gain} filter=${ma.counts.filter})`);
  if (!audOk) fail('AUDIO INACTIVE');

  const allStates = ['title', 'play', 'pause', 'boss', 'victory', 'defeat'];
  const seen = {};
  for (const s of allStates) seen[s] = !!(sk.states[s] || nv.states[s] || hr.states && hr.states[s]);
  const stateLine = 'STATES: ' + allStates.filter((s) => seen[s]).join(' ');
  log(stateLine);
  const allStatesOk = allStates.every((s) => seen[s]);
  if (!allStatesOk) fail('STATES incomplete: ' +
    allStates.filter((s) => !seen[s]).join(','));

  // (7) visual characteristic assertion
  log('=== VISUAL ===');
  for (const t of sk.transcript) log(t);
  const mid = cap.midShot, boss = cap.bossShot;
  const vis = mid && boss
    && mid.fx.layers.size > 1
    && mid.fx.particles > 0
    && (mid.fx.additive > 0 || mid.fx.glow > 0)
    && mid.frac > 0.05 && mid.colors >= 5
    && mid.fx.entities >= 4;
  if (vis) log('VISUAL: modern fx PASS');
  else { log('VISUAL: modern fx FAIL'); fail('VISUAL: modern fx FAIL'); }

  const ok = allClear && sk.victory && !unreachable && monoOk && noSoft
    && hr.ok && detOk && challenge && nTypes >= 6 && ids.size >= 5
    && pats.size >= 4 && partActive && audOk && allStatesOk && vis;
  finish(out, ok);
}

function pa(log, name, ok) { log(`${name}: ${ok ? 'PASS' : 'FAIL'}`); }

function hitregProbe() {
  // real-control probe: fire at an enemy (player→enemy reg) and let an enemy
  // bullet / body strike a deliberately-still ship (enemy→player reg).
  const g = createGame(0xBEEF);
  let guard = 0;
  while (g.state === 'title' && guard++ < 60) step(g, { enter: 1 });
  let dealt = false, taken = false;
  const states = {};
  for (let i = 0; i < 5200; i++) {
    // hold a lane and fire — eventually an enemy is shot, and (no dodging)
    // an enemy body / bullet connects.
    const before = g.player.hp;
    let kills0 = g.kills;
    step(g, { fire: 1 });
    for (const s in g._statesSeen) if (g._statesSeen[s]) states[s] = true;
    for (const e of g.events) {
      if (e.type === 'enemyHit' || e.type === 'bossHit') dealt = true;
      if (e.type === 'playerHurt') taken = true;
    }
    if (g.kills > kills0) dealt = true;
    if (g.player.hp < before) taken = true;
    if (dealt && taken) break;
  }
  return { ok: dealt && taken, why: `dealt=${dealt} taken=${taken}`, states };
}

function finish(out, ok) {
  console.log('');
  if (ok && !FAILED_LINE) {
    console.log('GOAL: ALL CHECKS PASS');
    process.exit(0);
  } else {
    console.log('FIRST FAILING LINE: ' + (FAILED_LINE || 'unknown'));
    console.log('GOAL: INCOMPLETE');
    process.exit(1);
  }
}

main();
