import * as C from '../../controller';
import { GEN_MODES, GEN_SETS, type BallCount } from '../../generator';
import { KEYS, on, saveJSON, st } from '../../state';

export function initGeneratorTab(root: HTMLElement, closeMenu: () => void) {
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
      <div class="row"><select id="genCount" style="flex:1"></select></div>
    </div>
    <h3>Seed</h3>
    <div class="row">
      <input id="genSeed" type="number" />
      <button id="genReplay" title="Recreate this layout from its seed">↻ Recreate</button>
      <button id="genNew" class="primary" title="New layout (same as Next)">🎲 New</button>
    </div>
    <div id="genNote" class="note" hidden></div>
    <h3>Locked balls</h3>
    <div id="lockList" class="hint"></div>
  `;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const seed = q<HTMLInputElement>('#genSeed');
  const count = q<HTMLSelectElement>('#genCount');

  q('#genSets').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-set]');
    if (!b) return;
    busy(() => C.runGenerator({ set: b.dataset.set as never }));
    closeMenu();
  });
  q('#genModes').addEventListener('change', (e) => {
    st.gen.mode = (e.target as HTMLInputElement).value as never;
    saveJSON(KEYS.gen, { set: st.gen.set, mode: st.gen.mode, count: st.gen.count });
    sync();
  });
  count.addEventListener('change', () => {
    const v: BallCount = count.value === 'random' ? 'random' : parseInt(count.value);
    busy(() => C.runGenerator({ count: v }));
  });
  q('#genReplay').addEventListener('click', () => busy(() => C.runGenerator({ seed: parseInt(seed.value) || 1 })));
  q('#genNew').addEventListener('click', () => busy(() => C.runGenerator()));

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
      count.innerHTML =
        '<option value="random">Random</option>' + Array.from({ length: max }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
      count.value = st.gen.count === 'random' ? 'random' : String(Math.min(max, st.gen.count));
    }
    seed.value = String(st.gen.seed);
    const note = q('#genNote');
    note.hidden = !st.gen.note;
    note.textContent = st.gen.note;
    const locked = st.balls.filter((b) => b.locked).map((b) => (b.id === 0 ? 'cue ball' : b.id === 16 ? 'blocker' : `${b.id}-ball`));
    q('#lockList').textContent = locked.length ? locked.join(', ') : 'None';
  }
  on((t) => {
    if (t === 'gen' || t === 'layout') sync();
  });
  sync();
}
