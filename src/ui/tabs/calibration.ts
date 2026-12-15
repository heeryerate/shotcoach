import * as C from '../../controller';
import type { PhysicsParams } from '../../physics/params';
import { allPresets, removePreset, resolve, sameParams, saveUserPresets, upsertPreset } from '../../physicsPresets';
import { emit, KEYS, on, st } from '../../state';

const PARAM_UI: { key: keyof PhysicsParams; label: string; step: number; help?: string }[] = [
  { key: 'muRoll', label: 'Cloth rolling resistance', step: 0.001, help: 'lower = faster cloth (new tournament cloth ≈ 0.005–0.008)' },
  { key: 'muSlide', label: 'Cloth sliding friction', step: 0.01 },
  { key: 'muSpin', label: 'Spin (z) friction', step: 0.001 },
  { key: 'eBall', label: 'Ball-ball restitution', step: 0.01 },
  { key: 'ballFrictionB', label: 'Ball-ball friction (b)', step: 0.005, help: 'scales throw; higher for dirty balls' },
  { key: 'eCushion', label: 'Cushion restitution', step: 0.01 },
  { key: 'muCushion', label: 'Cushion friction', step: 0.01 },
  { key: 'endMass', label: 'Shaft end mass (kg)', step: 0.0005, help: 'squirt: ≈0.008 standard shaft, ≈0.005 low-deflection' },
  { key: 'eTip', label: 'Tip restitution', step: 0.01 },
  { key: 'cueMass', label: 'Cue mass (kg)', step: 0.01 },
  { key: 'eSlate', label: 'Slate bounce restitution', step: 0.02, help: 'jump height: the bounce off the bed after an elevated hit' },
  { key: 'muSlate', label: 'Slate bounce friction', step: 0.01 },
];

export function initCalibrationTab(root: HTMLElement) {
  root.innerHTML = `
    <h3>Physics preset</h3>
    <div class="row">
      <select id="presetSel" style="flex:1"></select>
    </div>
    <div class="row">
      <button id="presetUpdate" title="Overwrite this preset with the current values">Update</button>
      <button id="presetRemove">Remove</button>
    </div>
    <div class="row">
      <input id="presetName" placeholder="New preset name" style="flex:1" />
      <button id="presetSave" class="primary">Save as new</button>
    </div>
    <p class="hint">Built-in presets are approximate starting points and can't be changed. Save your table's values as your own preset.</p>
    <div id="presetMsg" class="hint"></div>
    <h3>Values <span id="modified" class="hint"></span></h3>
    <div id="paramsBox" class="params"></div>
  `;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const sel = q<HTMLSelectElement>('#presetSel');
  const msg = q('#presetMsg');

  const current = () => allPresets(st.userPresets).find((p) => p.name === st.presetName);
  const persistUser = () => {
    try {
      saveUserPresets(localStorage, st.userPresets);
      localStorage.setItem(KEYS.preset, st.presetName);
    } catch {
      /* ignore */
    }
  };

  sel.addEventListener('change', () => {
    const p = allPresets(st.userPresets).find((x) => x.name === sel.value);
    if (!p) return;
    st.presetName = p.name;
    st.params = resolve(p);
    persistUser();
    msg.textContent = '';
    C.paramsChanged();
    emit('presets');
  });
  q('#presetSave').addEventListener('click', () => {
    const name = q<HTMLInputElement>('#presetName').value;
    try {
      st.userPresets = upsertPreset(st.userPresets, name, st.params);
      st.presetName = name.trim();
      persistUser();
      q<HTMLInputElement>('#presetName').value = '';
      msg.textContent = `Saved "${st.presetName}".`;
      emit('presets');
    } catch (err) {
      msg.textContent = (err as Error).message;
    }
  });
  q('#presetUpdate').addEventListener('click', () => {
    const p = current();
    if (!p || p.builtin) return;
    st.userPresets = upsertPreset(st.userPresets, p.name, st.params);
    persistUser();
    msg.textContent = `Updated "${p.name}".`;
    emit('presets');
  });
  q('#presetRemove').addEventListener('click', () => {
    const p = current();
    if (!p || p.builtin) return;
    if (!confirm(`Remove preset "${p.name}"?`)) return;
    st.userPresets = removePreset(st.userPresets, p.name);
    st.presetName = 'Standard';
    st.params = resolve(allPresets([])[0]);
    persistUser();
    msg.textContent = `Removed "${p.name}".`;
    C.paramsChanged();
    emit('presets');
  });

  function buildParams() {
    const box = q('#paramsBox');
    box.innerHTML = '';
    for (const p of PARAM_UI) {
      const lab = document.createElement('label');
      lab.textContent = p.label;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.step = String(p.step);
      inp.value = String(st.params[p.key]);
      inp.addEventListener('change', () => {
        const v = parseFloat(inp.value);
        if (Number.isFinite(v) && v >= 0) {
          st.params[p.key] = v;
          C.paramsChanged();
          syncPresetUI();
        }
      });
      box.append(lab, inp);
      if (p.help) {
        const s = document.createElement('small');
        s.textContent = p.help;
        box.append(s);
      }
    }
  }

  function syncPresetUI() {
    const list = allPresets(st.userPresets);
    sel.innerHTML =
      list.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}${p.builtin ? '' : ' (mine)'}</option>`).join('') +
      (list.some((p) => p.name === st.presetName) ? '' : `<option value="">${escapeHtml(st.presetName)}</option>`);
    sel.value = list.some((p) => p.name === st.presetName) ? st.presetName : '';
    const p = current();
    const modified = p ? !sameParams(resolve(p), st.params) : true;
    q('#modified').textContent = modified ? '(modified)' : '';
    q<HTMLButtonElement>('#presetUpdate').disabled = !p || !!p.builtin;
    q<HTMLButtonElement>('#presetRemove').disabled = !p || !!p.builtin;
  }

  on((t) => {
    if (t === 'presets') {
      buildParams();
      syncPresetUI();
    } else if (t === 'params') syncPresetUI();
  });
  buildParams();
  syncPresetUI();
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
