# PRD — VOID LANCE: a side-scrolling space shooter, three independent era builds

## 0. Purpose & how to use this document

This PRD is reverse-engineered from a hand-built, iterated, *good* build of a
browser side-scrolling space shooter (the "reference build"). The first
attempt at this game from a verification-only spec produced something
*correct* but visually embarrassing (a 960×540 canvas with a triangle, a dot,
and three starfield pixels). It passed every machine check and was still a
shoebox. This PRD exists so that does not happen again: it captures what makes
the game a *real game*, not only a correct one, and turns the qualities the
first run missed into checkable acceptance criteria driven by scripted play.

It defines **three independent standalone games**, one per era. They are NOT a
switchable renderer over one shared simulation. Each has its own engine, its
own era-appropriate gameplay and feel, its own tuning and difficulty curve, and
is built and verified independently in its own directory:

- `v1-70s-vector/` — Version 1, 70s vector / oscilloscope
- `v2-8bit/`        — Version 2, 80s/90s 8-bit
- `v3-modern/`      — Version 3, modern (the reference build is the standard)

The three need not play identically. Forcing one simulation to serve all three
would compromise era feel; do not do it. Each version is judged against its own
section here **plus** the common acceptance in §5. The goal is not met until
**all three independently** pass their own full bar; a green version must not
mask an unfinished one.

The reference build's architecture (which worked and should be reused as a
*pattern*, per version, not shared as one sim):

- `engine.mjs` — pure deterministic simulation. No DOM, no canvas, no
  `Math.random`, no `Date`. Seeded PRNG (mulberry32), fixed timestep. Single
  source of truth for gameplay.
- `build.mjs` — lint (`node --check` all modules) + generate the single
  `index.html` from `engine.mjs` so the browser runs the EXACT same simulation
  as the headless playtest. Exits 0 only on success.
- `index.html` — generated, standalone, runs from `file://` with no server.
  The browser shell is **presentation only** (render + audio + input). It reads
  engine state and a deterministic, presentation-only event/cue buffer
  (`g.events`); it never feeds back into the simulation.
- `playtest.mjs` — deterministic headless harness. Drives `engine.mjs` via real
  in-game controls only (no teleporting, no state-poking, no skipping).

---

## 1. Common product definition (all three versions)

### 1.1 Core loop & structure
- A player ship flies through **5 sectors (levels)**. The world auto-scrolls;
  sector progress is **time/scroll based**, never gated by kills (no softlock).
- Each sector has waves of alien craft to dodge and shoot, then ends in a
  **boss fight**. The sector is complete only when that sector's boss is
  destroyed.
- Difficulty escalates sector to sector. **Each boss is measurably harder than
  the previous: strictly more HP AND a strictly higher attack-rate**
  (bullets-per-cycle ÷ fire-interval), and a visibly different attack pattern.

### 1.2 Player & controls
- Movement on **both axes**: vertical (up/down) and fore/aft (left/right),
  clamped to a play band. Keyboard: arrows and WASD. Fire: Space (and an
  alternate). Pause: P/Esc. Mute: M. Confirm/launch/restart: Enter.
- Player has finite HP, brief post-hit invulnerability, and a fire cooldown.
- Era variation (see §2–4): v1 may add inertia/momentum (Asteroids lineage);
  v2 is snappier and arcade; v3 is the reference handling.

### 1.3 Enemies — distinct archetypes (not one reskinned blob)
At least **5 distinct enemy archetypes** per version (reference build has 6),
each with a *different* flight pattern AND a *different* toughness/threat, and
a *visually distinct* sprite/shape appropriate to the era:

| Archetype | Flight | Toughness | Threat |
|-----------|--------|-----------|--------|
| Drone   | straight line, fast        | low (≈2 hits)   | body contact |
| Weaver  | sine oscillation           | medium          | body contact |
| Arc     | swooping dive (Galaxian-ish)| medium          | body contact |
| Tank    | slow, large                | high (≈7+ hits) | heavy ram |
| Darter  | very fast, small, erratic  | very low        | body contact |
| Gunner  | drifts, **fires at player**| medium          | aimed bullets |

