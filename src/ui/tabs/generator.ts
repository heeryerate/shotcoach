import * as C from '../../controller';
import { GEN_MODES, GEN_SETS, type BallCount } from '../../generator';
import { on, st } from '../../state';

export function initGeneratorTab(root: HTMLElement) {
  root.innerHTML = `
    <h3>Layout</h3>
    <div class="tiles" id="genSets">
      ${GEN_SETS.map((s) => `<button data-set="${s.key}"><b>${s.name}</b></button>`).join('')}
    </div>
    <div id="modeBox">
      <h3>Random layout</h3>
      <div class="opts" id="genModes">
        ${GEN_MODES.map((m) => `<label><input type="radio" name="genMode" value="${m.key}" /> <span>${m.name}</span></label>`).join('')}
      </div>
    </div>
    <div id="countBox">
      <h3>Balls</h3>
      <div class="count-chips" id="genCount"></div>
    </div>
    <div id="genNote" class="note" hidden></div>
  `;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const count = q<HTMLElement>('#genCount');

  q('#genSets').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-set]');
    if (!b) return;
    // the menu stays open so the mode / ball count can be picked next
    busy(() => C.runGenerator({ set: b.dataset.set as never }));
  });
  q('#genModes').addEventListener('change', (e) => {
    busy(() => C.runGenerator({ mode: (e.target as HTMLInputElement).value as never }));
  });
  count.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-count]');
    if (!b) return;
    const val = b.dataset.count!;
    const v: BallCount = val === 'random' ? 'random' : parseInt(val);
    busy(() => C.runGenerator({ count: v }));
  });

  function busy(fn: () => void) {
    C.toast('Generating…');
    setTimeout(fn, 20);
  }

  function sync() {
    root.querySelectorAll<HTMLButtonElement>('[data-set]').forEach((b) => b.classList.toggle('on', b.dataset.set === st.gen.set));
    const info = GEN_SETS.find((s) => s.key === st.gen.set);
    q('#modeBox').hidden = !info?.modes;
    root.querySelectorAll<HTMLInputElement>('input[name=genMode]').forEach((r) => (r.checked = r.value === st.gen.mode));
    q('#countBox').hidden = !info?.maxBalls;
    if (info?.maxBalls) {
      const max = info.maxBalls;
      const cur = st.gen.count === 'random' ? 'random' : String(Math.min(max, st.gen.count));
      const chip = (v: string, l: string) => `<button type="button" data-count="${v}"${v === cur ? ' class="on"' : ''}>${l}</button>`;
      count.innerHTML = chip('random', 'Random') + Array.from({ length: max }, (_, i) => chip(String(i + 1), String(i + 1))).join('');
    }
    const note = q('#genNote');
    note.hidden = !st.gen.note;
    note.textContent = st.gen.note;
  }
  on((t) => {
    if (t === 'gen' || t === 'layout') sync();
  });
  sync();
}
