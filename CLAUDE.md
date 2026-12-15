# CLAUDE.md — shotcoach

Pool practice "shot studio": Vite + TypeScript, vanilla DOM + Canvas 2D, no framework.
Target: web first, then iOS via Capacitor. See README.md for features/roadmap.

## Commands
- `npm run dev` / `npm test` (vitest) / `npm run build` (tsc + vite)
- Node here is 20.11 → Vite is pinned to 6 and Vitest to 3 (Vite 7+/rolldown needs newer Node).
- Don't wrap npm/npx in `timeout`: it runs Node as x64 under Rosetta and the arm64-only
  rollup native module fails to load.

## Architecture
- `src/physics/` is pure (no DOM) and unit-tested. Units are SI; table origin is the
  bottom-left cushion-nose corner, y up. `simulate()` is event-driven: never add a fixed time step.
- `Shot.tipX/tipY` are fractions of R; +tipX = right english, +tipY = follow.
- `src/render.ts` `View` maps world↔screen and auto-rotates to portrait on tall screens.
- `src/main.ts` holds app state and the UI; `scenario.ts` handles presets, seeded random layouts,
  JSON and URL-hash serialisation.

## Physics traps
- Racks need a tiny gap (1e-4 m); exactly frozen balls make degenerate contact roots.
- Squirt shifts the actual cut angle a lot at short range, so compare throw with squirt off (endMass→0).
- Test expectations must avoid balls returning off the far rail (a second collision changes results).