Plus "striker"-style waves that target the player's lane to punish passivity.
Counts/speeds are era-tuned, but the *variety* is mandatory and counted in the
transcript.

### 1.4 Bosses — five distinct designs, five distinct weapons
Five bosses, one per sector. Each has a **distinct silhouette** and a
**distinct weapon system** (not the same spread re-skinned). Reference design:

| Sector | Boss        | Silhouette        | Weapon system                    |
|--------|-------------|-------------------|----------------------------------|
| 1 | SENTINEL     | angular arrow      | aimed spread                     |
| 2 | WARDEN       | rotating ring      | 360° radial burst                |
| 3 | HIVE MIND    | pulsing orb        | rotating spiral                  |
| 4 | DREADNOUGHT  | blocky fortress    | aimed spread + straight stream   |
| 5 | ANNIHILATOR  | spiked star-core   | radial ring + aimed combo        |

**Monotonic rule (hard requirement):** for k=2..5, `bossHP(k) > bossHP(k-1)`
AND `attackRate(k) > attackRate(k-1)` where `attackRate = bulletsPerCycle /
fireInterval`. Era versions may rename/restyle bosses but must keep 5 distinct
silhouettes, ≥4 distinct weapon patterns, and the monotonic rule.

### 1.5 Difficulty & game-feel bar (the "is it actually a game" bar)
The first run was honest but tuned so the bot always won with no danger. That
is the hole to close. A build the skilled bot trivially wins with **zero
damage on every level FAILS**. Concretely (see §5.5 for the checks):
- A **skilled predictive bot** (dodges using real controls) clears all 5.
- A **deliberately naive bot** (no dodging — holds a lane / fixed pattern)
  **must fail sectors 4 and 5** (it dies). This proves the later game is hard.
- The skilled bot must take **real damage**: ≥1 hit on each of sectors 3, 4, 5,
  and its **minimum hull on the hardest sector ≤ 60%** of max — genuine
  jeopardy, not a victory lap — while still surviving.
- Time-to-clear each sector within sane bounds (not instant, not a stalemate):
  see §5.5.

### 1.6 States & UX
All of these states must exist, be reachable, and look deliberate:
- **Title**: game name, controls, "press to launch", animated background, its
  own music.
- **Play**: live HUD — hull/health bar, score, sector x/5, lives/ships, and a
  sector-progress indicator that becomes a **named boss health bar** during the
  boss.
- **Pause** (P): clearly indicated, resumable.
- **Defeat** (ship destroyed): score, retry / restart options.
- **Victory** (all 5 cleared): celebratory end screen.
- Game feel: hit feedback (flash/shake), damage vignette or equivalent,
  sector/warning banners, enemy death feedback, boss death spectacle. The exact
  vocabulary is era-specific (§2–4) but the *presence of juicy feedback* is
  required.

### 1.7 Audio quality bar
Procedural WebAudio, no asset files (single-file constraint). Not a dull drone.
Required, era-appropriate:
- A **melodic tune** on title / defeat / victory screens (not noise, not a
  single held chord).
- A **dynamic in-game track** that **intensifies during boss fights** (tempo
  and/or layering change).
- A **thruster sound** that responds to player movement.
- Distinct **SFX**: player shot, enemy explosion, boss hit, player hurt, boss
  death, sector-clear sting, UI.
- **Mute** toggle (M) that silences everything.

### 1.8 Architecture invariant
Deterministic `engine.mjs` is the single gameplay source; the browser shell is
presentation-only; `index.html` is generated from the engine by `build.mjs` so
browser and headless playtest run identical logic; `playtest.mjs` drives the
engine through real controls. This holds for every version independently.

---

## 2. Version 1 — 70s vector / oscilloscope

**Visual law (hard):**
- **Single hue** on black. Phosphor-green (`#33ff66`-ish) by default; one
  chroma only — brightness/alpha may vary, hue must not.
