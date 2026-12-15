# ShotCoach — pool shot studio

Web-first practice tool for pool: set up balls, design a shot (aim, tip
position, elevation, power), see the predicted outcome, compare variations,
and share it as PNG / GIF / JSON / link. Planned for iOS via Capacitor.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # physics validation suite
npm run build
```

## Physics engine (`src/physics/`)

Event-based and analytic: between events every ball moves on a closed-form
trajectory (sliding → rolling → spinning → stationary). Collision times are the
exact roots of quadratic/quartic polynomials, so there is no time-step error.

| Effect | Model |
|---|---|
| Cloth motion | sliding / rolling / spinning friction, closed form |
| Cue strike | impulse along the cue axis at the tip contact point; tip restitution, cue mass, elevation (swerve/massé) |
| Squirt | end-mass model (Alciatore TP A.31), tunable shaft end mass |
| Ball-ball | restitution + speed-dependent friction μ(v) (Alciatore) on full 3D contact slip → cut- and spin-induced throw, spin transfer |
| Cushions | Han (2005), nose height 63.5% of ball diameter, Coulomb stick/slip |
| Pockets | jaw faces at WPA pocket angles, jaw tips as point cushions, capture circle |

Validated in `tests/physics.test.ts`: rolling distance, 5/7 rule, stop shot,
draw/follow, tangent line (stun), 30° rule (rolling), throw magnitude and its
english dependence, rail rebound, pocket capture, exact-aim solver.

All constants live in `params.ts` and are editable in the app
(Physics panel) — real tables differ mainly in cloth speed, ball cleanliness
(throw) and cushions, so calibration matters more than model choice.

## Features (v0.1)

- 9 / 8 / 7 ft tables (tournament 9 ft default); 9-ball & 8-ball racks, drills
- Seeded random layouts (same seed → same layout, shareable)
- Drag-to-aim with 0.01° fine adjust, tip picker, elevation, power
- Live predicted paths, ghost ball, final positions, throw/cut/spin readout
- Ghost-ball aim vs **exact aim** (solver includes throw + squirt + swerve)
- Variation overlay: draw↔follow, english, power, aim ±0.5°
- Animated playback (slow-mo), "play on" from the result
- Export PNG, GIF; save/load JSON; share link (state in URL hash); autosave

Keyboard: ←/→ aim (Shift ×10, Alt ÷10), Space shoot/reset, A aim, M move, Del remove.

## Roadmap

1. **Photo → scenario** (requirement d): detect table corners → homography to
   table coordinates → detect balls → classify numbers by colour, with a manual
   correction step. Options: on-device CV (OpenCV.js) or a vision-model API
   behind a small backend.
2. Calibration mode: shoot reference shots on your table, fit μr, ball-ball
   friction and cushion parameters.
3. iOS: wrap with Capacitor; native share sheet for PNG/GIF; camera input for (1).
4. Drill library + scoring, shot history.
