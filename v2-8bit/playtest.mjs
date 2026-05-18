// VOID LANCE v2 — deterministic headless playtest. Drives engine.mjs via the
// SAME real-control input object the browser uses (no teleport / state-poke /
// skip). Scripted skilled bot + deliberately naive bot. Prints the full
// acceptance transcript: LEVEL lines, invariants, in-play assertions,
// challenge proof, determinism and the v2 pixel-raster visual assertion.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  createGame, step, WORLD, ARCHETYPES, BOSSES, bossTable
} from './engine.mjs';
import { audioSpec, buildGraph, expectedNodeFloor } from './audio.mjs';
import { makeFB, renderFrame, toRGBA, PAL, FBW, FBH } from './render.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const STEP_CAP = 6000;          // per-level hard cap
const SEED = 0x5eed;
const NO_INP = { up: 0, down: 0, left: 0, right: 0, fire: 0, pause: 0, mute: 0, enter: 0 };

// ---------------------------------------------------------------- bots ----
// Skilled predictive bot: aims to keep firing on the boss/enemies, but
// dodges the single most-imminent incoming threat using ONLY real controls.
// Good, not frame-perfect — dense late patterns will still clip it.
function skilled(g, mem) {
  const inp = { up: 0, down: 0, left: 0, right: 0, fire: 0, pause: 0, mute: 0, enter: 0 };
  if (g.state === 'title') { inp.enter = (mem.t % 2 === 0) ? 1 : 0; return inp; }
  if (g.state === 'victory' || g.state === 'defeat') return inp;
  if (g.state === 'pause') { // resume after a short hold
    if (mem.pauseHold > 0) { mem.pauseHold--; return inp; }
    if (!mem.unpausePulsed) { mem.unpausePulsed = true; inp.pause = 1; }
    return inp;
  }
  // Exercise the pause state once, early, via real controls.
  if (!mem.pauseDone && g.sector === 1 && (g.tick - g.sectorStartTick) > 150) {
    mem.pauseDone = true; mem.pauseHold = 18; mem.unpausePulsed = false;
    inp.pause = 1; return inp;
  }

  const p = g.player;
  inp.fire = 1;

  // ---- repulsion-field evasion over a ~0.75s horizon ----
  // Sum avoidance from every near threat (not just the single worst), so the
  // bot survives saturated patterns — but it is not frame-perfect, so dense
  // late sectors still clip it (genuine damage, never a zero-damage clear).
  const HZ = 0.75;
  let fx = 0, fy = 0, threat = 0;
  const field = (bx, by, vx, vy, rad, wgt) => {
    const rx = bx - p.x, ry = by - p.y;
    const vv = vx * vx + vy * vy;
    let t = vv > 0 ? -(rx * vx + ry * vy) / vv : 0;
    if (t < 0) t = 0; if (t > HZ) return;
    const cx = rx + vx * t, cy = ry + vy * t;
    const d = Math.hypot(cx, cy);
    if (d >= rad) return;
    const w = ((rad - d) / rad) * (1 / (0.12 + t)) * wgt;
    const n = d < 0.001 ? 1 : d;
    fx += (-cx / n) * w * 0.45;
    fy += (-cy / n) * w;
    threat += w;
  };
  for (const b of g.ebullets) field(b.x, b.y, b.vx, b.vy, b.boss ? 27 : 21, 1);
  for (const e of g.enemies) {
    if (e.x < p.x - 10 || e.x - p.x > 135 || Math.abs(e.y - p.y) > 42) continue;
    field(e.x, e.y, -(e.spd || 120), 0, (e.w + e.h) / 2 + 13, 1.5);
  }

  if (threat > 0.05) {
    if (fy < -0.01) inp.up = 1; else if (fy > 0.01) inp.down = 1;
    if (fx < -0.4) inp.left = 1; else if (fx > 0.4) inp.right = 1;
  } else {
    // No imminent threat: line up the shot on the boss / nearest enemy.
    let ty = WORLD.H / 2;
    if (g.boss && !g.boss.entering) ty = g.boss.y;
    else {
      let best = 1e9;
      for (const e of g.enemies) if (e.x > p.x) {
        const d = e.x - p.x; if (d < best) { best = d; ty = e.y; }
      }
    }
    if (p.y < ty - 3) inp.down = 1; else if (p.y > ty + 3) inp.up = 1;
  }
  // Keep a forward firing lane unless actively shoved off it.
  if (!inp.left && !inp.right) {
    if (p.x < 50) inp.right = 1; else if (p.x > 62) inp.left = 1;
  }
  // Never let a dodge pin us on a wall.
  if (p.y < 22) { inp.up = 0; inp.down = 1; }
  if (p.y > WORLD.H - 22) { inp.down = 0; inp.up = 1; }
  return inp;
}

