# ShotCoach — pool shot studio

Web-first practice tool for pool: set up balls, design a shot (aim, tip
position, elevation, power), see the predicted outcome, and share it as PNG / GIF / JSON / link. Planned for iOS via Capacitor.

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
| Jumps | an elevated cue drives the ball into the slate; it bounces up (restitution + cloth friction), flies ballistically, bounces again until it settles. Airborne balls collide in 3D (fly over a blocker) and leave the table if they clear the rail |
| Squirt | end-mass model (Alciatore TP A.31), tunable shaft end mass |
| Ball-ball | restitution + speed-dependent friction μ(v) (Alciatore) on full 3D contact slip → cut- and spin-induced throw, spin transfer |
| Cushions | Han (2005), nose height 63.5% of ball diameter, Coulomb stick/slip |
| Pockets | jaw faces at WPA pocket angles, jaw tips as point cushions, capture circle |

Validated in `tests/physics.test.ts`: rolling distance, 5/7 rule, stop shot,
draw/follow, tangent line (stun), 30° rule (rolling), throw magnitude and its
english dependence, rail rebound, pocket capture, exact-aim solver.
`tests/jump.test.ts`: jump height, bounce, flying over a ball, off the table, massé curve direction.

All constants live in `params.ts` and are editable in the app
(Physics panel) — real tables differ mainly in cloth speed, ball cleanliness
(throw) and cushions, so calibration matters more than model choice.

## App (v0.5)

**Main screen**: the table plus a right-hand panel:
- **Tip**: tap one of the 25 presets (centre plus 3 rings × 8 directions) or drag to any point. Double-tap to centre.
  The picker is zoomed: its edge is the miscue limit (0.6 R).
- **Cue elevation** from 0 to 90°. When it is above 0, only the upper half and sides can be struck (jump / massé).
- **Power** bar.
- **Fine-aim** jog strip.

Top bar: Aim · Move · Shoot · Reset · Undo · Redo · Next · Export · ☰.

**Playing on**: after a shot the balls stay where they stopped and the next shot is played from there. Tap the table
or press Shoot during the animation to skip to the end. **Undo / Redo** step through any number of shots. **Reset**
goes back to the layout as it was dealt, and Redo can still step forward from there. After each shot the stroke resets:
centre tip, level cue, middle power. A scratch gives ball in hand: the cue ball goes on the head spot in Move mode.

**Cue stick check**: if the stick would hit a ball behind the cue ball, the cue turns red and the shot is refused, with
a hint such as "raise elevation to ≥ 24°".

**Aiming**:
- Drag on the table to aim.
- **Double-tap an object ball** to make it the target. The pockets it can go in with the current stroke light up:
  green = pots, amber = pots but scratches.
- **Tap a pocket**: the app solves the exact aim, including throw, squirt and swerve.
- With *Keep pot line* on (default), changing the tip, power or elevation re-solves the aim, so the object ball still drops
  and only the cue ball's path changes.
- A manual aim releases the lock. Double-tap the target again to pick another pocket, and once more to clear it.

**Spin view**: object-ball numbers and stripes roll with the ball.

**Menu (☰)**
- *Generator*: 2-ball (cue, 1, 8), 3-ball (cue, 1, 2, 9), 8-ball break / random, 9-ball break / random.
  - 2-ball and 3-ball random modes:
    - **All**;
    - **Snooker**: the lowest ball cannot be hit directly. The hiding ball can be anywhere between, even partly in line.
    - **Safety**: it can be hit but not made. A fake grey **B** blocker is added when needed.
    - **Shot & position**: it can be hit and made, and the working aim and stroke are loaded.
    - **Back snooker**: B sits right behind the cue ball (0–2 ball widths), so you must elevate.
  - **B** is a marker, not a ball: only the target ball bounces off it, everything else passes through, and it never
    moves in play. You can drag it in Move mode.
  - 8-ball and 9-ball random: the number of object balls is a choice (8-ball 1–15, 9-ball 1–9) or random.
    The 8 (or 9) is always on the table.
  - Seeded and reproducible. The menu stays open while you pick the layout and its options; tap the table or ✕ to close it.
  - **Lock** balls (Move mode → 🔒, long-press, or double-click) and the generator places the rest. **Next** = new layout.
- *Calibration*: built-in physics presets (approximate starting points) plus your own: save, update, remove.
  Includes slate bounce restitution and friction (jump height).
- *Settings*: table size, cue-ball style (white / red dots / half red), spin indicators (rotating
  marks, spin arrows, rotating object balls), keep pot line, diamond grid, playback speed.

**Export**: PNG, GIF (with rotating ball marks), JSON scenario, share link (layout + shot + locks; physics stays local).

Keyboard: ←/→ aim (Shift ×10, Alt ÷10), Space shoot (again = skip), R reset, Ctrl/⌘+Z undo, Shift+Ctrl/⌘+Z or Ctrl+Y redo, N next, A aim, M move, L lock, Del remove.

## Roadmap

1. **Photo → scenario** (requirement d): detect table corners → homography to
   table coordinates → detect balls → classify numbers by colour, with a manual
   correction step. Options: on-device CV (OpenCV.js) or a vision-model API
   behind a small backend.
2. Guided calibration: shoot reference shots on your table and fit μr, ball-ball
   friction and cushion parameters into a preset.
3. iOS: wrap with Capacitor; native share sheet for PNG/GIF; camera input for (1).
4. Drill library + scoring, shot history.
