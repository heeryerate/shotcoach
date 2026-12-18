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
| Massé / swerve | the slate reaction at the hit is frictionless by default (`muSlateStrike` = 0, the Alciatore / pooltool convention), so the ball keeps its massé spin and curves on a parabola while it slides. Hops lower than ~3 mm stay on the cloth |
| Squirt | end-mass model (Alciatore TP A.31), tunable shaft end mass |
| Ball-ball | restitution + speed-dependent friction μ(v) (Alciatore) on full 3D contact slip → cut- and spin-induced throw, spin transfer |
| Cushions | Han (2005), nose height 63.5% of ball diameter, Coulomb stick/slip |
| Pockets | jaw faces at WPA pocket angles, jaw tips as point cushions, capture circle |

Validated in `tests/physics.test.ts`: rolling distance, 5/7 rule, stop shot,
draw/follow, tangent line (stun), 30° rule (rolling), throw magnitude and its
english dependence, rail rebound, pocket capture, exact-aim solver.
`tests/jump.test.ts`: jump height, bounce, flying over a ball, off the table, massé curve direction, a smooth curve after landing, a snooker escaped round (not over) the blocker.

All constants live in `params.ts` and are editable in the app
(Physics panel) — real tables differ mainly in cloth speed, ball cleanliness
(throw) and cushions, so calibration matters more than model choice.

## App (v0.18)

**Main screen**: the table plus a right-hand panel:
- **Tip**: tap one of the 25 presets (centre plus 3 rings × 8 directions) or drag to any point. Double-tap to centre.
  The picker is zoomed: its edge is the miscue limit (0.6 R).
- **Cue elevation** from 0 to 90°. When it is above 0, only the upper half and sides can be struck (jump / massé).
- **Power** bar: 0.2–5 m/s (default 2.5). On an 8-/9-ball break it is 0.2–11 m/s (default 9).
- **Fine-aim** jog strip, dragged sideways (0.01° per pixel). On a phone it is an upright bar like Power, dragged up
  (counterclockwise) or down.

Top bar: Aim · Move · Add · Remove · Lock | Reset · Undo · Redo | Next · Replay | Import · Export · ☰.
Right panel: Tip · Elevation · Power · **Shoot** · Fine aim. The table and the panel resize together with the
browser window, and the panel is always exactly as tall as the table: its short edge on a laptop, its long edge on a
phone. On a laptop or desktop:
- a window taller than 1.2 × its width gets the upright table, as on a phone, with a compact one-line top bar;
- below 980 × 590 (upright: 560 × 820) the whole app scales down to fit, so it still works in a window about 1/8 the
  size of a full screen.

Phones and tablets (touch screens) have their own layouts.

A header above the table shows the generator and layout option in use (e.g. "3-ball · Snooker"), the table, and the
game state. Links, scenario files and the autosave remember the layout and option, so a reload keeps the label (older
links and files show the current generator choice). The foul warning and the short notices (toasts) also appear on that line, so nothing covers the table.
The table and the panel are centred together as one block, with the table right under the header. For 8-ball random
and 9-ball random, the ball count (Random, 1, 2, 3, …) is a row of buttons in the Generator tab.

**Import** (its own top-bar button, beside Export) brings a layout in. Its menu is laid out like Export's, one row
each. Pasting (⌘V / Ctrl+V) or dropping a file anywhere works the same way.
- **Picture → Open…:** any screenshot or photo of a table; see below.
- **File → Open…:** an exported PNG or GIF, or a scenario `.json`. Exported PNGs and GIFs carry the scenario
  inside them, so the exact layout and shot come back. Chat apps that re-compress pictures strip it; such a file
  is then read like any other picture.
- **Link → Paste:** loads a ShotCoach link from the clipboard. If the browser won't share the clipboard, a box
  appears to paste it into.

**Import from picture**: reads a layout from a screenshot or photo of a
table. It runs in the page and nothing is uploaded.
- The four corner pockets are found as dark holes. The two side pockets confirm which way the table runs, and the
  end nearest the camera is taken as the head.
- The perspective map comes from those pockets. The camera's focal length is estimated from it too, so balls are
  placed at their centre height, not at cloth level.
- Balls are compact regions that differ from the cloth. Only the cue ball and the 8 are numbered automatically,
  because colours vary between ball sets. The rest show "?": tap one to pick its number from a list ordered by
  colour.
- Drag the handles or balls to correct them, **+ Ball** adds one the detector missed, and **Rotate** turns the
  table. A live preview shows the result on our table.
