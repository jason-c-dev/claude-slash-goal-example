// VOID LANCE — v3 modern. Build: lint every module with `node --check`, then
// generate the standalone single-file index.html (runs from file://, no
// server) embedding the EXACT engine/render/audio so the browser runs the
// same simulation as the headless playtest. Exits 0 only on success.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DIR = dirname(fileURLToPath(import.meta.url));
const MODULES = ['engine.mjs', 'render.mjs', 'audio.mjs', 'build.mjs', 'playtest.mjs'];

function lint() {
  for (const m of MODULES) {
    const p = join(DIR, m);
    process.stdout.write(`lint ${m} ... `);
    execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' });
    process.stdout.write('ok\n');
  }
}

// strip ESM import/export so the three modules can live in one classic IIFE
function inlineSource(file) {
  let s = readFileSync(join(DIR, file), 'utf8');
  s = s.replace(/^\s*import\s+[^;]*?from\s+['"]\.\/[^'"]+['"];\s*$/gm, '');
  s = s.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  s = s.replace(/^(\s*)export\s+(const|function|class|let|var)\s/gm, '$1$2 ');
  return s.trim();
}

function generate() {
  const engine = inlineSource('engine.mjs');
  const render = inlineSource('render.mjs');
  const audio = inlineSource('audio.mjs');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>VOID LANCE — Modern</title>
<style>
  html,body{margin:0;width:100%;height:100%;background:#02030a;
    overflow:hidden;font-family:monospace;}
  #wrap{position:fixed;inset:0;background:#02030a;}
  /* fill the whole browser window, preserve 16:9 (letterbox if needed) */
  canvas{position:absolute;inset:0;width:100%;height:100%;
    object-fit:contain;image-rendering:auto;display:block;}
  #hint{position:fixed;left:50%;bottom:6px;transform:translateX(-50%);
    color:#5a7;font-size:12px;opacity:.45;pointer-events:none;}
</style>
</head>
<body>
<div id="wrap"><canvas id="c" width="960" height="540"></canvas></div>
<div id="hint">VOID LANCE — keyboard. Click once to enable audio.</div>
<script>
"use strict";
(function(){
/* ===== engine.mjs ===== */
${engine}
/* ===== render.mjs ===== */
${render}
/* ===== audio.mjs ===== */
${audio}
/* ===== browser shell (presentation only) ===== */
const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const SEED = 0x1234abcd;
let g = createGame(SEED);
const rs = createRenderState(SEED ^ 0x55aa);
let audioObj = null, audioCtx = null;

function ensureAudio(){
  if (audioCtx) return;
  try {
    audioCtx = new (window.AudioContext||window.webkitAudioContext)();
    audioObj = createAudio(audioCtx);
    audioObj.setState(g.state);
  } catch(e){ audioObj = null; }
}

const input = {up:0,down:0,left:0,right:0,fire:0,alt:0,pause:0,mute:0,enter:0};
const KMAP = {
  ArrowUp:'up', KeyW:'up', ArrowDown:'down', KeyS:'down',
  ArrowLeft:'left', KeyA:'left', ArrowRight:'right', KeyD:'right',
  Space:'fire', KeyJ:'alt', KeyP:'pause', Escape:'pause',
  KeyM:'mute', Enter:'enter',
};
addEventListener('keydown', (e)=>{
  ensureAudio();
  const k = KMAP[e.code]; if (k){ input[k]=1; e.preventDefault(); }
});
addEventListener('keyup', (e)=>{
  const k = KMAP[e.code]; if (k){ input[k]=0; e.preventDefault(); }
});
addEventListener('pointerdown', ()=>{ ensureAudio(); if(audioCtx&&audioCtx.resume) audioCtx.resume(); });

let lastState = g.state, lastMute = g.muted;
let acc = 0, prev = performance.now();
function frame(now){
  const dt = Math.min(0.05, (now - prev)/1000); prev = now;
  acc += dt;
  let steps = 0;
  while (acc >= 1/60 && steps < 6){
    step(g, input);
    if (audioObj) audioObj.pump(g.events);
    acc -= 1/60; steps++;
  }
  if (audioObj){
    if (g.state !== lastState){ audioObj.setState(g.state); lastState = g.state; }
    if (g.muted !== lastMute){ audioObj.setMuted(g.muted); lastMute = g.muted; }
    audioObj.setThrust(g.thrust || 0);
    audioObj.update(dt);
  }
  render(ctx, g, rs);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
})();
</script>
</body>
</html>
`;
  writeFileSync(join(DIR, 'index.html'), html);
  return html.length;
}

try {
  lint();
  const n = generate();
  console.log(`generated index.html (${n} bytes) from engine.mjs + render.mjs + audio.mjs`);
  console.log('BUILD: PASS');
  process.exit(0);
} catch (err) {
  console.error('BUILD: FAIL');
  console.error(err && err.message ? err.message : err);
  if (err && err.stdout) console.error(String(err.stdout));
  if (err && err.stderr) console.error(String(err.stderr));
  process.exit(1);
}
