// VOID LANCE v1 — build: lint all modules + generate standalone index.html.
// The browser runs the EXACT same engine.mjs as the headless playtest.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DIR = dirname(fileURLToPath(import.meta.url));
const MODULES = ['engine.mjs', 'render.mjs', 'audio.mjs', 'build.mjs', 'playtest.mjs'];

function lint() {
  for (const m of MODULES) {
    execFileSync(process.execPath, ['--check', join(DIR, m)], { stdio: 'pipe' });
    console.log('lint ok: ' + m);
  }
}

function stripExports(src) {
  return src
    .replace(/^export\s+function\s+/gm, 'function ')
    .replace(/^export\s+const\s+/gm, 'const ')
    .replace(/^export\s+\{[^}]*\};?\s*$/gm, '');
}

function generate() {
  const engine = stripExports(readFileSync(join(DIR, 'engine.mjs'), 'utf8'));
  const render = stripExports(readFileSync(join(DIR, 'render.mjs'), 'utf8'));
  const audio = stripExports(readFileSync(join(DIR, 'audio.mjs'), 'utf8'));

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>VOID LANCE — Vector MK-I</title>
<style>
  html,body{margin:0;height:100%;background:#000;overflow:hidden}
  body{display:flex;align-items:center;justify-content:center}
  canvas{background:#000;image-rendering:auto;max-width:100vw;max-height:100vh}
</style>
</head>
<body>
<canvas id="c" width="960" height="540"></canvas>
<script>
"use strict";
${engine}
${render}
${audio}

(function(){
  const cv = document.getElementById('c');
  const ctx = cv.getContext('2d');
  const g = createGame(1);
  const fx = createFx();
  let audioObj = null;

  const KEY = {
    ArrowUp:'up', ArrowDown:'down', ArrowLeft:'left', ArrowRight:'right',
    KeyW:'up', KeyS:'down', KeyA:'left', KeyD:'right',
    Space:'fire', KeyJ:'fire', KeyP:'pause', Escape:'pause', KeyM:'mute', Enter:'confirm'
  };
  const held = {};
  function apply(){ setInput(g, {
    up:held.up, down:held.down, left:held.left, right:held.right,
    fire:held.fire, pause:held.pause, mute:held.mute, confirm:held.confirm }); }

  addEventListener('keydown', (e)=>{
    const a = KEY[e.code]; if(!a) return; e.preventDefault();
    held[a] = 1; apply();
    if(!audioObj){ try{ audioObj = createAudio(window.AudioContext||window.webkitAudioContext); audioObj.start(); }catch(_){} }
  });
  addEventListener('keyup', (e)=>{ const a = KEY[e.code]; if(!a) return; e.preventDefault(); held[a]=0; apply(); });

  function resize(){ const s = Math.min(innerWidth/960, innerHeight/540); cv.style.width=(960*s)+'px'; cv.style.height=(540*s)+'px'; }
  addEventListener('resize', resize); resize();

  let last = performance.now(), acc = 0;
  const STEP = 1000/60;
  function frame(now){
    let dtms = now - last; last = now; if(dtms>250) dtms=250; acc += dtms;
    while(acc >= STEP){ step(g); acc -= STEP; }
    updateFx(fx, g);
    if(audioObj){ audioObj.setMuted(!!g.muted); audioObj.update(g, fx); }
    ctx.clearRect(0,0,960,540);
    draw(ctx, fx, g, 960, 540);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
</script>
</body>
</html>`;
  writeFileSync(join(DIR, 'index.html'), html);
  const bytes = Buffer.byteLength(html);
  console.log('generated index.html (' + bytes + ' bytes)');
}

try {
  lint();
  generate();
  console.log('BUILD OK');
  process.exit(0);
} catch (err) {
  console.error('BUILD FAILED');
  console.error(err && err.message ? err.message : err);
  process.exit(1);
}
