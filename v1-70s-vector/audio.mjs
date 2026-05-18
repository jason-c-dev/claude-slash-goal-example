// VOID LANCE v1 — presentation-only procedural audio.
// Era: minimal bleepy square/triangle + classic noise thruster.
// Works with a real AudioContext (browser) or a mock (headless assertion).
// No asset files, no DOM. Engine never reads this.

const SCALE = [0, 3, 5, 7, 10, 12, 15]; // minor pentatonic-ish, 70s arcade flavour
// -1 = rest. Menu gets the recognisable melodic motif; in-game is a SPARSE
// pulse (mostly rests) that only fills in during a boss fight (PRD §2).
const MENU_MOTIF = [0, -1, 2, 4, 3, -1, 2, 0, 1, -1, 4, 6, 4, 2, 0, -1,
                    7, -1, 6, 4, 3, -1, 2, 0, 4, -1, 2, 1, 0, -1, -1, -1];
const GAME_PULSE = [0, -1, -1, -1, -1, -1, -1, -1, 2, -1, -1, -1, -1, -1, -1, -1];
const BOSS_PULSE = [0, -1, 3, -1, 4, -1, 3, 2, 0, -1, 3, 4, 5, -1, 4, 2];

function midi(semi) { return 220 * Math.pow(2, semi / 12); }

export function createAudio(AC) {
  const ctx = new AC();
  const master = ctx.createGain();
  master.gain.value = 0.0;
  master.connect(ctx.destination);

  // music voices
  const lead = ctx.createOscillator(); lead.type = 'square';
  const leadGain = ctx.createGain(); leadGain.gain.value = 0.0;
  lead.connect(leadGain); leadGain.connect(master); lead.frequency.value = 440;

  const bass = ctx.createOscillator(); bass.type = 'triangle';
  const bassGain = ctx.createGain(); bassGain.gain.value = 0.0;
  bass.connect(bassGain); bassGain.connect(master); bass.frequency.value = 110;

  // thruster: filtered noise
  const noiseBuf = ctx.createBuffer(1, 4096, 44100);
  const nd = noiseBuf.getChannelData(0);
  let seed = 1234567;
  for (let i = 0; i < nd.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; nd[i] = (seed / 0x3fffffff) - 1; }
  const thruster = ctx.createBufferSource(); thruster.buffer = noiseBuf; thruster.loop = true;
  const thrFilter = ctx.createBiquadFilter(); thrFilter.type = 'lowpass'; thrFilter.frequency.value = 700;
  const thrGain = ctx.createGain(); thrGain.gain.value = 0.0;
  thruster.connect(thrFilter); thrFilter.connect(thrGain); thrGain.connect(master);

  try { lead.start(); bass.start(); thruster.start(); } catch (e) { /* mock */ }

  const A = {
    ctx, master, muted: false, started: false,
    _beat: 0, _acc: 0, _state: 'title', _intensity: 0, sfxCount: 0,
    nodeCount: () => (ctx._nodes ? ctx._nodes.length : 7),
  };

  const VOL = 0.30;
  A.start = function () { A.started = true; if (master.gain.setTargetAtTime) master.gain.setTargetAtTime(VOL, ctx.currentTime, 0.1); else master.gain.value = VOL; };
  A.setMuted = function (m) { A.muted = !!m; const v = A.muted ? 0 : VOL; if (master.gain.setTargetAtTime) master.gain.setTargetAtTime(v, ctx.currentTime, 0.05); else master.gain.value = v; };

  function blip(freq, dur, type, vol) {
    const o = ctx.createOscillator(); o.type = type || 'square';
    const gn = ctx.createGain();
    o.frequency.value = freq; gn.gain.value = (vol || 0.25);
    o.connect(gn); gn.connect(master);
    const now = ctx.currentTime;
    if (gn.gain.exponentialRampToValueAtTime) {
      try { gn.gain.setValueAtTime(vol || 0.25, now); gn.gain.exponentialRampToValueAtTime(0.0001, now + dur); } catch (e) {}
    }
    try { o.start(now); o.stop(now + dur); } catch (e) {}
    A.sfxCount++;
  }
  A.blip = blip;

  A.event = function (type) {
    if (type === 'shot') blip(820, 0.035, 'square', 0.055);
    else if (type === 'spark') blip(1320, 0.03, 'square', 0.05);
    else if (type === 'explosion') blip(140, 0.18, 'sawtooth', 0.3);
    else if (type === 'bosshit') blip(330, 0.05, 'square', 0.14);
    else if (type === 'hit') blip(90, 0.22, 'sawtooth', 0.35);
    else if (type === 'bossdeath') { blip(70, 0.6, 'sawtooth', 0.4); blip(180, 0.5, 'square', 0.25); }
    else if (type === 'sectorclear') { blip(660, 0.1, 'square', 0.2); blip(880, 0.12, 'square', 0.2); }
    else if (type === 'bosswarn') blip(220, 0.3, 'sawtooth', 0.3);
    else if (type === 'sectorstart') blip(550, 0.12, 'triangle', 0.2);
  };

  // Called each presentation frame. Menu = melodic motif; in-game = sparse
  // pulse that only fills in / speeds up during a boss fight.
  A.update = function (g, fx, dt) {
    dt = dt || 1 / 60;
    for (const ev of g.events) A.event(ev.type);
    A._state = g.state;
    const boss = g.state === 'boss';
    A._intensity += ((boss ? 1 : 0) - A._intensity) * 0.04;
    const inten = A._intensity;
    const inGame = (g.state === 'play' || g.state === 'boss');
    // slow, calm base; boss tightens it
    const tempo = inGame ? (0.32 - inten * 0.13) : 0.34;
    A._acc += dt;
    const setG = (node, v) => { if (node.gain.setTargetAtTime) node.gain.setTargetAtTime(v, ctx.currentTime, 0.04); else node.gain.value = v; };
    const setF = (node, v, tc) => { if (node.frequency.setTargetAtTime) node.frequency.setTargetAtTime(v, ctx.currentTime, tc); else node.frequency.value = v; };
    if (A._acc >= tempo) {
      A._acc -= tempo;
      A._beat++;
      const phrase = inGame ? (inten > 0.45 ? BOSS_PULSE : GAME_PULSE) : MENU_MOTIF;
      const note = phrase[A._beat % phrase.length];
      // LEAD: silent on rests (clean gaps, not a held drone)
      if (note < 0 || A.muted) {
        setG(leadGain, 0);
      } else {
        const oct = inGame ? 12 : 7;
        setF(lead, midi(SCALE[note % SCALE.length] + oct), 0.008);
        const lv = inGame ? (0.04 + inten * 0.05) : 0.12;
        setG(leadGain, lv);
      }
      // BASS: a soft heartbeat pulse — every 4 beats calm, every 2 at a boss
      const pulseEvery = inGame ? (inten > 0.45 ? 2 : 4) : 4;
      const onPulse = (A._beat % pulseEvery) === 0;
      const root = inGame ? -12 : -10;
      setF(bass, midi(SCALE[(A._beat >> 1) % 3] + root), 0.03);
      setG(bassGain, A.muted ? 0 : (onPulse ? (0.07 + inten * 0.05) : 0.012));
    }
    // thruster responds to movement (quieter than before)
    const moving = g.player && (Math.abs(g.player.vx) + Math.abs(g.player.vy)) > 40;
    setG(thrGain, A.muted ? 0 : (moving ? 0.12 : 0.0));
  };

  A._voices = { lead, bass, thruster, leadGain, bassGain, thrGain, thrFilter };
  return A;
}
