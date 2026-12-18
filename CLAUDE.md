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
- Table geometry comes from `references/pool-table-reference`. `tests/table.test.ts` checks `makeTable` against its
  `geometry/*.json`. Balls and pockets never scale between tables.
- `src/render.ts` `View` maps world↔screen and auto-rotates to portrait on tall screens.
- Layout: `fitStage` (controller) sizes the table and the stroke panel together.
  - The panel is a fixed design scaled by `--k`: 99 × 600 beside a flat table, 74 × 520 beside an upright one on a
    phone. Its height always equals the table's.
  - Panel sizes in CSS are `calc(N px * var(--k, 1))`.
  - On a fine pointer, `fitPage` picks the page mode and scale:
    - portrait (`body.portrait`: upright table, a one-line icon-only top bar, about 550 px) when height > 1.2 × width;
    - below the floor (980 × 590 landscape, 560 × 820 portrait) `body.scaled` lays the page out at the floor and
      shrinks it with `transform: scale(--s)`.
  - Pointer and drawing code must measure with `getBoundingClientRect` (never `offsetWidth`/`clientWidth`), or it
    breaks when scaled.
  - A window resize emits `'viewport'`, which makes the panel canvases refit.
  - Panel card values (`fitValue` in hud.ts) are sized for the widest value the card can show, never stacked, so
    the header height and the pickers below never move as the value changes.
  - The header above the table (`fitHead` in verdict.ts) falls back to the short labels
    (`layoutLabel(true)`, `tableLabel(true)`, `statusLine(…, true)`), then hides the table chip, so the foul badge fits.
  - Phones (the v0.18.11 block at the end of style.css): fine aim is an upright bar (the jog code in hud.ts picks its
    drag axis from the bar's shape), the menu is a card under the top bar (`--bar-b`, set in menu.ts), and "add a
    ball" is the `#addMenu` grid instead of the `#addSel` select.
  - Text is not selectable on purpose (`user-select: none` on body, so a long press opens no iOS menu); `input` and
    `textarea` opt back in.
  - Every small-screen `@media` rule (and the `matchMedia` in topbar.ts) carries `and (pointer: coarse)`: keep it on
    new ones.
- `src/state.ts` holds state, a topic event bus (`on`/`emit`) and localStorage keys. `src/controller.ts` owns the
  sim, the table canvas, pointer input and every action. UI widgets live in `src/ui/` (top bar, HUD, menu tabs)
  and only call controller functions and listen to topics. `main.ts` only boots.
- `src/generator.ts` is pure: seeded layouts and difficulty modes, and every "makeable" claim is confirmed with
  `solveAim` + `simulate`. It returns the verified aim **and** stroke (keep them together in tests). The app itself
  always puts a fresh stroke on the controls (`freshStroke` in the controller: centre, level, 2.5 m/s or 9 m/s on a
  break) and re-solves a locked pot line for it.
- Power ranges (`src/power.ts`): 5 m/s max for ordinary shots, 11 m/s for an 8-/9-ball break (`isBreakNow`,
  `speedMax` in the controller). `setShot` clamps the speed to the active range.
- `src/embed.ts` (pure, tested) writes the scenario JSON into exported PNGs (a `tEXt` chunk with the keyword
  "ShotCoach") and GIFs (a comment extension). `src/ui/importImage.ts` owns every way in: the Import menu, the file
  inputs, paste and drop. Embedded scenario → exact restore; any other picture → the review screen; text → JSON or
  link.
- `src/imageImport/` is pure and tested:
  - `scale.ts`: `shrink` to `DETECT_SIDE` (900 px). The thresholds are tuned for pictures about 700–900 px wide, so
    the import screen detects on a shrunk copy and draws the sharp original. A 2500 px phone screenshot detected at
    full size finds dozens of fake balls;
  - `homography.ts`: 4-point DLT;
  - `detect.ts`: corners from two cues.
    - The cloth outline: `clothRegion` (commonest colour in the middle, its largest region, its hull, which runs to
      the cushion backs) → `quadFromHull` (side lines fitted away from the corner notches) → `cornersFromCloth`,
      where side-pocket notches decide the long axis.
    - The dark pocket holes (`findCorners`). Pocket candidates must sit at the cloth's edge: inside the outline by
      < 6% of the diagonal, or outside it by < 2%. That rules out balls, shadows and caption text.
    - Pockets win when their nose rectangle is ≥ 90% cloth (`clothFit`); otherwise the better fit ≥ 0.85 wins.
    - Then: pockets → corners (BL, BR, TR, TL), the focal length from the cloth homography so balls map on
    the plane z = R, ball regions, and colour guesses (cue and 8 only). On a coloured cloth, shadows (the cloth's
    RGB direction, darker) stay cloth, and bright cloth-hued pixels (reflections) are left out of a ball's colour.
    Touching balls are split by distance-transform peaks (`splitCluster`), or by colour when one hides behind the
    other (`splitByColour`). `mergeParts` only joins pieces that still fit one ball. When no ball passes the cue
    test, the clearly whitest one becomes the cue. Deep contact shadows (cloth-hued, no highlight above the cloth,
    or a hollow piece split off a ball) are dropped, and two finds within 1.2 R are one ball;
  - `place.ts`: clamping, the 2R + 1e-4 separation, provisional numbers.
  - `size.ts`: the table size from the ball radius by area (`ImgBall.rArea`) against the mapped radius, and the
    aspect only when both vanishing points are finite (else 2:1). `suggestTable` picks a spec within 6%, else a
    custom size.
  - Custom tables are the key `custom:<L>x<W>` (inches). `tableSpec(key)` in `table.ts` resolves every table key:
    never index `TABLE_SPECS` with `st.settings.tableKey`.
  - `src/ui/importImage.ts` is the review screen. `st.layoutFrom = 'image'` (header "· from image") is saved in the
    scenario's `layout.from`.
- Replay (`st.replay`) is display-only: `draw()` paints `st.lastShot` instead of the live set-up while it plays.
- `src/physicsPresets.ts`: built-in plus user presets (pure list functions plus storage helpers).
- Airborne balls (`state: 'airborne'`, `Ball.z` = height of the ball bottom, `vz`) come from elevated strikes via
  `slateBounce`. The bounce at the hit uses `muSlateStrike` (default 0), not `muSlate`: with friction there the
  massé spin dies in one instant and the path kinks instead of curving. `VZ_MIN` (0.25 m/s, ~3 mm) keeps tiny hops
  on the cloth. The ball-ball quartic includes z terms. Pockets only capture grounded balls (and landings).
  A ball whose bottom is above the rail top at a cushion is removed with an `offTable` event.
- Play continues: `finishShot` (controller) commits the final positions to `st.balls` and to the pure undo/redo
  stack in `src/history.ts`. `setLayout` resets that stack.
- Generator: id 16 (`BLOCKER_ID`, defined in `simulate.ts`) is the grey "B" ball. It is a normal ball in physics, but it is
  never a target, and in the rules it is neutral (respotted). `cueObstruction` ignores cues below `CUE_CHECK_MIN_ELEV` (10°),
  except in back-snooker mode (`cueCheckMin()` in the controller passes 0).
  `src/physics/cue.ts` checks whether the cue stick hits a ball, and the controller refuses blocked shots. Modes apply to 2-/3-ball only,
  and `setIds` picks the ball subset for 8-/9-ball random.
- `src/tip.ts`: tip presets, snapping and clamping. An elevated cue (elevDeg > 0) forces tipY ≥ 0, enforced in `setShot`.
- Auto-aim (`autoAim` in the controller, `st.settings.autoAim`) targets `lowestLegal(game, balls)` from `rules.ts`.
  It runs after a shot (fouls too, not after a game end), after import, and on generator deals, except breaks and
  hidden-target modes. It never runs on undo/redo.
- Auto next (`armNext` in the controller, `st.settings.autoNext`): `finishShot` arms a 2 s timer when a generator layout has
  no object ball left. `restore`, `setLayout` and `shoot` cancel it; a replay postpones it.
- Pot lock (`st.potLock`): after the user picks a target and pocket, stroke changes re-solve the aim in `runSim` when
  `keepPotLine` is on. Manual aim (`aimManually`) releases it.
- `src/physics/orientation.ts` integrates ball orientation from the recorded angular velocity (`PathSegment.w*`)
  for rotating cue-ball marks. Spin-in-place balls also get segments.
- `src/rules.ts` is pure. It holds the APA 8-ball and 9-ball rules (`references/8-9-ball-Rules.pdf`).
  `judgeShot(game, SimResult)` judges a shot from `res.start` and `res.events`, and returns a `Verdict`
  (fouls, outcome, spot, next state). `GameState` is part of each history `Snapshot`.
  The 8's call is never stored by auto-aim or a pocket tap: `callPocket` (rules.ts) makes it the locked pot line's
  pocket, else the pocket the prediction sends the 8 into. The preview, the header and `shoot()` all use it, so
  aiming elsewhere changes the call.
  `finishShot` judges the shot and applies the result at once (spotting, turn, ball in hand → Move mode), in one history
  step with the shot. A foul, illegal break or game end also sets `st.verdict`, which is display only: the `#notice` on
  the header line (`noticeFor` in rules.ts), never a dialog and never blocking a shot.
- `scenario.ts`: rack builders, `randomLayout` (with fixed/locked balls), JSON and URL-hash serialisation.
  The hash carries layout, shot and locks but not physics; a scenario without params keeps the active preset.

## Physics traps
- Racks need a tiny gap (1e-4 m); exactly frozen balls make degenerate contact roots.
- Squirt shifts the actual cut angle a lot at short range, so compare throw with squirt off (endMass→0).
- Test expectations must avoid balls returning off the far rail (a second collision changes results).
