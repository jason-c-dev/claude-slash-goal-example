// VOID LANCE v2 — chunky pixel-art raster renderer. Pure: draws engine state
// into an indexed framebuffer at a small logical resolution (nearest-neighbour
// scaled up by the shell / playtest). Hard edges, no gradients, no AA, no
// bloom. The browser shell and the headless playtest use THIS exact code so
// the screenshots are the real renderer's output.

import { WORLD, ARCHETYPES } from './engine.mjs';

export const FBW = WORLD.W, FBH = WORLD.H;

// Fixed vivid palette (NES/arcade flavour). Index 0 = deep-space background.
// All sprite colours are hard & saturated; 0/12/13 are structural darks.
export const PAL = [
  [8, 8, 28],      // 0  space bg
  [255, 255, 255], // 1  white
  [228, 32, 40],   // 2  red
  [255, 128, 0],   // 3  orange
  [248, 224, 32],  // 4  yellow
  [56, 200, 48],   // 5  green
  [0, 224, 200],   // 6  cyan
  [32, 120, 248],  // 7  blue
  [160, 64, 240],  // 8  purple
  [248, 72, 168],  // 9  pink
  [144, 224, 32],  // 10 lime
  [0, 160, 160],   // 11 teal
  [24, 32, 96],    // 12 nebula / hud frame
  [120, 128, 144], // 13 grey / empty bar
  [160, 96, 32],   // 14 brown
  [120, 200, 255]  // 15 light-blue glint
];
const HEX = '0123456789abcdef';
const idx = (c) => (c === '.' ? -1 : HEX.indexOf(c));

function S(rows) { return rows.map(r => r.split('').map(idx)); }

// Distinct multi-colour pixel sprite per archetype (facing left) + player.
const SPR = {
  player: S([
    '.....66......',
    '....6667.....',
    '..3677778cc..',
    '.36777777ccc.',
    '33677777788cf',
    '.36777777ccc.',
    '..3677778cc..',
    '....6667.....',
    '.....66......'
  ]),
  drone: S([
    '....2222...',
    '...224422..',
    '..22444422.',
    '.2244114422',
    '..22444422.',
    '...224422..',
    '....2222...',
    '.....22....',
    '.....22....'
  ]),
  weaver: S([
    '....55....',
    '...5aa5...',
    '..5a66a5..',
    '.5a6116a5.',
    '5aa6116aa5',
    '.5a6116a5.',
    '..5a66a5..',
    '...5aa5...',
    '....55....',
    '....55....'
  ]),
  arc: S([
    '.....8888....',
    '...88999988..',
    '..8999999988.',
    '.899911199998',
    '.899999999998',
    '.899911199998',
    '..8999999988.',
    '...88999988..',
    '.....8888....',
    '......88.....',
    '......88.....'
  ]),
  tank: S([
    '....cccccccccccc....',
    '..ccddddddddddddcc..',
    '.cddd44444444444ddc.',
    'cdd4444222222244ddc.',
    'cd444221111122444dc.',
    'cd44221eeeee1224 4dc',
    'cd444221111122444dc.',
    'cdd4444222222244ddc.',
    '.cddd44444444444ddc.',
    '..ccddddddddddddcc..',
    '....cccccccccccc....'
  ].map(r => r.replace(/ /g, '4').slice(0, 20))),
  darter: S([
    '..9..',
    '.999.',
    '99199',
    '.999.',
    '..9..'
  ]),
  gunner: S([
    '...777777...',
    '..7666667 7.',
    '.7644444667.',
    '76444114446 ',
    '76444114446 ',
    '.7644444667.',
    '..76666677..',
    '...777777...',
    '....3333....',
    '....3333....'
  ].map(r => r.replace(/ /g, '7').slice(0, 12)))
};

