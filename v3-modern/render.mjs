// VOID LANCE — v3 modern. Presentation renderer (read-only over engine state).
// Pure draw: no gameplay mutation. Works against a real 2D context in the
// browser shell and against a software/audit context in the headless harness.
// An optional `fx` metrics sink records what was actually drawn so the
// characteristic visual assertion is proven from real draw activity.

import { W, H, BAND, BOSS_DEFS } from './engine.mjs';

function srnd(s) {
  return function () {
    s |= 0; s = (s + 0x9e3779b9) | 0;
    let t = Math.imul(s ^ (s >>> 16), 0x21f0aaad);
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97);
    return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
  };
}

// 5 parallax depth layers + drifting nebula, deterministically generated.
export function createRenderState(seed) {
  const r = srnd(seed >>> 0);
  const layers = [];
  const defs = [
    { n: 60, spd: 0.10, size: 1.0, a: 0.30, c: '#5566aa' },
    { n: 50, spd: 0.22, size: 1.3, a: 0.45, c: '#7d8fce' },
    { n: 42, spd: 0.42, size: 1.7, a: 0.62, c: '#a9bdf2' },
    { n: 30, spd: 0.72, size: 2.3, a: 0.82, c: '#dce8ff' },
    { n: 18, spd: 1.15, size: 3.0, a: 1.00, c: '#ffffff' },
  ];
  for (const d of defs) {
    const stars = [];
    for (let i = 0; i < d.n; i++) {
      stars.push({ x: r() * W, y: r() * H, s: d.size * (0.6 + r() * 0.8),
        tw: r() * 6.28 });
    }
    layers.push({ ...d, stars });
  }
  const nebula = [];
  for (let i = 0; i < 5; i++) {
    nebula.push({
      x: r() * W, y: r() * H, rad: 130 + r() * 200,
      hue: 200 + r() * 130, a: 0.05 + r() * 0.07, spd: 0.05 + r() * 0.08,
    });
  }
  const shoot = [];
  for (let i = 0; i < 4; i++) {
    shoot.push({ x: r() * W, y: r() * H * 0.7, len: 60 + r() * 80,
      t: r() * 9, period: 7 + r() * 9, vx: -460 - r() * 220 });
  }
  return { layers, nebula, shoot, seed: seed >>> 0 };
}

const NOFX = {
  parallaxLayer() {}, particle() {}, additive() {}, glow() {}, entity() {},
};

function shade(ctx, on) {
  if (on) { ctx.globalCompositeOperation = 'lighter'; }
  else { ctx.globalCompositeOperation = 'source-over'; }
}

// ---- entity silhouettes -------------------------------------------------
function drawShip(ctx, p, t, fx) {
  ctx.save();
  ctx.translate(p.x, p.y);
  // engine flame (animated)
  const fl = 16 + Math.sin(t * 30) * 6 + (p._thrust || 0) * 14;
  shade(ctx, true); fx.additive(); fx.glow();
  const fg = ctx.createLinearGradient(-12 - fl, 0, -12, 0);
  fg.addColorStop(0, 'rgba(120,200,255,0)');
  fg.addColorStop(0.5, 'rgba(120,210,255,0.7)');
  fg.addColorStop(1, 'rgba(220,245,255,0.95)');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.moveTo(-12, -7); ctx.lineTo(-12 - fl, 0); ctx.lineTo(-12, 7);
  ctx.closePath(); ctx.fill();
  shade(ctx, false);
  // hull
  ctx.fillStyle = '#cfe6ff';
  ctx.strokeStyle = '#8fb8e8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(22, 0); ctx.lineTo(2, -10); ctx.lineTo(-12, -8);
  ctx.lineTo(-8, 0); ctx.lineTo(-12, 8); ctx.lineTo(2, 10);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#3aa0ff';
  ctx.beginPath(); ctx.arc(2, 0, 4, 0, 6.2832); ctx.fill();
  if (p.invuln > 0 && (((t * 30) | 0) % 2 === 0)) {
    ctx.strokeStyle = 'rgba(160,220,255,0.7)';
    ctx.beginPath(); ctx.arc(0, 0, 22, 0, 6.2832); ctx.stroke();
  }
  ctx.restore();
  fx.entity();
}

