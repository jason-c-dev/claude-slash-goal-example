// VOID LANCE v2 — build. Lints every module (node --check) and generates the
// standalone index.html from engine.mjs + audio.mjs + render.mjs so the browser
// runs the EXACT same deterministic simulation as the headless playtest.
// Exits 0 only on success.

import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DIR = dirname(fileURLToPath(import.meta.url));
const MODULES = ['engine.mjs', 'audio.mjs', 'render.mjs', 'playtest.mjs', 'build.mjs'];

let ok = true;
console.log('== LINT (node --check) ==');
for (const m of MODULES) {
  try {
    execSync(`node --check "${join(DIR, m)}"`, { stdio: 'pipe' });
    console.log(`  ok   ${m}`);
  } catch (e) {
    ok = false;
    console.log(`  FAIL ${m}\n${e.stderr ? e.stderr.toString() : e.message}`);
  }
}
if (!ok) { console.log('LINT FAILED'); process.exit(1); }

// Strip ES module import/export so the three modules can be concatenated into
// one classic <script> scope (browser, no server). Logic is byte-identical.
function inline(src) {
  return src.split('\n').map(line => {
    const t = line.trimStart();
    if (t.startsWith('import ')) return '';
    if (t.startsWith('export default ')) return line.replace('export default ', '');
    if (t.startsWith('export ')) return line.replace(/^(\s*)export\s+/, '$1');
    return line;
  }).join('\n');
}

const engine = inline(readFileSync(join(DIR, 'engine.mjs'), 'utf8'));
const audio = inline(readFileSync(join(DIR, 'audio.mjs'), 'utf8'));
const render = inline(readFileSync(join(DIR, 'render.mjs'), 'utf8'));

const SHELL = `
// ===== presentation-only shell (render + audio + input). Never feeds the sim.
// Logical pixel canvas; CSS scales it to fill the viewport (aspect-preserved,
// nearest-neighbour) so the whole browser page is used and stays crisp.
const cv = document.getElementById('screen');
cv.width = FBW; cv.height = FBH;
const ctx2d = cv.getContext('2d');
ctx2d.imageSmoothingEnabled = false;
const imgData = ctx2d.createImageData(FBW, FBH);
const fb = makeFB();
function fit(){
  const s = Math.max(1, Math.min(innerWidth / FBW, innerHeight / FBH));
  cv.style.width = (FBW * s) + 'px';
  cv.style.height = (FBH * s) + 'px';
}
addEventListener('resize', fit); fit();

let g = createGame(0x5eed);
const input = { up:0,down:0,left:0,right:0,fire:0,pause:0,mute:0,enter:0 };
const KEYMAP = {
  ArrowUp:'up', KeyW:'up', ArrowDown:'down', KeyS:'down',
  ArrowLeft:'left', KeyA:'left', ArrowRight:'right', KeyD:'right',
  Space:'fire', KeyJ:'fire', KeyP:'pause', Escape:'pause', KeyM:'mute', Enter:'enter'
};
addEventListener('keydown', e => { const k = KEYMAP[e.code]; if (k){ input[k]=1; e.preventDefault(); audioStart(); } });
addEventListener('keyup',   e => { const k = KEYMAP[e.code]; if (k){ input[k]=0; e.preventDefault(); } });
addEventListener('mousedown', audioStart);

// ---- audio ----
let A = null, started = false, curTrack = '', noteI = 0, nextNoteT = 0;
function audioStart(){
  if (started) return; started = true;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    A = buildGraph(new Ctx(), audioSpec());
  } catch(e){ A = null; }
}
function setTrack(name){
  if (!A || curTrack === name) return;
  curTrack = name; noteI = 0; nextNoteT = A.ctx.currentTime;
}
function tone(spec){
  if (!A || g.muted) return;
  const t = A.ctx.currentTime, o = A.ctx.createOscillator(), gn = A.ctx.createGain();
  o.type = spec.type === 'noise' ? 'triangle' : spec.type;
  o.frequency.setValueAtTime(spec.f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20,spec.f1), t + spec.dur);
  gn.gain.setValueAtTime(spec.vol, t);
  gn.gain.exponentialRampToValueAtTime(0.0001, t + spec.dur);
  o.connect(gn); gn.connect(A.master); o.start(t); o.stop(t + spec.dur + 0.02);
}
function pumpMusic(){
  if (!A || g.muted) { if (A) A.master.gain.value = 0.0; return; }
  A.master.gain.value = 0.2;
  const trk = g.state==='title'?'title':g.state==='boss'?'boss':g.state==='victory'?'victory':g.state==='defeat'?'defeat':'play';
  setTrack(trk);
  const T = A.spec.tracks[trk]; const step = 1 / T.tempo;
  while (A.ctx.currentTime + 0.05 >= nextNoteT){
    const ln = T.lead[noteI % T.lead.length], bn = T.bass[(noteI>>1) % T.bass.length];
    playNote(A.voices.lead, ln, nextNoteT, step*0.85, 0.085);
    playNote(A.voices.bass, bn, nextNoteT, step*1.8, 0.07);
    if (T.drums && (noteI & 1)) { A.noiseGain.gain.setValueAtTime(0.05, nextNoteT); A.noiseGain.gain.exponentialRampToValueAtTime(0.001, nextNoteT+step*0.5); }
    noteI++; nextNoteT += step;
  }
}
function playNote(v, name, when, dur, vol){
  const f = NOTE_FREQ(name); if (!f) return;
  v.o.frequency.setValueAtTime(f, when);
  v.gn.gain.setValueAtTime(vol, when);
  v.gn.gain.exponentialRampToValueAtTime(0.001, when + dur);
}
function NOTE_FREQ(n){
  if (!n || n==='--') return 0;
  const names=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  const m=n.match(/^([A-G]#?)(\\d)$/); if(!m) return 0;
  const semi=(parseInt(m[2])-4)*12+(names.indexOf(m[1])-9);
  return 440*Math.pow(2,semi/12);
}

// ---- loop ----
let acc = 0, last = performance.now();
function frame(now){
  let dt = (now - last) / 1000; last = now; if (dt > 0.25) dt = 0.25;
  acc += dt;
  while (acc >= 1/60){
    const before = g.state, hp = g.player.hp;
    step(g, input);
    for (const ev of g.events){ const sx = audioSpec().sfx[ev.t]; if (sx) tone(sx); }
    if (A && !g.muted) A.thrGain.gain.value = g.player.moving && (g.state==='play'||g.state==='boss') ? 0.08 : 0.0;
    acc -= 1/60;
  }
  pumpMusic();
  renderFrame(fb, g);
  const rgba = toRGBA(fb);
  imgData.data.set(rgba);
  ctx2d.putImageData(imgData, 0, 0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
`;

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>VOID LANCE — Chrome Sector (v2 8-bit)</title>
<style>
  html,body{margin:0;width:100%;height:100%;background:#05060f;overflow:hidden;
    display:flex;align-items:center;justify-content:center;font-family:monospace;}
  #screen{image-rendering:pixelated;image-rendering:crisp-edges;display:block;}
</style></head>
<body><canvas id="screen"></canvas>
<script>
${engine}
${audio}
${render}
${SHELL}
</script></body></html>
`;

writeFileSync(join(DIR, 'index.html'), html);
console.log('== GENERATE ==');
console.log('  wrote index.html (' + html.length + ' bytes, standalone file://)');
console.log('BUILD OK');
process.exit(0);
