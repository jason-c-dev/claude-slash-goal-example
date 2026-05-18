// VOID LANCE v2 — chiptune audio. Procedural WebAudio, no asset files.
// Pure spec + a builder that runs against ANY AudioContext-shaped object
// (the real browser one, or the headless fake the playtest uses to assert
// the graph is actually constructed — not merely "a function exists").

// Note name -> frequency (equal temperament, A4 = 440).
const NOTE = (() => {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const m = {};
  for (let o = 1; o <= 7; o++)
    for (let i = 0; i < 12; i++) {
      const n = (o - 4) * 12 + (i - 9);
      m[names[i] + o] = 440 * Math.pow(2, n / 12);
    }
  m['--'] = 0;
  return m;
})();

// Real, recognisable looping chiptune melodies (lead + bass), not held chords.
const TITLE_LEAD = ['E5', 'B4', 'C5', 'D5', 'C5', 'B4', 'A4', 'A4', 'C5', 'E5', 'D5', 'C5', 'B4', '--', 'D5', 'E5',
                    'C5', 'A4', 'A4', '--', 'D5', 'F5', 'A5', 'G5', 'F5', 'E5', 'C5', 'E5', 'D5', 'C5', 'B4', '--'];
const TITLE_BASS = ['A2', 'A2', 'E2', 'E2', 'F2', 'F2', 'C2', 'C2', 'G2', 'G2', 'D2', 'D2', 'A2', 'A2', 'E2', 'E2'];
const PLAY_LEAD  = ['A4', 'C5', 'E5', 'A5', 'G5', 'E5', 'C5', 'E5', 'F5', 'D5', 'B4', 'D5', 'E5', 'C5', 'A4', '--',
                    'A4', 'E5', 'A5', 'C6', 'B5', 'G5', 'E5', 'G5', 'F5', 'A5', 'D5', 'F5', 'E5', '--', 'C5', '--'];
const PLAY_BASS  = ['A2', 'A2', 'A2', 'E2', 'F2', 'F2', 'F2', 'C2', 'G2', 'G2', 'G2', 'D2', 'A2', 'A2', 'E2', 'E2'];
const BOSS_LEAD  = ['E5', 'E5', 'G5', 'E5', 'A5', 'G5', 'E5', 'D5', 'E5', 'E5', 'C6', 'B5', 'A5', 'G5', 'E5', 'D5',
                    'E5', 'G5', 'A5', 'C6', 'B5', 'A5', 'G5', 'F5', 'E5', 'D5', 'C5', 'D5', 'E5', 'G5', 'A5', 'B5'];
const BOSS_BASS  = ['E2', 'E2', 'E2', 'E2', 'A2', 'A2', 'A2', 'A2', 'C2', 'C2', 'C2', 'C2', 'D2', 'D2', 'B1', 'B1'];

export function audioSpec() {
  return {
    tracks: {
      // tempo = notes per second; layers = simultaneous voices.
      title: { tempo: 4,  layers: ['square', 'triangle'],          lead: TITLE_LEAD, bass: TITLE_BASS, drums: false },
      play:  { tempo: 5,  layers: ['square', 'triangle', 'noise'], lead: PLAY_LEAD,  bass: PLAY_BASS,  drums: true  },
      // Boss intensifies: faster tempo AND an extra layer (PRD §1.7).
      boss:  { tempo: 8,  layers: ['square', 'square2', 'triangle', 'noise'], lead: BOSS_LEAD, bass: BOSS_BASS, drums: true },
      victory: { tempo: 6, layers: ['square', 'triangle'], lead: TITLE_LEAD, bass: TITLE_BASS, drums: false },
      defeat:  { tempo: 4, layers: ['triangle'],           lead: ['A3', 'G3', 'F3', 'E3', 'D3', 'C3', 'B2', 'A2'], bass: ['A1', 'A1', 'E1', 'E1'], drums: false }
    },
    // Distinct SFX (PRD §1.7): player shot, enemy explosion, boss hit,
    // player hurt, boss death, sector-clear sting, UI, enemy/boss fire, warning.
    sfx: {
      'sfx:shot':        { type: 'square',   f0: 760, f1: 1080, dur: 0.045, vol: 0.05 },
      'sfx:boom':        { type: 'noise',    f0: 320, f1: 60,   dur: 0.22, vol: 0.16 },
      'sfx:bosshit':     { type: 'square',   f0: 220, f1: 110,  dur: 0.05, vol: 0.07 },
      'sfx:hurt':        { type: 'sawtooth', f0: 200, f1: 70,   dur: 0.30, vol: 0.20 },
      'sfx:bossdeath':   { type: 'noise',    f0: 480, f1: 30,   dur: 0.90, vol: 0.24 },
      'sfx:sectorclear': { type: 'triangle', f0: 523, f1: 1046, dur: 0.55, vol: 0.18 },
      'sfx:ui':          { type: 'square',   f0: 660, f1: 990,  dur: 0.08, vol: 0.12 },
      'sfx:efire':       { type: 'square',   f0: 440, f1: 330,  dur: 0.06, vol: 0.05 },
      'sfx:bossfire':    { type: 'sawtooth', f0: 330, f1: 180,  dur: 0.09, vol: 0.07 },
      'sfx:bossdeath2':  { type: 'noise',    f0: 200, f1: 20,   dur: 0.60, vol: 0.18 },
      'sfx:pdeath':      { type: 'sawtooth', f0: 300, f1: 40,   dur: 0.70, vol: 0.22 },
      'sfx:warning':     { type: 'square',   f0: 740, f1: 740,  dur: 0.40, vol: 0.12 }
    },
    thruster: { type: 'noise', baseVol: 0.0, maxVol: 0.10, lp: 600 }
  };
}