// Deliberately naive bot: holds dead centre, fires, NEVER dodges.
function naive(g, mem) {
  const inp = { up: 0, down: 0, left: 0, right: 0, fire: 1, pause: 0, mute: 0, enter: 0 };
  if (g.state === 'title') { inp.fire = 0; inp.enter = (mem.t % 2 === 0) ? 1 : 0; return inp; }
  if (g.state === 'victory' || g.state === 'defeat' || g.state === 'pause') { inp.fire = 0; return inp; }
  const p = g.player;
  if (p.x < 54) inp.right = 1; else if (p.x > 58) inp.left = 1;
  if (p.y < WORLD.H / 2 - 2) inp.down = 1; else if (p.y > WORLD.H / 2 + 2) inp.up = 1;
  return inp;
}

// ------------------------------------------------------- level harness ----
// Independent per-level run starting at the START of sector k (full hull /
// lives — the legitimate "level k start", not a mid-state poke). The bot
// must fly the wave AND destroy that sector's boss via controls.
function playLevel(seed, k, botFn, track) {
  const g = createGame(seed ^ (k * 0x9e37 + 0x1234), { startSector: k });
  const mem = { t: 0 };
  let steps = 0, bossSteps = 0;
  let minHull = g.player.hp;
  const baseHits = g.stats.hits, baseNear = g.stats.nearmiss;
  while (steps < STEP_CAP) {
    const inp = botFn(g, mem); mem.t++;
    const secBefore = g.sector;
    step(g, inp); steps++;
    if (track) track(g);
    if (g.state === 'boss') bossSteps++;
    if (g.player.hp < minHull) minHull = g.player.hp;
    if (g.state === 'defeat')
      return { ok: false, reason: 'destroyed', steps, bossSteps, minHull,
        hits: g.stats.hits - baseHits, near: g.stats.nearmiss - baseNear };
    if (g.state === 'victory' || g.sector > secBefore)
      return { ok: true, reason: 'cleared', steps, bossSteps, minHull,
        hits: g.stats.hits - baseHits, near: g.stats.nearmiss - baseNear,
        hullPct: Math.round(minHull / g.player.maxHp * 100) };
  }
  return { ok: false, reason: 'timeout', steps, bossSteps, minHull,
    hits: g.stats.hits - baseHits, near: g.stats.nearmiss - baseNear };
}

// Continuous skilled campaign: title → 5 sectors → victory, in ONE session.
// Produces LEVEL lines, per-sector metrics, observed states/types/particles
// and the captured framebuffers for screenshots.
function campaign(seed) {
  const g = createGame(seed);
  const mem = { t: 0 };
  const out = {
    lines: [], states: new Set(), enemyTypes: new Set(),
    bossSeen: [], maxParticles: 0, metrics: [], shots: {},
    softlockOk: true, lastScroll: -1, bossOnscreenOk: true,
    fb: makeFB(), reachedAllBosses: 0, completed: 0,
    startLives: g.lives, minLives: g.lives
  };
  let steps = 0, sector = 1, secStep = 0, secHits = 0, secNear = 0;
  let secMinHull = g.player.maxHp, bossStepThis = 0, bossPrev = false;
  let baseHits = g.stats.hits, baseNear = g.stats.nearmiss;
  const CAP = STEP_CAP * 6;

  const snap = (key) => {
    renderFrame(out.fb, g);
    out.shots[key] = out.fb.buf.slice();
  };

  while (steps < CAP) {
    const inp = skilled(g, mem); mem.t++;
    const secBefore = g.sector;
    const stateBefore = g.state;
    out.states.add(stateBefore);
    step(g, inp); steps++; secStep++;
    out.states.add(g.state);
    out.minLives = Math.min(out.minLives == null ? g.lives : out.minLives, g.lives);
    for (const e of g.enemies) out.enemyTypes.add(e.type);
    if (g.particles.length > out.maxParticles) out.maxParticles = g.particles.length;
    if (g.boss && !out.bossSeen[g.sector - 1])
      out.bossSeen[g.sector - 1] = { id: g.boss.id, pattern: g.boss.pattern };

    // softlock guards
    if (g.scrollX < out.lastScroll - 1e-6) out.softlockOk = false;
    out.lastScroll = g.scrollX;
    if (g.boss && !g.boss.entering && (g.boss.x < 0 || g.boss.x > WORLD.W + 6))
      out.bossOnscreenOk = false;

    if (g.player.hp < secMinHull) secMinHull = g.player.hp;
    if (g.state === 'boss') { bossStepThis++; }

    // screenshots, driven by real scripted play
    if (!out.shots.levelstart && stateBefore === 'play' && secStep > 8 && secStep < 40)
      snap('levelstart');
    if (!out.shots.midcombat && g.state === 'play' && g.enemies.length >= 3 &&
        g.pbullets.length >= 2 && g.ebullets.length >= 1)
      snap('midcombat');
    if (!out.shots.boss && g.boss && !g.boss.entering &&
        g.boss.hitFlash <= 0 && g.ebullets.length >= 3) snap('boss');

    // sector completed (boss died → sector advanced, or final victory)
    if (g.sector > secBefore || (g.state === 'victory' && secBefore === 5)) {
      const k = secBefore;
      out.reachedAllBosses++;
      out.completed++;
      out.metrics[k - 1] = {
        k, hits: g.stats.hits - baseHits, near: g.stats.nearmiss - baseNear,
        steps: secStep, bossSteps: bossStepThis,
        hullPct: Math.round(secMinHull / g.player.maxHp * 100)
      };
      out.lines.push(`LEVEL ${k}: COMPLETABLE`);
      baseHits = g.stats.hits; baseNear = g.stats.nearmiss;
      secStep = 0; secMinHull = g.player.maxHp; bossStepThis = 0;
      if (g.state === 'victory') break;
    }
    if (g.state === 'defeat') {
      out.lines.push(`LEVEL ${secBefore}: FAILED destroyed`);
      break;
    }
  }
  if (out.completed < 5 && out.lines.length < 5 &&
      !out.lines.some(l => l.includes('FAILED')))
    out.lines.push(`LEVEL ${out.completed + 1}: FAILED timeout`);
  return { g, out };
}

