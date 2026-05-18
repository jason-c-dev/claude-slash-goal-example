// VOID LANCE v1 — presentation-only vector renderer.
// STROKE/LINE PRIMITIVES ONLY. Single hue (phosphor green) on black.
// No fillRect, no fillText, no fill(), no drawImage, no gradients-as-fill.
// Reads engine state + g.events (presentation cue buffer); never writes back.

export const HUE = '#33ff66';
const TWO_PI = Math.PI * 2;

// Deterministic starfield (presentation only).
function makeStars() {
  let s = 0x9e3779b9 >>> 0;
  const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const a = [];
  for (let i = 0; i < 70; i++) a.push({ x: r() * 960, y: r() * 540, sp: 20 + r() * 90, b: 0.2 + r() * 0.6 });
  return a;
}

export function createFx() {
  return { particles: [], shake: 0, flash: 0, vignette: 0, stars: makeStars(), banner: null, t: 0, _seen: -1 };
}

function spawnBurst(fx, x, y, n, spd, life) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TWO_PI + (i * 2.39996);
    const v = spd * (0.4 + ((i * 97) % 100) / 100 * 0.6);
    fx.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, kind: 'shard' });
  }
}

export function updateFx(fx, g, dt = 1 / 60) {
  fx.t += dt;
  // drain presentation cues
  for (const ev of g.events) {
    if (ev.type === 'shot') fx.particles.push({ x: ev.x, y: ev.y, vx: 60, vy: 0, life: 5, max: 5, kind: 'muzzle' });
    else if (ev.type === 'spark') spawnBurst(fx, ev.x, ev.y, 4, 90, 9);
    else if (ev.type === 'bosshit') spawnBurst(fx, ev.x, ev.y, 5, 110, 11);
    else if (ev.type === 'explosion') { spawnBurst(fx, ev.x, ev.y, 14, 150, 26); fx.shake = Math.max(fx.shake, ev.size > 20 ? 9 : 4); fx.flash = Math.min(1, fx.flash + 0.25); }
    else if (ev.type === 'hit') { fx.shake = Math.max(fx.shake, 7); fx.vignette = 1; fx.flash = Math.min(1, fx.flash + 0.3); }
    else if (ev.type === 'bossdeath') { spawnBurst(fx, ev.x, ev.y, 40, 230, 52); fx.shake = 16; fx.flash = 1; }
    else if (ev.type === 'bosswarn') fx.banner = { text: 'WARNING', t: 90 };
    else if (ev.type === 'sectorstart') fx.banner = { text: 'SECTOR ' + ev.size, t: 90 };
    else if (ev.type === 'sectorclear') fx.banner = { text: 'SECTOR CLEAR', t: 100 };
  }
  for (const p of fx.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy *= 0.96; p.life--;
  }
  fx.particles = fx.particles.filter((p) => p.life > 0);
  if (fx.particles.length > 600) fx.particles.splice(0, fx.particles.length - 600);
  fx.shake *= 0.86; fx.flash *= 0.85; fx.vignette *= 0.92;
  if (fx.banner) { fx.banner.t--; if (fx.banner.t <= 0) fx.banner = null; }
  const moving = (g.state === 'play' || g.state === 'boss');
  for (const st of fx.stars) { if (moving) st.x -= st.sp * dt; if (st.x < 0) { st.x += 960; } }
}