const ENEMY_COL = {
  drone: '#7be0a0', weaver: '#ffd166', arc: '#ff8cc6', tank: '#c8804f',
  darter: '#7fdfff', gunner: '#ff7b6b', striker: '#d98cff',
};
function drawEnemy(ctx, e, fx) {
  ctx.save();
  ctx.translate(e.x, e.y);
  const c = ENEMY_COL[e.type] || '#fff';
  ctx.fillStyle = c;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  switch (e.type) {
    case 'drone':
      ctx.moveTo(-e.r, -8); ctx.lineTo(e.r, 0); ctx.lineTo(-e.r, 8);
      ctx.lineTo(-e.r * 0.5, 0); ctx.closePath(); break;
    case 'weaver':
      ctx.moveTo(0, -e.r); ctx.lineTo(e.r, 0); ctx.lineTo(0, e.r);
      ctx.lineTo(-e.r, 0); ctx.closePath(); break;
    case 'arc':
      ctx.moveTo(e.r, 0);
      for (let i = 1; i < 7; i++) {
        const a = (i / 7) * 6.2832;
        ctx.lineTo(Math.cos(a) * e.r, Math.sin(a) * e.r * 0.7);
      }
      ctx.closePath(); break;
    case 'tank':
      ctx.rect(-e.r, -e.r * 0.7, e.r * 2, e.r * 1.4); break;
    case 'darter':
      ctx.moveTo(-e.r, -e.r); ctx.lineTo(e.r, 0); ctx.lineTo(-e.r, e.r);
      ctx.closePath(); break;
    case 'gunner':
      ctx.moveTo(-e.r, -e.r); ctx.lineTo(e.r * 0.6, -e.r * 0.5);
      ctx.lineTo(e.r, 0); ctx.lineTo(e.r * 0.6, e.r * 0.5);
      ctx.lineTo(-e.r, e.r); ctx.closePath(); break;
    case 'striker':
      ctx.moveTo(e.r, 0); ctx.lineTo(0, -e.r); ctx.lineTo(-e.r * 0.6, 0);
      ctx.lineTo(0, e.r); ctx.closePath(); break;
    default:
      ctx.arc(0, 0, e.r, 0, 6.2832);
  }
  ctx.fill(); ctx.stroke();
  // glow core
  shade(ctx, true); fx.additive(); fx.glow();
  ctx.fillStyle = c;
  ctx.globalAlpha = 0.5;
  ctx.beginPath(); ctx.arc(0, 0, e.r * 0.55, 0, 6.2832); ctx.fill();
  ctx.globalAlpha = 1;
  shade(ctx, false);
  ctx.restore();
  fx.entity();
}

function drawBoss(ctx, b, fx) {
  ctx.save();
  ctx.translate(b.x, b.y);
  const R = b.r;
  ctx.strokeStyle = '#ffd0d0';
  ctx.lineWidth = 3;
  ctx.fillStyle = '#5a2030';
  switch (b.sil) {
    case 'arrow':
      ctx.beginPath();
      ctx.moveTo(-R, -R); ctx.lineTo(R, 0); ctx.lineTo(-R, R);
      ctx.lineTo(-R * 0.4, 0); ctx.closePath();
      ctx.fillStyle = '#7a2a3a'; ctx.fill(); ctx.stroke();
      break;
    case 'ring':
      ctx.beginPath(); ctx.arc(0, 0, R, 0, 6.2832); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, R * 0.62, 0, 6.2832); ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = b.t * 1.3 + i / 8 * 6.2832;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * R * 0.62, Math.sin(a) * R * 0.62);
        ctx.lineTo(Math.cos(a) * R, Math.sin(a) * R);
        ctx.stroke();
      }
      break;
    case 'orb':
      ctx.beginPath();
      ctx.arc(0, 0, R * (0.86 + Math.sin(b.t * 4) * 0.12), 0, 6.2832);
      ctx.fillStyle = '#5a2540'; ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, R * 0.4, 0, 6.2832); ctx.stroke();
      break;
    case 'fortress':
      ctx.beginPath();
      ctx.rect(-R, -R * 0.8, R * 2, R * 1.6);
      ctx.fillStyle = '#4a2838'; ctx.fill(); ctx.stroke();
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.rect(-R - 8, i * R * 0.5 - 8, 14, 16);
        ctx.fill(); ctx.stroke();
      }
      break;
    case 'starcore':
      ctx.beginPath();
      for (let i = 0; i < 12; i++) {
        const a = b.t * 0.6 + i / 12 * 6.2832;
        const rr = i % 2 ? R * 0.5 : R;
        const fn = i === 0 ? 'moveTo' : 'lineTo';
        ctx[fn](Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fillStyle = '#5a2030'; ctx.fill(); ctx.stroke();
      break;
  }
  // additive core glow
  shade(ctx, true); fx.additive(); fx.glow();
  const gg = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 1.4);
  gg.addColorStop(0, 'rgba(255,140,160,0.55)');
  gg.addColorStop(1, 'rgba(255,80,120,0)');
  ctx.fillStyle = gg;
  ctx.beginPath(); ctx.arc(0, 0, R * 1.4, 0, 6.2832); ctx.fill();
  shade(ctx, false);
  ctx.restore();
  fx.entity();
}