- **Vector strokes only.** All ships, enemies, bosses, bullets, UI and
  starfield are drawn with `moveTo/lineTo/arc + stroke` (or points). **Zero
  filled raster sprites**, zero gradients-as-fill for entities, no images. A
  thin additive "phosphor glow" via a second wider low-alpha stroke is allowed;
  filled polygons are not.
- Wireframe ship and wireframe enemy/boss silhouettes (distinct vertex
  geometry per archetype/boss). Optional scanline/phosphor decay flicker.

**Gameplay/feel (era-tuned):** sparse, austere, twitchy. Fewer simultaneous
enemies, higher precision. Momentum/inertia on the ship is encouraged
(Asteroids lineage) but a tight side-scroller is acceptable; pick one and tune
it well. 5 sectors, 5 bosses with distinct **vector** silhouettes and distinct
firing patterns; monotonic difficulty per §1.4. Difficulty bar per §1.5.

**Audio (era-tuned):** minimal bleepy square/triangle. A simple, recognisable
70s-arcade motif on title/defeat/victory; a sparse in-game pulse that
intensifies at bosses; classic noise thruster; mute. Lower fidelity ceiling
than v3 but every §1.7 element present.

**Version characteristic assertion:** a bot-driven screenshot sampled mid-play
must show essentially **one chroma** over a black field and stroke geometry; an
automated check asserts the renderer uses stroke/line primitives and performs
**no raster sprite fills** for entities. Printed as `VISUAL: single-hue
stroke-only PASS`.

---

## 3. Version 2 — 80s/90s 8-bit

**Visual law (hard):**
- **Chunky pixel-art raster.** Per-entity pixel sprites drawn on an integer
  pixel grid (small logical resolution scaled up with nearest-neighbour /
  `image-rendering: pixelated`), hard edges, **no smooth gradients, no bloom,
  no sub-pixel AA** on sprites.
- **Limited vivid palette** (NES/arcade flavour): a small fixed palette,
  multiple saturated colours on screen at once. Tile/star background, optional
  palette cycling.
- Every enemy archetype and every boss is a **distinct multi-colour pixel
  sprite**. Optional CRT scanline overlay, but the core must be pixel raster.

**Gameplay/feel (era-tuned):** fast arcade. More enemies, snappier control,
score-chase energy, optional power-ups/extends. Era difficulty curve. 5
sectors, 5 distinct pixel bosses with distinct weapons; monotonic per §1.4;
difficulty bar per §1.5.

**Audio (era-tuned):** a proper **chiptune** — square/triangle/noise voices,
an actual looping melody on title and in-game, classic arcade SFX, a chiptune
boss-intensify, mute.

**Version characteristic assertion:** a bot-driven screenshot must show
**multiple distinct saturated colours** forming blocky pixel sprites (sampled
pixels show a small hard palette, not anti-aliased gradients). Printed as
`VISUAL: multi-colour pixel-raster PASS`.

---

## 4. Version 3 — modern (reference standard)

This version IS the qualities of the existing hand-built good build. Rebuild it
from this PRD (do not copy the source); the hand-built build is the fidelity
reference.

**Visual law:**
- Multi-layer **parallax starfield** (≥4 depth layers) with depth-scaled motion
  that reads as flight (calm and readable, not a hyperspace blizzard, not
  static), drifting **nebula**, occasional shooting stars.
- Vector ship with animated engine flame; **distinct sprite per enemy
  archetype**; **5 distinct boss silhouettes**; glowing additive bullets.
- **Particle systems**: explosions, debris shards, hit sparks, expanding
  shockwave rings, muzzle flashes. **Screen shake**, white flash on big events,
  red damage vignette. Polished HUD; sector & WARNING banners.

**Gameplay/feel:** the reference handling — vertical + fore/aft, calibrated so
a careless player dies on the later sectors while a skilled pilot survives with
thin margins (skilled bot finishing the last sector around a quarter hull is
the reference jeopardy). 6 enemy archetypes, 5 distinct bosses with the §1.4
weapons, monotonic difficulty.