// --- minimal vector stroke font (segments in a 0..1 box) ---
const F = {
  A: [[0,1,.5,0],[.5,0,1,1],[.2,.6,.8,.6]], B: [[0,0,0,1],[0,0,.8,.2],[.8,.2,0,.5],[0,.5,.9,.75],[.9,.75,0,1]],
  C: [[1,.15,.5,0],[.5,0,0,.3],[0,.3,0,.7],[0,.7,.5,1],[.5,1,1,.85]], D: [[0,0,0,1],[0,0,.7,.25],[.7,.25,.7,.75],[.7,.75,0,1]],
  E: [[1,0,0,0],[0,0,0,1],[0,1,1,1],[0,.5,.7,.5]], F: [[1,0,0,0],[0,0,0,1],[0,.5,.7,.5]],
  G: [[1,.15,.4,0],[.4,0,0,.4],[0,.4,0,.7],[0,.7,.5,1],[.5,1,1,.8],[1,.8,1,.55],[1,.55,.6,.55]],
  H: [[0,0,0,1],[1,0,1,1],[0,.5,1,.5]], I: [[.5,0,.5,1],[.2,0,.8,0],[.2,1,.8,1]],
  J: [[1,0,1,.8],[1,.8,.5,1],[.5,1,0,.75]], K: [[0,0,0,1],[1,0,0,.5],[0,.5,1,1]],
  L: [[0,0,0,1],[0,1,1,1]], M: [[0,1,0,0],[0,0,.5,.5],[.5,.5,1,0],[1,0,1,1]],
  N: [[0,1,0,0],[0,0,1,1],[1,1,1,0]], O: [[.5,0,0,.35],[0,.35,0,.65],[0,.65,.5,1],[.5,1,1,.65],[1,.65,1,.35],[1,.35,.5,0]],
  P: [[0,1,0,0],[0,0,.9,.2],[.9,.2,0,.5]], Q: [[.5,0,0,.35],[0,.35,0,.65],[0,.65,.5,1],[.5,1,1,.65],[1,.65,1,.35],[1,.35,.5,0],[.6,.7,1,1]],
  R: [[0,1,0,0],[0,0,.9,.2],[.9,.2,0,.5],[0,.5,1,1]], S: [[1,.15,.4,0],[.4,0,0,.3],[0,.3,1,.7],[1,.7,.6,1],[.6,1,0,.85]],
  T: [[0,0,1,0],[.5,0,.5,1]], U: [[0,0,0,.7],[0,.7,.5,1],[.5,1,1,.7],[1,.7,1,0]],
  V: [[0,0,.5,1],[.5,1,1,0]], W: [[0,0,.25,1],[.25,1,.5,.4],[.5,.4,.75,1],[.75,1,1,0]],
  X: [[0,0,1,1],[1,0,0,1]], Y: [[0,0,.5,.5],[1,0,.5,.5],[.5,.5,.5,1]], Z: [[0,0,1,0],[1,0,0,1],[0,1,1,1]],
  0:[[.5,0,0,.35],[0,.35,0,.65],[0,.65,.5,1],[.5,1,1,.65],[1,.65,1,.35],[1,.35,.5,0],[0,1,1,0]],
  1:[[.3,.2,.5,0],[.5,0,.5,1],[.2,1,.8,1]], 2:[[0,.2,.5,0],[.5,0,1,.3],[1,.3,0,1],[0,1,1,1]],
  3:[[0,0,1,0],[1,0,.4,.45],[.4,.45,1,.7],[1,.7,.5,1],[.5,1,0,.8]], 4:[[.7,1,.7,0],[.7,0,0,.7],[0,.7,1,.7]],
  5:[[1,0,0,0],[0,0,0,.45],[0,.45,.8,.5],[.8,.5,1,.75],[1,.75,.5,1],[.5,1,0,.85]],
  6:[[.9,.1,.4,0],[.4,0,0,.5],[0,.5,0,.8],[0,.8,.5,1],[.5,1,1,.75],[1,.75,.5,.55],[.5,.55,0,.7]],
  7:[[0,0,1,0],[1,0,.4,1]], 8:[[.5,0,0,.25],[0,.25,.5,.5],[.5,.5,1,.25],[1,.25,.5,0],[.5,.5,0,.75],[0,.75,.5,1],[.5,1,1,.75],[1,.75,.5,.5]],
  9:[[1,.5,.5,.45],[.5,.45,0,.25],[0,.25,.5,0],[.5,0,1,.2],[1,.2,1,.6],[1,.6,.4,1]],
  '/':[[1,0,0,1]], ':':[[.5,.25,.5,.35],[.5,.65,.5,.75]], '-':[[.1,.5,.9,.5]], '.':[[.4,.9,.6,.9]], '%':[[0,0,1,1],[.1,.15,.25,.15],[.75,.85,.9,.85]], ' ':[],
};
function strokeText(ctx, str, x, y, s) {
  str = String(str).toUpperCase();
  const cw = s * 0.72;
  for (let i = 0; i < str.length; i++) {
    const segs = F[str[i]] || F[' '];
    for (const seg of segs) {
      ctx.beginPath();
      ctx.moveTo(x + i * cw + seg[0] * s * 0.6, y + seg[1] * s);
      ctx.lineTo(x + i * cw + seg[2] * s * 0.6, y + seg[3] * s);
      ctx.stroke();
    }
  }
}

function poly(ctx, pts, cx, cy, rot) {
  rot = rot || 0;
  const c = Math.cos(rot), sn = Math.sin(rot);
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const px = pts[i][0], py = pts[i][1];
    const X = cx + px * c - py * sn, Y = cy + px * sn + py * c;
    if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
  }
  ctx.closePath();
  ctx.stroke();
}