// 5 distinct boss silhouettes (drawn from a procedural blocky template each).
function bossSprite(id) {
  switch (id) {
    case 'SENTINEL': return { kind: 'arrow', c1: 7, c2: 6, c3: 4 };
    case 'WARDEN': return { kind: 'ring', c1: 8, c2: 9, c3: 1 };
    case 'HIVEMIND': return { kind: 'orb', c1: 5, c2: 10, c3: 6 };
    case 'DREADNOUGHT': return { kind: 'fortress', c1: 13, c2: 14, c3: 2 };
    case 'ANNIHILATOR': return { kind: 'star', c1: 2, c2: 3, c3: 4 };
  }
}

// 3x5 pixel font (A-Z 0-9, space, '/', '%', '-'). Rows are 3-bit masks.
const FONT = {
  A: [0b010, 0b101, 0b111, 0b101, 0b101], B: [0b110, 0b101, 0b110, 0b101, 0b110],
  C: [0b011, 0b100, 0b100, 0b100, 0b011], D: [0b110, 0b101, 0b101, 0b101, 0b110],
  E: [0b111, 0b100, 0b110, 0b100, 0b111], F: [0b111, 0b100, 0b110, 0b100, 0b100],
  G: [0b011, 0b100, 0b101, 0b101, 0b011], H: [0b101, 0b101, 0b111, 0b101, 0b101],
  I: [0b111, 0b010, 0b010, 0b010, 0b111], J: [0b001, 0b001, 0b001, 0b101, 0b010],
  K: [0b101, 0b110, 0b100, 0b110, 0b101], L: [0b100, 0b100, 0b100, 0b100, 0b111],
  M: [0b101, 0b111, 0b111, 0b101, 0b101], N: [0b101, 0b111, 0b111, 0b111, 0b101],
  O: [0b010, 0b101, 0b101, 0b101, 0b010], P: [0b110, 0b101, 0b110, 0b100, 0b100],
  Q: [0b010, 0b101, 0b101, 0b110, 0b011], R: [0b110, 0b101, 0b110, 0b101, 0b101],
  S: [0b011, 0b100, 0b010, 0b001, 0b110], T: [0b111, 0b010, 0b010, 0b010, 0b010],
  U: [0b101, 0b101, 0b101, 0b101, 0b011], V: [0b101, 0b101, 0b101, 0b010, 0b010],
  W: [0b101, 0b101, 0b111, 0b111, 0b101], X: [0b101, 0b101, 0b010, 0b101, 0b101],
  Y: [0b101, 0b101, 0b010, 0b010, 0b010], Z: [0b111, 0b001, 0b010, 0b100, 0b111],
  0: [0b111, 0b101, 0b101, 0b101, 0b111], 1: [0b010, 0b110, 0b010, 0b010, 0b111],
  2: [0b110, 0b001, 0b010, 0b100, 0b111], 3: [0b110, 0b001, 0b010, 0b001, 0b110],
  4: [0b101, 0b101, 0b111, 0b001, 0b001], 5: [0b111, 0b100, 0b110, 0b001, 0b110],
  6: [0b011, 0b100, 0b110, 0b101, 0b010], 7: [0b111, 0b001, 0b010, 0b010, 0b010],
  8: [0b010, 0b101, 0b010, 0b101, 0b010], 9: [0b010, 0b101, 0b011, 0b001, 0b110],
  ' ': [0, 0, 0, 0, 0], '/': [0b001, 0b001, 0b010, 0b100, 0b100],
  '%': [0b101, 0b001, 0b010, 0b100, 0b101], '-': [0, 0, 0b111, 0, 0],
  ':': [0, 0b010, 0, 0b010, 0], '.': [0, 0, 0, 0, 0b010]
};

export function makeFB() {
  return { w: FBW, h: FBH, buf: new Uint8Array(FBW * FBH) };
}

function px(fb, x, y, c) {
  x |= 0; y |= 0;
  if (x < 0 || y < 0 || x >= fb.w || y >= fb.h || c < 0) return;
  fb.buf[y * fb.w + x] = c;
}
function rect(fb, x, y, w, h, c) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(fb, x + i, y + j, c);
}
function blit(fb, spr, cx, cy, flash) {
  const sh = spr.length, sw = spr[0].length;
  const ox = (cx - sw / 2) | 0, oy = (cy - sh / 2) | 0;
  for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) {
    const c = spr[j][i];
    if (c < 0) continue;
    px(fb, ox + i, oy + j, flash ? 1 : c);
  }
}
export function text(fb, str, x, y, c) {
  str = String(str).toUpperCase();
  for (let n = 0; n < str.length; n++) {
    const gph = FONT[str[n]] || FONT[' '];
    for (let r = 0; r < 5; r++) for (let b = 0; b < 3; b++)
      if (gph[r] & (1 << (2 - b))) px(fb, x + n * 4 + b, y + r, c);
  }
}