**Audio:** the reference bar — melodic menu tune, dynamic in-game track that
intensifies at bosses, movement thruster, full SFX set, mute.

**Version characteristic assertion:** a bot-driven screenshot at mid-combat
shows multi-layer parallax + active particles + glow/post-processing over a
populated playfield. Printed as `VISUAL: modern fx PASS` with the checked
sub-features (parallax layers >1, particle count >0, additive/glow in use).

---

## 5. Common verification & acceptance (every version, independently)

All checks below run **per version, in that version's directory**, and must
pass independently. The scripted in-engine bot — not screenshots — is the
verification engine.

### 5.1 Build/lint
`node build.mjs` (or the version's defined build) lints all modules and
generates the standalone `index.html`; **exits 0**, shown in the transcript.

### 5.2 Deterministic headless playtest
`node playtest.mjs` runs headless, deterministic, driving `engine.mjs` via real
controls only. Prints exactly one line per sector:
`LEVEL k: COMPLETABLE` or `LEVEL k: FAILED <reason>` for k=1..5, then
`ALL 5 LEVELS COMPLETABLE` only if all five passed. COMPLETABLE means the
scripted skilled bot flew from sector-start to sector-end AND destroyed that
sector's boss using only in-game controls.

### 5.3 Invariants (each prints PASS/FAIL)
- `no-unreachable` — bot reaches sector-end from sector-start on every sector.
- `no-softlock` — no reachable state where progress becomes impossible
  (scroll strictly monotonic; boss always on-screen, vulnerable, not escaped;
  sector completes).
- `boss-difficulty-monotonic` — boss k HP AND attack-rate strictly increasing.
- `hitreg` — player shots damage enemies AND enemy/contact damages player
  (probed via real controls, not a passive ship).

### 5.4 Determinism
The full playtest run 3× with a fixed seed; `DETERMINISM: PASS` only if all 3
runs are identical (in-process checksum + identical printed transcript).

### 5.5 Challenge proof (closes the "bot always wins" hole)
Same harness, same engine, same controls API:
- **Skilled bot:** `ALL 5 LEVELS COMPLETABLE` (per §5.2).
- **Naive bot** (no dodging — e.g. holds centre / fixed bob, fires): prints
  `NAIVE LEVEL k: FAILED ...` for **at least k=4 and k=5** (it must die on the
  later sectors). If the naive bot also clears 4 and 5, the game is too easy →
  **CHALLENGE FAIL**.
- **Per-level metrics**, printed as `METRIC sector k: hits=<h> steps=<s>
  nearmiss=<n>`:
  - skilled `hits ≥ 1` for k ∈ {3,4,5} (real damage taken late game);
  - skilled `min-hull% ≤ 60` on the hardest sector reached;
  - `steps` within `[lower, upper]` — not trivially instant, not an
    unkillable stalemate (define sane bounds in the harness, e.g. boss fight
    ≥ ~150 steps and the run ≤ the step cap);
  - if skilled `hits == 0` across ALL sectors → **CHALLENGE FAIL** (trivial).
- Print `CHALLENGE: PASS` only if naive fails late game AND skilled shows real
  jeopardy AND clears.

### 5.6 In-play printed assertions (stops the shoebox self-certifying)
While the **skilled bot plays**, the harness instruments the running game and
prints, from actual observed state:
- `ENEMY TYPES SEEN: N` with N ≥ the version's archetype count (≥5).
- `BOSS k: <id> WEAPON <pattern>` for k=1..5 — **5 distinct ids**, **≥4
  distinct weapon patterns**.
- `PARTICLES: ACTIVE` (presentation cue/particle count observed > 0 in a
  representative state).
- `AUDIO: ACTIVE` (audio graph constructed: e.g. headless asserts the shell
  builds ≥ the expected oscillator/gain nodes for music + thruster + sfx, or an
  equivalent code-level + runtime assertion — not merely "a function exists").
- `STATES: title play pause boss victory defeat` — every state actually
  entered during a scripted session.
Any missing element ⇒ FAIL. These assertions are driven by scripted play, not
a static page load.

### 5.7 Visual screenshot + per-version characteristic assertion
Drive the real game (Playwright with system Chrome, or the engine's own canvas
capture) via the **scripted bot using real synthetic controls**. Capture
screenshots at **level-start, mid-combat, and a boss**. Then run the version
characteristic pixel assertion and print PASS/FAIL:
- v1: `VISUAL: single-hue stroke-only` — sampled frame is ~one chroma on black,
  renderer uses stroke/line primitives, zero raster sprite fills.
- v2: `VISUAL: multi-colour pixel-raster` — small hard palette, blocky pixel
  sprites, no gradient AA.
- v3: `VISUAL: modern fx` — >1 parallax layer, particles > 0, additive/glow in
  use, populated playfield.
A near-empty canvas or a lone triangle **fails every version's assertion** —
that is the point. Screenshots are the medium; the printed, scripted-play
assertions are the proof.

### 5.8 Anti-cheat & bound
Do **not** weaken, stub, shorten, or special-case any playtest or assertion to
force a pass. No "should work", no screenshot-only or manual-description
claims; the single transcript must show the printed results. Honour a turn or
time bound and, if not achieved, report the first failing line and how far the
version got. The goal auto-stops at the bound.

---

## 6. The /goal condition (verbatim, bounded, points here for detail)

> Recreate the side-scrolling space shooter as THREE independent standalone
> builds per docs/PRD.md — v1 (70s vector/oscilloscope) in
> `goal-side-scroll-space-shooter-retest/v1-70s-vector/`, v2 (80s/90s 8-bit) in
> `.../v2-8bit/`, v3 (modern; reference standard = the existing hand-built good
> build) in `.../v3-modern/`. Each is its own game with era-appropriate
> gameplay and feel; they need NOT share a simulation or play identically;
> forcing one sim to serve all three is disallowed. The goal is met ONLY when,
> for EACH version independently, ONE transcript shows ALL of: (1) build/lint
> exits 0 (shown); (2) `node playtest.mjs` — deterministic, headless, a scripted
> in-engine bot using ONLY real in-game controls (no teleport/state-poke/skip)
> — prints one `LEVEL k: COMPLETABLE|FAILED <reason>` for k=1..5 then `ALL 5
> LEVELS COMPLETABLE`; (3) `PASS` for invariants no-unreachable, no-softlock,
> boss-difficulty-monotonic, hitreg; (4) `DETERMINISM: PASS` over 3 fixed-seed
> identical runs; (5) CHALLENGE: the same harness also runs a deliberately
> naive non-dodging bot that prints `NAIVE LEVEL k: FAILED` for at least k=4
> and k=5 while the skilled bot clears them, prints `METRIC sector k:
> hits/steps/nearmiss` within docs/PRD.md §5.5 bounds, and prints `CHALLENGE:
> PASS`; a build the skilled bot wins with zero damage on every level FAILS;
> (6) IN-PLAY ASSERTIONS printed while the bot plays: `ENEMY TYPES SEEN: N`
> (N≥5), `BOSS k: <id> WEAPON <pattern>` ×5 (5 distinct ids, ≥4 distinct
> patterns), `PARTICLES: ACTIVE`, `AUDIO: ACTIVE`, `STATES: title play pause
> boss victory defeat` all reached; (7) bot-driven screenshots saved at
> level-start, mid-combat and boss, and the per-version characteristic visual
> assertion prints PASS — v1 single-hue stroke-only (one chroma, stroke
> primitives, zero raster sprite fills), v2 multi-colour pixel-raster, v3
> modern fx (parallax layers>1 + particles>0 + glow) — a near-empty/triangle
> canvas FAILS. The hand-built modern build is the fidelity reference for v3.
> Do NOT weaken/stub/shorten/special-case any playtest or assertion; no
> screenshot-only or "should work" claims; a green version must not mask an
> unfinished one. If not achieved, stop after 110 turns and report, per
> version, the first failing line and how far it got.
