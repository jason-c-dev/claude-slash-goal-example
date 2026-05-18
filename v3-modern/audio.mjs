// VOID LANCE — v3 modern. Procedural WebAudio (no asset files).
// Presentation only. Driven by engine state + g.events; never feeds back.
// Works against a real AudioContext (browser) and a counting MockAudioContext
// (headless AUDIO assertion). Soft, low, non-repetitive: a longer melodic
// phrase with rests, plucked envelopes, gentle voices, a dynamic boss layer,
// a movement thruster and a full SFX set.

// A longer, more varied phrase (semitones from A; -99 = rest). Quarter-note
// paced so it does not feel frantic or loop too tightly.
const MENU_MELODY = [
  0, 4, 7, -99, 9, 7, 4, -99, 2, 5, 9, 12, -99, 7, 4, -99,
  -3, 0, 4, -99, 5, 2, 0, -99, 7, -99, 4, 0, -5, -99, 0, -99,
];
const GAME_BASS = [0, -99, -5, -99, 3, -99, -2, -99, -7, -99, -5, -99];

function ntof(semi) { return 220 * Math.pow(2, semi / 12); }

export function createAudio(ctx) {
  const master = ctx.createGain();
  master.gain.value = 0.0;
  master.connect(ctx.destination);

  // gentle low-pass on the music bus so nothing is shrill
  const musicBus = ctx.createGain();
  const musicFilt = ctx.createBiquadFilter();
  musicFilt.type = 'lowpass';
  musicFilt.frequency.value = 1700;
  musicBus.gain.value = 0.34;
  musicBus.connect(musicFilt);
  musicFilt.connect(master);

  function voice(type, g0) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = 220;
    g.gain.value = g0;
    o.connect(g); g.connect(musicBus);
    o.start(0);
    return { o, g, base: g0 };
  }
  // soft waveforms only — no raw square/saw drone
  const lead = voice('triangle', 0.0);
  const bass = voice('sine', 0.0);
  const pad = voice('sine', 0.0);
  const bossLayer = voice('triangle', 0.0);

  // thruster: filtered low rumble that responds to movement (quiet)
  const thrustOsc = ctx.createOscillator();
  const thrustGain = ctx.createGain();
  const thrustFilt = ctx.createBiquadFilter();
  thrustOsc.type = 'sawtooth';
  thrustOsc.frequency.value = 64;
  thrustFilt.type = 'lowpass';
  thrustFilt.frequency.value = 260;
  thrustGain.gain.value = 0.0;
  thrustOsc.connect(thrustFilt);
  thrustFilt.connect(thrustGain);
  thrustGain.connect(master);
  thrustOsc.start(0);

  const A = {
    muted: false,
    state: 'title',
    boss: false,
    _step: 0,
    _stepT: 0,
    _bpm: 72,
    _vol: 0.30,

    setMuted(m) {
      A.muted = m;
      master.gain.value = m ? 0.0 : A._vol;
    },

    setState(state) {
      A.state = state;
      const inGame = state === 'play' || state === 'boss' || state === 'pause';
      // quiet, gated voices — the per-note envelope does the work
      lead.base = 0.045;
      bass.base = inGame ? 0.05 : 0.04;
      pad.g.gain.value = (state === 'victory' || state === 'title') ? 0.018 : 0.012;
      A.boss = state === 'boss';
      bossLayer.base = A.boss ? 0.035 : 0.0;
      // slow tempos: calm menus, steady play, only modest boss lift
      A._bpm = state === 'boss' ? 104 : (state === 'title' ? 66 : 84);
      A._vol = state === 'title' ? 0.26 : 0.30;
      if (!A.muted) master.gain.value = A._vol;
    },

    setThrust(level) {
      const l = Math.max(0, Math.min(1, level));
      thrustGain.gain.value = A.muted ? 0 : 0.022 * l;
      thrustFilt.frequency.value = 180 + 240 * l;
    },

    sfx(kind) {
      if (A.muted) return;
      const now = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(master);
      let f0 = 440, f1 = 220, dur = 0.12, type = 'triangle', peak = 0.10;
      switch (kind) {
        case 'pShoot': f0 = 760; f1 = 360; dur = 0.07; type = 'triangle'; peak = 0.05; break;
        case 'enemyHit': f0 = 300; f1 = 170; dur = 0.05; type = 'triangle'; peak = 0.05; break;
        case 'explosion': f0 = 170; f1 = 44; dur = 0.26; type = 'sawtooth'; peak = 0.12; break;
        case 'bigExplosion': f0 = 120; f1 = 30; dur = 0.5; type = 'sawtooth'; peak = 0.16; break;
        case 'bossHit': f0 = 250; f1 = 150; dur = 0.06; type = 'triangle'; peak = 0.07; break;
        case 'playerHurt': f0 = 200; f1 = 70; dur = 0.24; type = 'sawtooth'; peak = 0.14; break;
        case 'bossDeath': f0 = 90; f1 = 22; dur = 0.8; type = 'sawtooth'; peak = 0.18; break;
        case 'sectorClear': f0 = 520; f1 = 880; dur = 0.42; type = 'triangle'; peak = 0.11; break;
        case 'ui': f0 = 620; f1 = 880; dur = 0.09; type = 'triangle'; peak = 0.07; break;
        case 'warning': f0 = 280; f1 = 280; dur = 0.34; type = 'sawtooth'; peak = 0.12; break;
        default: break;
      }
      o.type = type;
      o.frequency.setValueAtTime(f0, now);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      o.start(now);
      o.stop(now + dur + 0.02);
    },

    // quarter-note sequencing with a plucked envelope (no sustained buzz)
    update(dt) {
      A._stepT += dt;
      const spb = 60 / A._bpm;
      if (A._stepT < spb) return;
      A._stepT -= spb;
      A._step++;
      const now = ctx.currentTime;
      const env = (vc, peak) => {
        if (peak <= 0) { vc.g.gain.value = 0; return; }
        vc.g.gain.cancelScheduledValues(now);
        vc.g.gain.setValueAtTime(0.0001, now);
        vc.g.gain.exponentialRampToValueAtTime(peak, now + 0.02);
        vc.g.gain.exponentialRampToValueAtTime(0.0001, now + spb * 0.92);
      };
      const onMenu = A.state === 'title' || A.state === 'victory'
        || A.state === 'defeat';
      const ln = MENU_MELODY[A._step % MENU_MELODY.length];
      const bn = GAME_BASS[A._step % GAME_BASS.length];
      if (ln === -99) { lead.g.gain.value = 0; }
      else {
        lead.o.frequency.setValueAtTime(
          ntof(ln + (onMenu ? 12 : (A.boss ? 19 : 14))), now);
        env(lead, lead.base);
      }
      if (bn === -99) { bass.g.gain.value = 0; }
      else {
        bass.o.frequency.setValueAtTime(ntof(bn - 12), now);
        env(bass, bass.base);
      }
      if (A.boss && bossLayer.base > 0 && (A._step & 1) === 0) {
        const n = MENU_MELODY[(A._step * 3) % MENU_MELODY.length];
        if (n !== -99) {
          bossLayer.o.frequency.setValueAtTime(ntof(n + 7), now);
          env(bossLayer, bossLayer.base);
        }
      }
    },

    pump(events) {
      for (const e of events) {
        if (e.type === 'pShoot') A.sfx('pShoot');
        else if (e.type === 'enemyHit') A.sfx('enemyHit');
        else if (e.type === 'explosion') A.sfx('explosion');
        else if (e.type === 'bigExplosion') A.sfx('bigExplosion');
        else if (e.type === 'bossHit') A.sfx('bossHit');
        else if (e.type === 'playerHurt') A.sfx('playerHurt');
        else if (e.type === 'bossDeath') A.sfx('bossDeath');
        else if (e.type === 'sectorClear') A.sfx('sectorClear');
        else if (e.type === 'warning' || e.type === 'novaStart') A.sfx('warning');
        else if (e.type === 'ui' || e.type === 'launch') A.sfx('ui');
      }
    },

    _audit() {
      return {
        oscillators: ctx._counts ? ctx._counts.osc : 0,
        gains: ctx._counts ? ctx._counts.gain : 0,
        filters: ctx._counts ? ctx._counts.filter : 0,
      };
    },
  };

  A.setMuted(false);
  return A;
}