function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); return ((n ^ (n >>> 15)) >>> 0); }

function drawBackground(fb, g) {
  fb.buf.fill(0);
  // Distant nebula: a handful of soft, dithered clouds drifting slowly with
  // parallax — atmospheric, not repeating blocky teeth.
  for (let c = 0; c < 6; c++) {
    const h = hash(c * 2654435761 + 17);
    const span = fb.w + 220;
    const cx = ((((h >> 7) % span) - (((g.scrollX * 0.16) | 0) % span) + span * 2) % span) - 110;
    const cy = 22 + (h % (fb.h - 60));
    const rx = 24 + (h % 26), ry = 12 + ((h >> 5) % 12);
    const col = (c % 3 === 0) ? 8 : (c % 3 === 1) ? 7 : 12; // dim purple / blue / indigo
    for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
      const X = cx + x, Y = cy + y;
      if (X < 0 || X >= fb.w || Y < 13 || Y >= fb.h) continue;
      const e = (x * x) / (rx * rx) + (y * y) / (ry * ry);
      if (e > 1) continue;
      // sparse dither, thinning toward the edge → soft cloud, hard pixels
      if (((X + Y) & 1) === 0 && (hash(X * 7 + Y * 131 + c) % 6) < (e < 0.45 ? 2 : 1))
        px(fb, X, Y, col);
    }
  }
  // 3 parallax star layers.
  const layers = [[120, 0.5, 13], [80, 1.0, 15], [50, 1.7, 1]];
  for (let li = 0; li < 3; li++) {
    const [count, sp, col] = layers[li];
    for (let s = 0; s < count; s++) {
      const h = hash(s * 131 + li * 977);
      const sy = h % fb.h;
      const sx = (((h >> 8) % fb.w) - ((g.scrollX * sp) | 0) % fb.w + fb.w * 2) % fb.w;
      px(fb, sx, sy, col);
      if (li === 2 && (h & 7) === 0) px(fb, sx - 1, sy, 15);
    }
  }
}

function drawHud(fb, g) {
  rect(fb, 0, 0, fb.w, 11, 12);
  rect(fb, 0, 11, fb.w, 1, 7);
  // Hull bar.
  text(fb, 'HULL', 3, 3, 1);
  const hw = 46, hf = Math.max(0, Math.round(hw * g.player.hp / g.player.maxHp));
  rect(fb, 20, 3, hw, 5, 13);
  const hc = g.player.hp > g.player.maxHp * 0.5 ? 5 : (g.player.hp > g.player.maxHp * 0.25 ? 4 : 2);
  rect(fb, 20, 3, hf, 5, hc);
  rect(fb, 19, 2, hw + 2, 1, 1); rect(fb, 19, 8, hw + 2, 1, 1);
  // Score.
  text(fb, 'SC ' + String(g.score).padStart(6, '0'), 76, 3, 4);
  // Sector pips.
  text(fb, 'SEC', 150, 3, 1);
  for (let i = 0; i < 5; i++) rect(fb, 168 + i * 6, 3, 4, 5, i < g.sector ? (i === g.sector - 1 ? 6 : 5) : 13);
  // Lives.
  text(fb, 'SHIPS', 206, 3, 1);
  for (let i = 0; i < Math.max(0, g.lives); i++) { rect(fb, 232 + i * 8, 3, 5, 4, 6); px(fb, 237 + i * 8, 4, 3); }
  // Boss health bar (named) during boss fight.
  if (g.boss) {
    const bw = 200, bf = Math.max(0, Math.round(bw * g.boss.hp / g.boss.maxHp));
    text(fb, g.boss.id, 60, fb.h - 16, 4);
    rect(fb, 60, fb.h - 8, bw, 5, 13);
    rect(fb, 60, fb.h - 8, bf, 5, 2);
    rect(fb, 59, fb.h - 9, bw + 2, 1, 1); rect(fb, 59, fb.h - 2, bw + 2, 1, 1);
  } else {
    // Sector progress indicator while flying the wave.
    const cfg = [15, 16.5, 18, 19.5, 21][g.sector - 1];
    const prog = Math.min(1, ((g.tick - g.sectorStartTick) / 60) / cfg);
    rect(fb, 60, fb.h - 6, 200, 3, 12);
    rect(fb, 60, fb.h - 6, (200 * prog) | 0, 3, 6);
  }
}

