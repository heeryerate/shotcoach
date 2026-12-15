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

## App (v0.2)

**Main screen** is just the table plus three controls: power bar, cue-tip position, aim angle
(±1/0.1/0.01° nudges and a 0.01°/px jog strip). Top bar: Aim · Move · Shoot · Reset · Next · Export · ☰.
On a phone the table turns portrait and the controls move to a bottom strip.

**Menu (☰)**
- *Generator*: 2-ball (cue, 1, 8), 3-ball (cue, 1, 2, 9), 8-ball break / random, 9-ball break / random.
  Difficulty for random sets: **snooker allowed**, **safety** (target hittable, nothing makeable),
  **shot & position** (a stroke pots the target and leaves a shot on the next ball), **best effort shot**.
  Every claimed shot is checked by the simulator, and the app loads the aim and stroke that work. Seeded and
  reproducible. **Lock** balls (Move mode → 🔒, long-press, or double-click) and the generator places the rest. **Next** = new layout.
- *Calibration*: built-in physics presets (approximate starting points) plus your own: save, update, remove.
- *Settings*: table size, cue-ball style (white / red dots / half red), spin indicators (rotating
  marks, spin arrows, tip dot), diamond grid, playback speed.
- *Tools*: ghost-ball vs **exact aim** (solver includes throw + squirt + swerve), full outcome readout.

**Export**: PNG, GIF (with rotating ball marks), JSON scenario, share link (layout + shot + locks; physics stays local).

Keyboard: ←/→ aim (Shift ×10, Alt ÷10), Space shoot/reset, N next, A aim, M move, L lock, Del remove.

## Roadmap

1. **Photo → scenario** (requirement d): detect table corners → homography to
   table coordinates → detect balls → classify numbers by colour, with a manual
   correction step. Options: on-device CV (OpenCV.js) or a vision-model API
   behind a small backend.
2. Guided calibration: shoot reference shots on your table and fit μr, ball-ball
   friction and cushion parameters into a preset.
3. iOS: wrap with Capacitor; native share sheet for PNG/GIF; camera input for (1).
4. Drill library + scoring, shot history.