- **Apply** plays on as 9-ball (or 8-ball if any of 10–15 is present), with the header showing "from image".
- **Table size:** the picture's table size is estimated from how big the balls look next to it. The estimate is
  matched to 9 ft, 8 ft, 8 ft home or 7 ft bar box; anything else becomes a temporary custom table (for example
  "Custom 70″ × 35″"). The best match is preselected, and you choose before Apply.
- *AI detect* is a placeholder for later.

**Auto-aim** (Settings, on by default): every new position aims at the lowest legal ball. In 9-ball that is the
lowest ball on the table. In 8-ball it is the lowest ball of your group (on an open table, the lowest ball but the
8), and the 8 comes last. When a pot of that ball can be made with the stroke on the controls, its pot line is
locked; otherwise the cue aims straight at the ball. Snooker, safety and back-snooker deals keep their own aim.

**Auto next** (Settings, on by default): when no object ball is left (only the cue ball, or nothing), the generator deals
its next layout after 2 seconds. Undo, Redo or Reset in that time cancels it, and a Replay finishes first. It applies to the
generator's layouts, not to imported ones. When it is off, **Next** deals the new layout.

**Back snooker** checks the cue stick at every elevation. Elsewhere a cue below 10° is taken as clearing the balls
behind it.

**Replay** (P) plays the latest shot again from its starting position. That is exactly what Export saves and shares,
so it works as a preview. A tap on the table, any stroke change, Shoot or Escape stops it.

Look: dark glass cards with one gold accent.
- The stroke card (Tip · Elev · Power · Fine aim) shows a live value on each section.
- Tip and elevation are 2.5D: a shaded cue ball, a tapered cue over the felt, and a dial.
- Power is an LED capsule with a gold thumb.
- Motion is subtle, and switched off when the system asks for reduced motion.

**Playing on**: after a shot the balls stay where they stopped and the next shot is played from there. Tap the table
or press Shoot during the animation to skip to the end. **Undo / Redo** step through any number of shots. **Reset**
goes back to the layout as it was dealt, and Redo can still step forward from there. Every new shot (after a shot, and after Next
or any new layout) starts from the same stroke: centre tip, level cue, default power. A scratch gives ball in hand: the cue ball goes on the head spot in Move mode.

**Rules (APA/CPA 8-ball & 9-ball, `references/8-9-ball-Rules.pdf`)**: every shot is judged. 8-ball layouts use
8-ball rules; 9-ball, 2-ball and 3-ball layouts use rotation (hit the lowest ball first). The header above the table shows
the game state (open table / your group / on the 8 / on the 3), and in Aim mode a red badge in the header warns when the predicted
shot would foul. After a foul, an illegal break or the end of a game, the balls stay where they stopped and a highlighted
notice on the header line says what happened; nothing pops up and play can go on at once. The notice stays until you tap
it, shoot, go back to Aim, undo or load another layout. Ball in hand is highlighted too, and switches to Move with the
cue ball selected (a fouled 9 is spotted). An illegal break is played on from where it stopped. **Undo** takes back the
shot and its penalty together; **Next** deals a new rack. The rules checked:
- scratch or cue ball off the table; cue ball hits nothing; wrong ball first; no rail after contact;
- optionally, jumping over a ball;
- breaks: head ball first, four balls to a rail or a pot, no rail first;
- 8-ball: open table and groups, and the 8 into the called pocket (the pocket chosen for the 8, or else the one it is aimed at);
  early, wrong-pocket, fouled or off-table 8 loses;
- balls off the table are spotted on the foot spot.

**Tables** follow `references/pool-table-reference` (WPA equipment specs):

| Table | Playing surface | Standard |
|---|---|---|
| 9 ft tournament | 100″ × 50″ | WPA |
| 8 ft | 92″ × 46″ | WPA |
| 8 ft home | 88″ × 44″ | common home size |

Ball (2¼″) and pockets are the same on every table:
- corner mouth 4.5″ with a 142° cut and a 1.5″ shelf, drop radius 2.4″;
- side mouth 5″ with a 104° cut and a 3/16″ shelf, drop radius 2.25″;
- 2″ cushions, 6″ rails, sights 3 11/16″ from the nose.

Only the playing surface changes between tables. A ball drops when its centre passes over the drop hole.
The drawing follows the reference images: gold-rimmed holes, cushions cut at the jaw angles, diamond sights, and a green
or blue cloth. 9-ball racks can be traditional (APA: the 1 on the foot spot) or WPA 2025 (the 9 on the foot spot).

Settings (all radio lists and checkboxes):
- table, cloth colour, 9-ball rack, and cloth grid (Off / Diamond / Diagonal / Both);
- cue ball style;
- "only show the cue ball's path to the first ball it touches";
- spin indicators, keep pot line, auto-aim and auto next;
- Rules (Auto / 8-ball / 9-ball / Off), Players (Solo practice / Two players alternating), jump foul;
- playback speed.