function drawBoss(fb, b) {
  const bs = bossSprite(b.id), cx = b.x | 0, cy = b.y | 0;
  const w = b.w, h = b.h, fl = b.hitFlash > 0;
  const C = (c) => fl ? 1 : c;
  if (bs.kind === 'arrow') {
    for (let j = -h / 2; j < h / 2; j++) {
      const wj = Math.round((1 - Math.abs(j) / (h / 2)) * (w / 2));
      for (let i = -wj; i < wj; i++) px(fb, cx + i, cy + j, C(i < -wj * 0.4 ? bs.c2 : bs.c1));
    }
    rect(fb, cx - 4, cy - 3, 8, 6, C(bs.c3));
  } else if (bs.kind === 'ring') {
    for (let a = 0; a < 64; a++) {
      const ang = a / 64 * Math.PI * 2 + b.t;
      for (let rr = w / 2 - 6; rr < w / 2; rr++)
        px(fb, cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr, C(a & 4 ? bs.c1 : bs.c2));
    }
    rect(fb, cx - 6, cy - 6, 12, 12, C(bs.c1));
  } else if (bs.kind === 'orb') {
    for (let j = -h / 2; j < h / 2; j++) for (let i = -w / 2; i < w / 2; i++) {
      const d = Math.hypot(i, j);
      if (d < w / 2) px(fb, cx + i, cy + j, C(d < w / 4 ? (((d + b.t * 8) | 0) & 3 ? bs.c2 : bs.c1) : bs.c3));
    }
  } else if (bs.kind === 'fortress') {
    rect(fb, cx - w / 2, cy - h / 2, w, h, C(bs.c1));
    for (let gy = 0; gy < 4; gy++) for (let gx = 0; gx < 4; gx++)
      rect(fb, cx - w / 2 + 3 + gx * (w / 4), cy - h / 2 + 3 + gy * (h / 4), w / 6, h / 6, C((gx + gy) & 1 ? bs.c2 : bs.c3));
    rect(fb, cx - w / 2 - 4, cy - 5, 5, 10, C(bs.c3));
  } else { // star
    for (let a = 0; a < 96; a++) {
      const ang = a / 96 * Math.PI * 2;
      const spike = (a % 12 < 3) ? w / 2 : w / 3.2;
      for (let rr = 0; rr < spike; rr++)
        px(fb, cx + Math.cos(ang + b.t) * rr, cy + Math.sin(ang + b.t) * rr, C(rr < w / 5 ? bs.c3 : (a & 8 ? bs.c1 : bs.c2)));
    }
  }
}

const PHUE = { spark: 4, boom: 3, hurt: 2 };