function drawBullet(ctx, bl, col, fx) {
  shade(ctx, true); fx.additive(); fx.glow();
  const g = ctx.createRadialGradient(bl.x, bl.y, 0, bl.x, bl.y, bl.r * 3);
  g.addColorStop(0, col);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(bl.x, bl.y, bl.r * 3, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(bl.x, bl.y, bl.r * 0.8, 0, 6.2832); ctx.fill();
  shade(ctx, false);
}

// ---- background ---------------------------------------------------------
function drawBackground(ctx, g, rs, fx) {
  ctx.fillStyle = '#04060f';
  ctx.fillRect(0, 0, W, H);
  // nebula
  shade(ctx, true); fx.additive();
  for (const nb of rs.nebula) {
    const nx = ((nb.x - g.scroll * nb.spd) % (W + 400) + (W + 400)) % (W + 400) - 200;
    const gr = ctx.createRadialGradient(nx, nb.y, 0, nx, nb.y, nb.rad);
    gr.addColorStop(0, `hsla(${nb.hue},70%,55%,${nb.a})`);
    gr.addColorStop(1, 'hsla(240,70%,10%,0)');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(nx, nb.y, nb.rad, 0, 6.2832); ctx.fill();
  }
  shade(ctx, false);
  // parallax star layers
  for (let li = 0; li < rs.layers.length; li++) {
    const L = rs.layers[li];
    ctx.fillStyle = L.c;
    ctx.globalAlpha = L.a;
    for (const st of L.stars) {
      let sx = (st.x - g.scroll * L.spd) % (W + 20);
      if (sx < 0) sx += W + 20;
      sx -= 10;
      const tw = 0.65 + 0.35 * Math.sin(g.time * 3 + st.tw);
      const s = st.s * tw;
      ctx.fillRect(sx - s / 2, st.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    fx.parallaxLayer(li);
  }
  // shooting stars
  shade(ctx, true); fx.additive();
  for (const sh of rs.shoot) {
    const phase = (g.time + sh.t) % sh.period;
    if (phase < 1.1) {
      const px = sh.x + sh.vx * phase;
      const py = sh.y + 120 * phase;
      const grd = ctx.createLinearGradient(px, py, px + sh.len, py - sh.len * 0.3);
      grd.addColorStop(0, 'rgba(255,255,255,0.9)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = grd;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px, py);
      ctx.lineTo(px + sh.len, py - sh.len * 0.3); ctx.stroke();
    }
  }
  shade(ctx, false);
}

function drawParticles(ctx, g, fx) {
  for (const pt of g.particles) {
    const a = Math.max(0, pt.life / pt.maxLife);
    if (pt.ring) {
      shade(ctx, true); fx.additive();
      ctx.strokeStyle = pt.color;
      ctx.globalAlpha = a * 0.8;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, 6.2832); ctx.stroke();
      ctx.globalAlpha = 1; shade(ctx, false);
      fx.particle();
      continue;
    }
    shade(ctx, pt.kind === 'fire' || pt.kind === 'spark' || pt.kind === 'muzzle');
    if (pt.kind === 'fire' || pt.kind === 'spark' || pt.kind === 'muzzle') {
      fx.additive(); fx.glow();
    }
    ctx.fillStyle = pt.color;
    ctx.globalAlpha = a;
    ctx.beginPath(); ctx.arc(pt.x, pt.y, (pt.r || 2) * (0.5 + a), 0, 6.2832);
    ctx.fill();
    ctx.globalAlpha = 1;
    shade(ctx, false);
    fx.particle();
  }
}

// ---- HUD ----------------------------------------------------------------
function bar(ctx, x, y, w, h, frac, col, bg) {
  ctx.fillStyle = bg || 'rgba(255,255,255,0.12)';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = col;
  ctx.fillRect(x, y, w * Math.max(0, Math.min(1, frac)), h);
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);
}

function drawHUD(ctx, g) {
  const p = g.player;
  ctx.fillStyle = '#cfe6ff';
  ctx.font = '14px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('HULL', 18, 24);
  bar(ctx, 60, 13, 180, 13, p.hp / p.maxHp,
    p.hp / p.maxHp > 0.35 ? '#46d98a' : '#ff5a5a');
  ctx.fillStyle = '#cfe6ff';
  ctx.fillText('SCORE ' + String(g.score).padStart(7, '0'), 270, 24);
  ctx.fillText('SECTOR ' + g.sector + '/5', 470, 24);
  ctx.fillText('SHIPS ' + p.lives, 600, 24);
  // sector progress / boss bar
  if (g.state === 'boss' && g.boss) {
    ctx.fillStyle = '#ff9aa2';
    ctx.textAlign = 'center';
    ctx.fillText(g.boss.id, W / 2, H - 30);
    bar(ctx, W / 2 - 200, H - 22, 400, 12, g.boss.hp / g.boss.maxHp,
      '#ff5a7a', 'rgba(255,255,255,0.12)');
  } else {
    const frac = Math.min(1, g.sectorScroll / (g.sectorLen || 1));
    bar(ctx, W / 2 - 200, H - 18, 400, 8, frac, '#5fb8ff');
  }
}

function center(ctx, txt, y, size, col) {
  ctx.fillStyle = col || '#dcefff';
  ctx.font = size + 'px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(txt, W / 2, y);
}

// ---- top-level draw -----------------------------------------------------
export function render(ctx, g, rs, fx) {
  fx = fx || NOFX;
  ctx.save();
  // screen shake
  let sx = 0, sy = 0;
  if (g.shake > 0) {
    const k = g.shake;
    sx = (Math.sin(g.t * 12.3) * k);
    sy = (Math.cos(g.t * 9.7) * k);
  }
  ctx.translate(sx, sy);

  drawBackground(ctx, g, rs, fx);

  if (g.state === 'title') {
    center(ctx, 'VOID LANCE', H / 2 - 70, 64, '#bfe4ff');
    center(ctx, 'MODERN COMBAT WING', H / 2 - 30, 20, '#7fb8ff');
    center(ctx, 'ARROWS / WASD  move    SPACE  fire', H / 2 + 30, 16, '#9fc8e8');
    center(ctx, 'P pause   M mute   ENTER launch', H / 2 + 56, 16, '#9fc8e8');
    if (((g.titleT * 2) | 0) % 2 === 0) {
      center(ctx, '> PRESS ENTER TO LAUNCH <', H / 2 + 110, 22, '#ffd27a');
    }
    // a couple of demo particles to keep the title alive
    drawParticles(ctx, g, fx);
    ctx.restore();
    return;
  }

  // play / boss / pause share the playfield
  for (const e of g.enemies) drawEnemy(ctx, e, fx);
  if (g.boss && !g.boss.dead) drawBoss(ctx, g.boss, fx);
  for (const bl of g.eBullets) drawBullet(ctx, bl, 'rgba(255,120,120,1)', fx);
  for (const bl of g.pBullets) drawBullet(ctx, bl, 'rgba(150,230,255,1)', fx);
  const p = g.player;
  p._thrust = (g.thrust || 0);
  if (p.alive) drawShip(ctx, p, g.time, fx);
  drawParticles(ctx, g, fx);

  // white flash
  if (g.flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${Math.min(0.85, g.flash)})`;
    ctx.fillRect(-40, -40, W + 80, H + 80);
  }
  // red damage vignette
  if (g.vignette > 0) {
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.75);
    vg.addColorStop(0, 'rgba(255,0,0,0)');
    vg.addColorStop(1, `rgba(255,20,30,${0.55 * g.vignette})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }

  // banners
  const ev = g.events || [];
  for (const e of ev) {
    if (e.type === 'warning' || e.type === 'bossIntro') {
      center(ctx, '!! WARNING !!', H / 2 - 20, 40, '#ff5a5a');
    }
    if (e.type === 'sectorStart') {
      center(ctx, 'SECTOR ' + e.sector, H / 2 - 20, 40, '#7fd6ff');
    }
    if (e.type === 'sectorClear') {
      center(ctx, 'SECTOR CLEAR', H / 2 - 20, 40, '#7be0a0');
    }
  }

  drawHUD(ctx, g);

  if (g.state === 'pause') {
    ctx.fillStyle = 'rgba(2,4,12,0.6)';
    ctx.fillRect(0, 0, W, H);
    center(ctx, 'PAUSED', H / 2 - 10, 48, '#bfe4ff');
    center(ctx, 'P / ENTER to resume', H / 2 + 36, 18, '#9fc8e8');
  }
  if (g.state === 'defeat') {
    ctx.fillStyle = 'rgba(20,2,6,0.7)';
    ctx.fillRect(0, 0, W, H);
    center(ctx, 'SHIP DESTROYED', H / 2 - 30, 48, '#ff6b6b');
    center(ctx, 'SCORE ' + g.score, H / 2 + 16, 22, '#dcefff');
    center(ctx, 'ENTER to restart', H / 2 + 60, 18, '#9fc8e8');
  }
  if (g.state === 'victory') {
    ctx.fillStyle = 'rgba(2,12,8,0.55)';
    ctx.fillRect(0, 0, W, H);
    center(ctx, 'VICTORY', H / 2 - 40, 60, '#7be0a0');
    center(ctx, 'ALL SECTORS CLEARED', H / 2 + 6, 22, '#bfe4ff');
    center(ctx, 'FINAL SCORE ' + g.score, H / 2 + 40, 20, '#ffd27a');
    center(ctx, 'ENTER for title', H / 2 + 80, 16, '#9fc8e8');
  }

  ctx.restore();
}

export { BOSS_DEFS };