The chip at the bottom left shows the layout being played (e.g. "3-ball · Safety", "9-ball random · 5 balls").

**Cue stick check** (from 10° of elevation up; shallower cues are not checked): if the stick would hit a ball behind the cue ball, the cue turns red and the shot is refused, with
a hint such as "raise elevation to ≥ 24°".

**Aiming**:
- Drag on the table to aim.
- **Double-tap an object ball** to make it the target. Every pocket becomes tappable. Their colours show what the
  current stroke does: green = pots, amber = pots but scratches, grey = doesn't pot yet.
- **Tap a pocket**: it becomes that ball's pocket.
  - Green or amber: the app solves the exact aim, including throw, squirt and swerve.
  - Grey: the cue is set on the ghost-ball line, and the aim is solved as soon as the stroke can make the pot.
  - Auto-aim picks a pocket on its own; this is how you choose a different one.
- With *Keep pot line* on (default), changing the tip, power or elevation re-solves the aim, so the object ball still drops
  and only the cue ball's path changes.
- A manual aim releases the lock. Double-tap the target again to pick another pocket, and once more to clear it.

**Spin view**: object-ball numbers and stripes roll with the ball.

**Menu (☰)**
- *Generator*: 2-ball (cue, 1, 8), 3-ball (cue, 1, 2, 9), 8-ball break / random, 9-ball break / random.
  - 2-ball and 3-ball random modes:
    - **All**;
    - **Snooker**: the lowest ball cannot be hit directly. The hiding ball can be anywhere between, even partly in line.
    - **Safety**: it can be hit but not made. A grey **B** ball is added on its pot line when needed.
    - **Shot & position**: it can be hit and made, and the working aim and stroke are loaded.
    - **Back snooker**: B sits right behind the cue ball (0–2 ball widths), so you must elevate more than 10°.
  - **B** is a real ball (it collides and moves) that is never a target: hitting it first is a foul, and when it is
    pocketed it goes back on the foot spot.
  - 8-ball and 9-ball random: the number of object balls is a choice (8-ball 1–15, 9-ball 1–9) or random.
    The 8 (or 9) is always on the table.
  - The menu stays open while you pick the layout and its options; tap the table or ✕ to close it.
  - **Lock** balls (🔒, long-press in Move mode, or double-click) and the generator places the rest. **Next** = new layout.
- *Calibration*: built-in physics presets (approximate starting points) plus your own: save, update, remove.
  Includes slate bounce restitution and friction (jump height).
- *Settings*: table size, cue-ball style (white / red dots / half red), spin indicators (rotating
  marks, spin arrows, rotating object balls), keep pot line, diamond grid, playback speed.

**Export** (one row each for Image, GIF and Scenario, with Share and Save; plus Copy link and Load):
- Everything captures the **shot last played**, even after Next.
  - The image shows its start position with its paths.
  - The GIF animates it.
  - The scenario and link replay it.
- Before any shot has been played, it captures the current set-up and its predicted shot.
- Images and GIFs carry a strip with the stroke: tip, elevation and power.
- The PNG is 1290 px wide, the width of the largest iPhone screen.
- The GIF is 720 px wide, at 15 fps, and stores only the pixels that change between frames. Larger GIFs arrive in WeChat
  as files instead of playing.
**Share** (shown where the browser supports the Web Share API: iOS/Android, macOS Safari/Chrome, Windows Chrome/Edge)
opens the system share sheet with one file: the image, the GIF or the scenario.
- The scenario goes as a `.txt` copy where `.json` can't be shared, and Load scenario reads both.
- If a long GIF encode outlasts the tap, a "Share GIF ▸" button appears to finish it.

Keyboard: ←/→ aim (Shift ×10, Alt ÷10), Space shoot (again = skip), R reset, Ctrl/⌘+Z undo, Shift+Ctrl/⌘+Z or Ctrl+Y redo, N next, A aim, M move, L lock, Del remove.

## Roadmap

v0.18.0 is the laptop baseline: everything above works and is tuned for a laptop screen.

1. **Phone views** (next): the layout, top bar, menus and controls on a phone held upright.
2. **Photo → scenario**: done on-device (table from cloth and pockets, homography, balls, cue and 8 by colour,
   table size, manual correction). Next: number the coloured balls, optional AI detection.
3. Guided calibration: shoot reference shots on your table and fit μr, ball-ball
   friction and cushion parameters into a preset.
4. iOS: wrap with Capacitor; camera input for (2). (The web app already uses the native share sheet.)
5. Drill library + scoring, shot history.