export function renderFrame(fb, g) {
  // Integer screen-shake from recent violent events (deterministic).
  let shake = 0;
  if (g.player.invuln > 0.5) shake = 2;
  if (g.boss && g.boss.hitFlash > 0) shake = Math.max(shake, 1);
  const sox = g.state === 'play' || g.state === 'boss'
    ? ((g.tick & 1) ? shake : -shake) : 0;

  drawBackground(fb, g);

  if (g.state === 'title') {
    text(fb, 'VOID LANCE', fb.w / 2 - 19, 56, 4);
    text(fb, 'CHROME SECTOR', fb.w / 2 - 25, 70, 6);
    text(fb, 'ARROWS / WASD  MOVE', fb.w / 2 - 38, 110, 1);
    text(fb, 'SPACE  FIRE   P  PAUSE', fb.w / 2 - 44, 120, 1);
    text(fb, 'M  MUTE', fb.w / 2 - 14, 130, 1);
    if ((g.tick >> 5) & 1) text(fb, 'PRESS ENTER TO LAUNCH', fb.w / 2 - 42, 150, 4);
    blit(fb, SPR.player, fb.w / 2, 90, false);
    return fb;
  }

  // entities
  for (const e of g.enemies) {
    const spr = SPR[e.type];
    if (spr) blit(fb, spr, e.x + sox, e.y, false);
    else rect(fb, e.x - 4 + sox, e.y - 4, 8, 8, 9);
  }
  for (const b of g.pbullets) { rect(fb, b.x + sox, b.y - 1, 4, 2, 4); px(fb, b.x + 4 + sox, b.y, 1); }
  for (const b of g.ebullets) {
    rect(fb, b.x - 2 + sox, b.y - 2, 4, 4, b.boss ? 9 : 2);
    px(fb, b.x + sox, b.y, 1);
  }
  for (const pt of g.particles) {
    const c = PHUE[pt.hue] || 4;
    px(fb, pt.x + sox, pt.y, pt.age < pt.life * 0.5 ? 1 : c);
    px(fb, pt.x + 1 + sox, pt.y, c);
  }
  if (g.boss) drawBoss(fb, g.boss);

  // player (blink during invuln)
  if (g.state !== 'defeat' && !(g.player.invuln > 0 && (g.tick & 2)))
    blit(fb, SPR.player, g.player.x + sox, g.player.y, g.player.invuln > PLAYER_FLASH(g));

  // damage vignette (hard pixel border, not a gradient) when hull low
  if (g.player.hp <= g.player.maxHp * 0.3 && (g.tick & 4)) {
    for (let x = 0; x < fb.w; x++) { px(fb, x, 12, 2); px(fb, x, fb.h - 1, 2); }
    for (let y = 12; y < fb.h; y++) { px(fb, 0, y, 2); px(fb, fb.w - 1, y, 2); }
  }

  drawHud(fb, g);

  if (g.state === 'boss' && g.boss && g.boss.entering && (g.tick >> 4) & 1)
    text(fb, 'WARNING', fb.w / 2 - 13, 40, 2);
  if (g.state === 'play' && (g.tick - g.sectorStartTick) < 96 && (g.tick >> 4) & 1)
    text(fb, 'SECTOR ' + g.sector, fb.w / 2 - 15, 40, 4);
  if (g.state === 'pause') {
    rect(fb, fb.w / 2 - 24, fb.h / 2 - 8, 48, 16, 12);
    text(fb, 'PAUSED', fb.w / 2 - 11, fb.h / 2 - 2, 4);
  }
  if (g.state === 'victory') {
    text(fb, 'VICTORY', fb.w / 2 - 13, 80, 4);
    text(fb, 'SECTOR CHAIN CLEARED', fb.w / 2 - 39, 96, 6);
    text(fb, 'SCORE ' + g.score, fb.w / 2 - 20, 110, 1);
    text(fb, 'PRESS ENTER', fb.w / 2 - 21, 130, 5);
  }
  if (g.state === 'defeat') {
    text(fb, 'GAME OVER', fb.w / 2 - 17, 84, 2);
    text(fb, 'SCORE ' + g.score, fb.w / 2 - 20, 100, 1);
    text(fb, 'PRESS ENTER', fb.w / 2 - 21, 120, 5);
  }
  return fb;
}
function PLAYER_FLASH(g) { return g.player.invuln > 1.2; }

// Convert indexed framebuffer → RGBA bytes (exact palette, zero AA).
export function toRGBA(fb) {
  const out = new Uint8Array(fb.w * fb.h * 4);
  for (let i = 0; i < fb.buf.length; i++) {
    const c = PAL[fb.buf[i]] || PAL[0];
    out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = 255;
  }
  return out;
}
