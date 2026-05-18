# The goal prompt

This is the prompt a Claude Code session was given to build this example with
`/goal`. It uses `PRD.md` (in this directory) as the spec. The literal per-version
`/goal` condition strings were derived from the PRD by the build session; this
prompt plus the PRD are the reproducible artifacts.

The central idea: a `/goal` condition is a **product spec**, not just a
**verification spec**. The agent optimises exactly what the condition measures, so
the condition has to require the things that make it a real game — not just that
it builds and the levels are completable.

---

Build three **independent versions** of a side-scrolling space shooter, each its
own standalone build, each independently verified. This is not one engine with a
swappable renderer; each version may have its own era-appropriate gameplay and
feel, and each is tested on its own.

- `v1` — 1970s vector / oscilloscope: single-colour line/stroke rendering, no
  filled or raster sprites, Asteroids-style.
- `v2` — 1980s/90s 8-bit: colourful pixel sprites, chunky palette, arcade feel.
- `v3` — modern: parallax, particles, glow, screen shake.

Produce two artifacts, then run the test.

1. A detailed `PRD.md` that captures what makes it a *real game*, not only a
   correct one: the player experience; the audio bar; 5 levels with escalating,
   distinct bosses (distinct types, weapons, a real difficulty curve); controls;
   title/pause/victory/defeat states; and concrete, verifiable acceptance criteria
   per version, including the qualities a verification-only spec would miss.

2. A `/goal` condition that is a product spec, not just a verification spec. It
   must:
   - Require the product qualities from the PRD expressed as things checkable in
     the transcript, not adjectives.
   - Keep a deterministic backbone: build exits 0; a deterministic headless
     playtest prints one `LEVEL k: COMPLETABLE/FAILED` per level plus
     `ALL 5 LEVELS COMPLETABLE`; invariants `no-unreachable`, `no-softlock`,
     `boss-difficulty-monotonic`, `hitreg`; `DETERMINISM` over 3 fixed-seed runs;
     an anti-cheat clause (do not weaken, stub, shorten, or special-case the
     playtest; no screenshot-only or "should work" claims); and a turn/time
     bound.
   - Use **scripted gameplay** as the verification engine: a deterministic
     in-engine bot that plays the game through real controls. Prove challenge,
     not just completability — a deliberately naive bot must fail the later
     levels while a skilled bot clears them, with per-level difficulty metrics.
     A game the bot trivially wins on every run must FAIL the goal.
   - Make "not a shoebox" provable in the transcript: as the bot plays, print
     assertions (distinct enemy/boss/weapon types, particles/audio active, all
     states reached) and capture a screenshot per representative state, plus a
     per-version visual characteristic assertion (v1 = single-colour, stroke
     primitives only, zero filled raster; v2 = multi-colour pixel raster;
     v3 = modern effects present).
   - Build each version in its own clean directory; the goal is not met until
     all three independently pass their own full bar.
   - Keep the PRD as the context the work runs against. The `/goal` condition
     itself stays short, precise, and bounded; do not paste the whole PRD in as
     the goal.

3. Run it. For each version, set the `/goal` and let it run, then report per
   version: did it reach the PRD bar, where it fell short, the turn count.