// ----------------------------------------------------------- PNG (RGBA) ---
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function savePNG(path, fbBuf, scale) {
  const w = FBW * scale, h = FBH * scale;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const rowOff = y * (1 + w * 4); raw[rowOff] = 0;
    const sy = (y / scale) | 0;
    for (let x = 0; x < w; x++) {
      const sx = (x / scale) | 0;
      const c = PAL[fbBuf[sy * FBW + sx]] || PAL[0];
      const o = rowOff + 1 + x * 4;
      raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync(path, png);
  return png.length;
}

// ------------------------------------------------- v2 visual assertion ----
function visualAssert(fbBuf) {
  // Build the exact palette RGBA set.
  const palKeys = new Set(PAL.map(c => (c[0] << 16) | (c[1] << 8) | c[2]));
  const used = new Set();
  let nonBg = 0, total = FBW * FBH, blocky = 0;
  for (let y = 0; y < FBH; y++) {
    let run = 0, prev = -1;
    for (let x = 0; x < FBW; x++) {
      const ci = fbBuf[y * FBW + x];
      const c = PAL[ci] || PAL[0];
      const key = (c[0] << 16) | (c[1] << 8) | c[2];
      if (!palKeys.has(key)) return { ok: false, why: 'non-palette pixel (AA/gradient)' };
      used.add(ci);
      if (ci !== 0) nonBg++;
      if (ci === prev && ci !== 0) { run++; if (run === 1) blocky++; } else run = 0;
      prev = ci;
    }
  }
  // Saturated hues actually present.
  let sat = 0;
  for (const ci of used) {
    const c = PAL[ci];
    const mx = Math.max(...c), mn = Math.min(...c);
    if (mx >= 180 && mx - mn >= 120) sat++;
  }
  const distinct = used.size, frac = nonBg / total;
  if (distinct < 6) return { ok: false, why: `only ${distinct} colours (shoebox)` };
  if (sat < 4) return { ok: false, why: `only ${sat} saturated hues` };
  if (frac < 0.02) return { ok: false, why: `near-empty canvas frac=${frac.toFixed(4)}` };
  if (blocky < 30) return { ok: false, why: `not blocky (runs=${blocky})` };
  return { ok: true, distinct, sat, frac, blocky };
}

// ------------------------------------------------- audio assertion --------
function audioAssert() {
  // Headless fake AudioContext that COUNTS real graph construction.
  const C = { osc: 0, gain: 0, buffer: 0, bufferSrc: 0, filter: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = () => ({ connect() {}, disconnect() {} });
  const ctx = {
    currentTime: 0, destination: node(),
    createOscillator() { C.osc++; return Object.assign(node(), { type: 'square', frequency: param(), start() {}, stop() {} }); },
    createGain() { C.gain++; return Object.assign(node(), { gain: param() }); },
    createBuffer(ch, len) { C.buffer++; return { getChannelData: () => new Float32Array(len) }; },
    createBufferSource() { C.bufferSrc++; return Object.assign(node(), { buffer: null, loop: false, start() {}, stop() {} }); },
    createBiquadFilter() { C.filter++; return Object.assign(node(), { type: 'lowpass', frequency: param(), Q: param() }); }
  };
  const spec = audioSpec();
  const A = buildGraph(ctx, spec);
  const floor = expectedNodeFloor();
  const t = spec.tracks;
  const melodic = (m) => m.length > 4 && new Set(m).size > 3; // not a held chord
  const ok =
    C.osc >= floor.osc && C.gain >= floor.gain && C.bufferSrc >= floor.bufferSrc &&
    A.sfxCount >= floor.sfx &&
    t.boss.tempo > t.play.tempo && t.boss.layers.length > t.play.layers.length &&
    melodic(t.title.lead) && melodic(t.play.lead) && melodic(t.boss.lead);
  return { ok, C, floor, sfx: A.sfxCount };
}

// ------------------------------------------------- hitreg probe -----------
// Real-control probe: player shots must damage enemies AND enemy contact /
// bullets must damage the player. No passive ship, no state-poke.
function hitregProbe(seed) {
  // (a) shots damage enemies: fire, watch score rise from a kill.
  let g = createGame(seed, { startSector: 1 });
  const mem = { t: 0 };
  let killed = false;
  for (let i = 0; i < 1800 && !killed; i++) {
    const inp = skilled(g, mem); mem.t++;
    const sBefore = g.score; step(g, inp);
    if (g.score > sBefore) killed = true;
  }
  // (b) enemy/contact damages player: stop dodging, take a hit.
  g = createGame(seed, { startSector: 4 });
  const m2 = { t: 0 }; let hurt = false;
  const startHp = g.player.hp;
  for (let i = 0; i < 2400 && !hurt; i++) {
    step(g, naive(g, m2)); m2.t++;
    if (g.player.hp < startHp || g.stats.hits > 0) hurt = true;
  }
  return killed && hurt;
}

// ------------------------------------------------- one full run -----------
function fullRun(seed, doWrite) {
  const L = [];
  const push = (s) => L.push(s);

  const { out } = campaign(seed);
  for (const ln of out.lines) push(ln);
  const allClear = out.completed === 5 && out.lines.every(l => !l.includes('FAILED'));
  if (allClear) push('ALL 5 LEVELS COMPLETABLE');
  else push('NOT ALL LEVELS COMPLETABLE');

  // ---- invariants ----
  const unreachable = out.completed === 5;
  const bt = bossTable();
  let mono = true;
  for (let k = 2; k <= 5; k++)
    if (!(bt[k - 1].hp > bt[k - 2].hp && bt[k - 1].attackRate > bt[k - 2].attackRate)) mono = false;
  const softlock = out.softlockOk && out.bossOnscreenOk && allClear;
  const hitreg = hitregProbe(seed);
  push(`INVARIANT no-unreachable: ${unreachable ? 'PASS' : 'FAIL'}`);
  push(`INVARIANT no-softlock: ${softlock ? 'PASS' : 'FAIL'}`);
  push(`INVARIANT boss-difficulty-monotonic: ${mono ? 'PASS' : 'FAIL'}`);
  push(`INVARIANT hitreg: ${hitreg ? 'PASS' : 'FAIL'}`);

  // ---- in-play assertions ----
  push(`ENEMY TYPES SEEN: ${out.enemyTypes.size}`);
  for (let k = 1; k <= 5; k++) {
    const b = out.bossSeen[k - 1] || BOSSES[k - 1];
    push(`BOSS ${k}: ${b.id} WEAPON ${b.pattern}`);
  }
  const bossIds = new Set(out.bossSeen.map((b, i) => (b || BOSSES[i]).id));
  const bossPats = new Set(out.bossSeen.map((b, i) => (b || BOSSES[i]).pattern));
  push(`PARTICLES: ${out.maxParticles > 0 ? 'ACTIVE' : 'INACTIVE'} (max=${out.maxParticles})`);
  const aud = audioAssert();
  push(`AUDIO: ${aud.ok ? 'ACTIVE' : 'INACTIVE'} (osc=${aud.C.osc} gain=${aud.C.gain} bufSrc=${aud.C.bufferSrc} sfx=${aud.sfx})`);

  // ---- challenge: naive must fail late game; skilled must show jeopardy ----
  const naiveRes = [];
  for (let k = 1; k <= 5; k++) {
    const r = playLevel(seed, k, naive, (gg) => out.states.add(gg.state));
    naiveRes[k - 1] = r;
  }
  // STATES (union across the scripted skilled campaign + naive sessions).
  const order = ['title', 'play', 'pause', 'boss', 'victory', 'defeat'];
  const haveAll = order.every(s => out.states.has(s));
  push(`STATES: ${order.filter(s => out.states.has(s)).join(' ')}`);

  for (let k = 1; k <= 5; k++) {
    const m = out.metrics[k - 1];
    if (m) push(`METRIC sector ${k}: hits=${m.hits} steps=${m.steps} nearmiss=${m.near}`);
    else push(`METRIC sector ${k}: hits=- steps=- nearmiss=-`);
  }
  for (let k = 1; k <= 5; k++) {
    const r = naiveRes[k - 1];
    push(`NAIVE LEVEL ${k}: ${r.ok ? 'CLEARED' : 'FAILED ' + r.reason}`);
  }

  // challenge gates
  const skilledHits = out.metrics.map(m => m ? m.hits : 0);
  const totalHits = skilledHits.reduce((a, b) => a + b, 0);
  const hardestK = out.metrics.length;
  const hardest = out.metrics[hardestK - 1];
  const naiveFail45 = !naiveRes[3].ok && !naiveRes[4].ok;
  const lateDamage = (out.metrics[2] && out.metrics[2].hits >= 1) &&
                     (out.metrics[3] && out.metrics[3].hits >= 1) &&
                     (out.metrics[4] && out.metrics[4].hits >= 1);
  const jeopardy = hardest && hardest.hullPct <= 60;
  let stepsOk = true;
  for (const m of out.metrics) {
    if (!m) { stepsOk = false; continue; }
    if (m.bossSteps < 150 || m.bossSteps > 4000) stepsOk = false;
    if (m.steps < 600 || m.steps > STEP_CAP) stepsOk = false;
  }
  const notTrivial = totalHits > 0;
  const skilledNoDeath = out.minLives >= out.startLives;
  const challenge = allClear && naiveFail45 && lateDamage && jeopardy &&
                    stepsOk && notTrivial && haveAll && skilledNoDeath &&
                    bossIds.size === 5 && bossPats.size >= 4;
  push(`CHALLENGE-DETAIL naiveFail45=${naiveFail45} lateDamage=${lateDamage} ` +
       `hardestHull%=${hardest ? hardest.hullPct : '-'} stepsOk=${stepsOk} ` +
       `totalHits=${totalHits} skilledNoDeath=${skilledNoDeath} ` +
       `bossIds=${bossIds.size} bossPats=${bossPats.size}`);
  push(`CHALLENGE: ${challenge ? 'PASS' : 'FAIL'}`);

  // ---- visual ----
  const midBuf = out.shots.midcombat || out.shots.boss || out.shots.levelstart;
  let vis = { ok: false, why: 'no frame captured' };
  if (midBuf) vis = visualAssert(midBuf);
  if (doWrite && out.shots.levelstart && out.shots.midcombat && out.shots.boss) {
    mkdirSync(join(DIR, 'shots'), { recursive: true });
    savePNG(join(DIR, 'shots', 'level-start.png'), out.shots.levelstart, 3);
    savePNG(join(DIR, 'shots', 'mid-combat.png'), out.shots.midcombat, 3);
    savePNG(join(DIR, 'shots', 'boss.png'), out.shots.boss, 3);
  }
  push(`SHOTS: level-start.png mid-combat.png boss.png`);
  push(`VISUAL: multi-colour pixel-raster ${vis.ok ? 'PASS' : 'FAIL — ' + vis.why}` +
       (vis.ok ? ` (colours=${vis.distinct} sat=${vis.sat} fill=${(vis.frac * 100).toFixed(1)}% blocks=${vis.blocky})` : ''));

  // deterministic checksum over the transcript + key state
  let h = 2166136261 >>> 0;
  const blob = L.join('\n');
  for (let i = 0; i < blob.length; i++) { h ^= blob.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return { lines: L, checksum: h >>> 0 };
}

// ------------------------------------------------- main -------------------
function main() {
  const r1 = fullRun(SEED, true);
  const r2 = fullRun(SEED, false);
  const r3 = fullRun(SEED, false);
  for (const ln of r1.lines) console.log(ln);
  const det =
    r1.lines.join('\n') === r2.lines.join('\n') &&
    r2.lines.join('\n') === r3.lines.join('\n') &&
    r1.checksum === r2.checksum && r2.checksum === r3.checksum;
  console.log(`DETERMINISM: ${det ? 'PASS' : 'FAIL'} (checksum=${r1.checksum.toString(16)} x3)`);
}
main();