// Construct the full audio graph on `ctx`. Works on the real WebAudio API and
// on the headless fake. Returns the node tally (used by the AUDIO assertion).
export function buildGraph(ctx, spec) {
  const s = spec || audioSpec();
  const tally = { osc: 0, gain: 0, buffer: 0, bufferSrc: 0, filter: 0 };
  const master = ctx.createGain(); tally.gain++;
  if (master.gain) master.gain.value = 0.5;
  if (master.connect) master.connect(ctx.destination);

  const voices = {};
  const mkOsc = (typ) => {
    const o = ctx.createOscillator(); tally.osc++;
    const gn = ctx.createGain(); tally.gain++;
    if (o.type !== undefined) o.type = (typ === 'square2' ? 'square' : (typ === 'noise' ? 'triangle' : typ));
    if (o.connect) o.connect(gn);
    if (gn.connect) gn.connect(master);
    if (gn.gain) gn.gain.value = 0;
    if (o.start) o.start(0);
    return { o, gn };
  };

  // Music voices: one oscillator pair per layer across every track.
  const layerSet = new Set();
  for (const tk in s.tracks) for (const L of s.tracks[tk].layers) layerSet.add(L);
  for (const L of layerSet) voices[L] = mkOsc(L);
  // Lead + bass dedicated voices.
  voices.lead = mkOsc('square');
  voices.bass = mkOsc('triangle');

  // Noise buffer for drums / explosions / thruster.
  const nbuf = ctx.createBuffer(1, 4096, 44100); tally.buffer++;
  if (nbuf.getChannelData) {
    const d = nbuf.getChannelData(0);
    let r = 12345;
    for (let i = 0; i < d.length; i++) { r = (r * 1103515245 + 12345) & 0x7fffffff; d[i] = (r / 0x3fffffff) - 1; }
  }
  const noiseSrc = ctx.createBufferSource(); tally.bufferSrc++;
  if (noiseSrc.buffer !== undefined) noiseSrc.buffer = nbuf;
  if (noiseSrc.loop !== undefined) noiseSrc.loop = true;
  const noiseGain = ctx.createGain(); tally.gain++;
  const noiseLP = ctx.createBiquadFilter ? ctx.createBiquadFilter() : null;
  if (noiseLP) { tally.filter++; if (noiseLP.type !== undefined) noiseLP.type = 'lowpass'; }
  if (noiseSrc.connect) noiseSrc.connect(noiseLP || noiseGain);
  if (noiseLP && noiseLP.connect) noiseLP.connect(noiseGain);
  if (noiseGain.connect) noiseGain.connect(master);
  if (noiseGain.gain) noiseGain.gain.value = 0;
  if (noiseSrc.start) noiseSrc.start(0);

  // Thruster: its own filtered noise voice that tracks player movement.
  const thrSrc = ctx.createBufferSource(); tally.bufferSrc++;
  if (thrSrc.buffer !== undefined) thrSrc.buffer = nbuf;
  if (thrSrc.loop !== undefined) thrSrc.loop = true;
  const thrGain = ctx.createGain(); tally.gain++;
  if (thrGain.gain) thrGain.gain.value = 0;
  if (thrSrc.connect) thrSrc.connect(thrGain);
  if (thrGain.connect) thrGain.connect(master);
  if (thrSrc.start) thrSrc.start(0);

  return {
    ctx, master, voices, noiseGain, thrGain, spec: s, tally,
    sfxCount: Object.keys(s.sfx).length
  };
}

// Minimum graph the AUDIO assertion expects to have been built at runtime.
export function expectedNodeFloor() {
  const s = audioSpec();
  const layers = new Set();
  for (const tk in s.tracks) for (const L of s.tracks[tk].layers) layers.add(L);
  return {
    osc: layers.size + 2,          // every layer + dedicated lead & bass
    gain: layers.size + 2 + 3,     // voice/lead/bass gains + master + noise + thruster
    bufferSrc: 2,                  // noise + thruster
    sfx: Object.keys(s.sfx).length
  };
}
