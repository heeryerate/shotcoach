import * as C from '../../controller';
import { POCKET_NAMES, type PocketId } from '../../physics/table';
import { on, st } from '../../state';

export function initToolsTab(root: HTMLElement) {
  root.innerHTML = `
    <h3>Pot helper</h3>
    <div class="row">
      <label>Ball <select id="toolBall"></select></label>
      <label>into <select id="toolPocket">
        ${(Object.keys(POCKET_NAMES) as PocketId[]).map((k) => `<option value="${k}">${POCKET_NAMES[k]}</option>`).join('')}
      </select></label>
    </div>
    <div class="row">
      <button id="toolGhost" title="Geometry only: ignores throw, squirt and swerve">Ghost-ball aim</button>
      <button id="toolExact" class="primary" title="Solves the aim with throw, squirt and swerve for the current stroke">Exact aim</button>
    </div>
    <div id="toolInfo" class="hint"></div>
    <p class="hint">Tip: in Aim mode, double-click a ball to make it the target.</p>
    <h3>Outcome</h3>
    <div id="toolOutcome" class="outcome"></div>
  `;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const ball = q<HTMLSelectElement>('#toolBall');
  const pocket = q<HTMLSelectElement>('#toolPocket');

  ball.addEventListener('change', () => {
    st.target = parseInt(ball.value);
    const cue = st.balls.find((b) => b.id === 0);
    const ob = st.balls.find((b) => b.id === st.target);
    if (cue && ob) st.pocket = C.bestPocket(cue, ob);
    syncSelects();
    C.requestDraw();
  });
  pocket.addEventListener('change', () => {
    st.pocket = pocket.value as PocketId;
    C.requestDraw();
  });
  q('#toolGhost').addEventListener('click', () => C.ghostAim());
  q('#toolExact').addEventListener('click', () => C.exactAim());

  function syncSelects() {
    ball.innerHTML = st.balls
      .filter((b) => b.id !== 0)
      .sort((a, b) => a.id - b.id)
      .map((b) => `<option value="${b.id}">${b.id}-ball</option>`)
      .join('');
    if (st.target != null) ball.value = String(st.target);
    pocket.value = st.pocket;
    q('#toolInfo').textContent = st.solveInfo;
  }
  on((t) => {
    if (t === 'layout' || t === 'tools' || t === 'gen') syncSelects();
    if (t === 'sim') q('#toolOutcome').innerHTML = C.outcomeHTML();
  });
  syncSelects();
}