// distinct wireframe vertex geometry per archetype
const SHAPES = {
  drone: [[-10,0],[8,-7],[12,0],[8,7]],
  weaver: [[-12,0],[-2,-9],[12,0],[-2,9]],
  arc: [[-12,-8],[14,0],[-12,8],[-4,0]],
  tank: [[-22,-14],[18,-18],[26,0],[18,18],[-22,14],[-14,0]],
  darter: [[-9,0],[9,-5],[6,0],[9,5]],
  gunner: [[-14,-10],[10,-10],[16,0],[10,10],[-14,10],[-8,0]],
};
const BOSS_SHAPES = {
  SENTINEL: [[-34,-30],[40,-12],[52,0],[40,12],[-34,30],[-18,0]],
  WARDEN: null, // ring drawn with arcs
  'HIVE-MIND': null, // pulsing orb arcs
  DREADNOUGHT: [[-40,-34],[-10,-34],[-10,-20],[40,-20],[40,20],[-10,20],[-10,34],[-40,34]],
  ANNIHILATOR: [[-38,0],[-14,-14],[-10,-38],[6,-14],[34,-22],[16,0],[34,22],[6,14],[-10,38],[-14,14]],
};

function glowStroke(ctx, fn) {
  ctx.save();
  ctx.globalAlpha = 0.18; ctx.lineWidth = 5; fn();
  ctx.restore();
  ctx.lineWidth = 1.4; fn();
}

