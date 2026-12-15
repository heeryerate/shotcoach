import * as C from '../../controller';
import { GEN_MODES, GEN_SETS } from '../../generator';
import { on, st } from '../../state';

export function initGeneratorTab(root: HTMLElement, closeMenu: () => void) {
  root.innerHTML = `
    <h3>Layout</h3>
    <div class="tiles" id="genSets">
      ${GEN_SETS.map((s) => `<button data-set="${s.key}"><b>${s.name}</b><small>${s.detail}</small></button>`).join('')}
    </div>
    <h3>Difficulty (random layouts)</h3>
    <div class="opts" id="genModes">
      ${GEN_MODES.map((m) => `<label><input type="radio" name="genMode" value="${m.key}" /> <span>${m.name}</span> <small>${m.detail}</small></label>`).join('')}
    </div>
    <h3>Seed</h3>
    <div class="row">
      <input id="genSeed" type="number" />
      <button id="genReplay" title="Recreate this layout from its seed">↻ Recreate</button>
      <button id="genNew" class="primary" title="New layout (same as Next)">🎲 New</button>
    </div>
    <div id="genNote" class="note" hidden></div>
    <h3>Locked balls</h3>
    <p class="hint">In <b>Move</b> mode select a ball and press 🔒 (or long-press / double-click it). Locked balls stay where they are; the generator places the rest around them.</p>
    <div id="lockList" class="hint"></div>
  `;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const seed = q<HTMLInputElement>('#genSeed');

  q('#genSets').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-set]');
    if (!b) return;
    busy(() => C.runGenerator({ set: b.dataset.set as never }));
    closeMenu();
  });
  q('#genModes').addEventListener('change', (e) => {
    const v = (e.target as HTMLInputElement).value;
    st.gen.mode = v as never;
    sync();
  });
  q('#genReplay').addEventListener('click', () => busy(() => C.runGenerator({ seed: parseInt(seed.value) || 1 })));
  q('#genNew').addEventListener('click', () => busy(() => C.runGenerator()));

  function busy(fn: () => void) {
    C.toast('Generating…');
    setTimeout(fn, 20);
  }

  function sync() {
    root.querySelectorAll<HTMLButtonElement>('[data-set]').forEach((b) => b.classList.toggle('on', b.dataset.set === st.gen.set));
    const isRandom = GEN_SETS.find((s) => s.key === st.gen.set)?.random ?? true;
    root.querySelectorAll<HTMLInputElement>('input[name=genMode]').forEach((r) => {
      r.checked = r.value === st.gen.mode;
      r.disabled = !isRandom;
    });
    seed.value = String(st.gen.seed);
    const note = q('#genNote');
    note.hidden = !st.gen.note;
    note.textContent = st.gen.note;
    const locked = st.balls.filter((b) => b.locked).map((b) => (b.id === 0 ? 'cue ball' : `${b.id}-ball`));
    q('#lockList').textContent = locked.length ? `Locked: ${locked.join(', ')}` : 'No balls locked.';
  }
  on((t) => {
    if (t === 'gen' || t === 'layout') sync();
  });
  sync();
}