export function draw(ctx, fx, g, W = 960, H = 540) {
  ctx.save();
  ctx.strokeStyle = HUE;
  ctx.lineWidth = 1.4;
  const sh = fx.shake;
  if (sh > 0.3) ctx.translate((((fx.t * 130) % 2) - 1) * sh, (((fx.t * 91) % 2) - 1) * sh);

  // starfield (short strokes, varied brightness — single hue)
  for (const st of fx.stars) {
    ctx.globalAlpha = st.b;
    ctx.beginPath(); ctx.moveTo(st.x, st.y); ctx.lineTo(st.x + 2.2, st.y); ctx.stroke();
  }
  ctx.globalAlpha = 1;

  if (g.state === 'title') {
    glowStroke(ctx, () => strokeText(ctx, 'VOID LANCE', W / 2 - 168, 150, 42));
    strokeText(ctx, 'VECTOR MK-I', W / 2 - 96, 210, 18);
    strokeText(ctx, 'ARROWS / WASD  MOVE', W / 2 - 150, 300, 16);
    strokeText(ctx, 'SPACE  FIRE   P  PAUSE   M  MUTE', W / 2 - 250, 330, 16);
    strokeText(ctx, 'PRESS ENTER TO LAUNCH', 320 + Math.sin(fx.t * 3) * 0, 410, 20);
    poly(ctx, [[-22,0],[16,-12],[24,0],[16,12]], W / 2, 480, Math.sin(fx.t) * 0.1);
    ctx.restore();
    return;
  }
  if (g.state === 'victory' || g.state === 'defeat') {
    const t = g.state === 'victory' ? 'VICTORY' : 'SHIP DESTROYED';
    glowStroke(ctx, () => strokeText(ctx, t, W / 2 - t.length * 16, 200, 44));
    strokeText(ctx, 'SCORE ' + g.score, W / 2 - 80, 280, 22);
    strokeText(ctx, 'PRESS ENTER', W / 2 - 80, 360, 18);
    for (const p of fx.particles) { ctx.globalAlpha = p.life / p.max; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.02, p.y - p.vy * 0.02); ctx.stroke(); }
    ctx.restore();
    return;
  }

  // ---- playfield ----
  const p = g.player;
  // player ship (wireframe), blink when invulnerable
  if (p && p.alive && !(p.invuln > 0 && (g.frame >> 2) & 1)) {
    glowStroke(ctx, () => poly(ctx, [[-13,-9],[15,0],[-13,9],[-6,0]], p.x, p.y));
    // engine flicker
    ctx.globalAlpha = 0.5 + ((g.frame % 3) * 0.16);
    ctx.beginPath(); ctx.moveTo(p.x - 13, p.y); ctx.lineTo(p.x - 24 - (g.frame % 4), p.y); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  for (const e of g.enemies) {
    const s = SHAPES[e.type] || SHAPES.drone;
    ctx.globalAlpha = 1;
    poly(ctx, s, e.x, e.y, e.type === 'darter' ? e.t * 0.2 : 0);
    if (e.type === 'gunner') { ctx.beginPath(); ctx.arc(e.x, e.y, 4, 0, TWO_PI); ctx.stroke(); }
  }

  const b = g.boss;
  if (b && b.alive) {
    const bs = BOSS_SHAPES[b.id];
    if (bs) {
      glowStroke(ctx, () => poly(ctx, bs, b.x, b.y, b.id === 'ANNIHILATOR' ? b.t * 0.03 : 0));
    } else if (b.id === 'WARDEN') {
      glowStroke(ctx, () => { ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TWO_PI); ctx.stroke(); });
      for (let i = 0; i < 8; i++) { const a = b.t * 0.04 + i / 8 * TWO_PI; ctx.beginPath(); ctx.moveTo(b.x + Math.cos(a) * 14, b.y + Math.sin(a) * 14); ctx.lineTo(b.x + Math.cos(a) * b.r, b.y + Math.sin(a) * b.r); ctx.stroke(); }
    } else { // HIVE-MIND pulsing orb
      const pr = b.r + Math.sin(b.t * 0.15) * 6;
      glowStroke(ctx, () => { ctx.beginPath(); ctx.arc(b.x, b.y, pr, 0, TWO_PI); ctx.stroke(); });
      ctx.beginPath(); ctx.arc(b.x, b.y, pr * 0.55, 0, TWO_PI); ctx.stroke();
    }
  }

  ctx.globalAlpha = 1;
  for (const pb of g.pbullets) { ctx.beginPath(); ctx.moveTo(pb.x, pb.y); ctx.lineTo(pb.x + 8, pb.y); ctx.stroke(); }
  for (const eb of g.ebullets) { ctx.beginPath(); ctx.arc(eb.x, eb.y, 2.4, 0, TWO_PI); ctx.stroke(); }

  for (const pt of fx.particles) {
    ctx.globalAlpha = Math.max(0, pt.life / pt.max);
    ctx.beginPath(); ctx.moveTo(pt.x, pt.y); ctx.lineTo(pt.x - pt.vx * 0.03, pt.y - pt.vy * 0.03); ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // damage vignette (stroked frame, intensity = vignette)
  if (fx.vignette > 0.05) {
    ctx.save(); ctx.globalAlpha = fx.vignette * 0.7; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(2, 2); ctx.lineTo(W - 2, 2); ctx.lineTo(W - 2, H - 2); ctx.lineTo(2, H - 2); ctx.closePath(); ctx.stroke();
    ctx.restore();
  }
  if (fx.flash > 0.05) {
    ctx.save(); ctx.globalAlpha = Math.min(0.5, fx.flash); ctx.lineWidth = 60;
    ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke(); ctx.restore();
  }

  // ---- HUD ----
  ctx.globalAlpha = 1; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(20, 22); ctx.lineTo(220, 22); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(20, 22); ctx.lineTo(20 + 200 * Math.max(0, p ? p.hp / p.maxHp : 0), 22); ctx.lineTo(20 + 200 * Math.max(0, p ? p.hp / p.maxHp : 0), 30); ctx.lineTo(20, 30); ctx.closePath(); ctx.stroke();
  strokeText(ctx, 'HULL', 20, 34, 12);
  strokeText(ctx, 'SCORE ' + g.score, 360, 22, 14);
  strokeText(ctx, 'SECTOR ' + g.sector + '/5', 640, 22, 14);
  strokeText(ctx, 'SHIPS ' + g.lives, 820, 22, 14);

  if (b && b.alive) {
    strokeText(ctx, b.id, W / 2 - b.id.length * 7, H - 44, 14);
    ctx.beginPath(); ctx.moveTo(W / 2 - 200, H - 24); ctx.lineTo(W / 2 + 200, H - 24); ctx.stroke();
    const w = 400 * Math.max(0, b.hp / b.maxHp);
    ctx.beginPath(); ctx.moveTo(W / 2 - 200, H - 24); ctx.lineTo(W / 2 - 200 + w, H - 24); ctx.lineTo(W / 2 - 200 + w, H - 16); ctx.lineTo(W / 2 - 200, H - 16); ctx.closePath(); ctx.stroke();
  } else if (g.state === 'play') {
    const prog = Math.min(1, g.sectorFrame / (540 + g.sector * 96));
    ctx.beginPath(); ctx.moveTo(W / 2 - 180, H - 20); ctx.lineTo(W / 2 - 180 + 360 * prog, H - 20); ctx.stroke();
  }

  if (fx.banner) {
    const bt = fx.banner.text;
    glowStroke(ctx, () => strokeText(ctx, bt, W / 2 - bt.length * 11, H / 2 - 40, 30));
  }
  if (g.state === 'pause') {
    strokeText(ctx, 'PAUSED', W / 2 - 60, H / 2, 28);
  }
  ctx.restore();
}
