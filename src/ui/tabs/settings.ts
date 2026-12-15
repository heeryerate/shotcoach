import * as C from '../../controller';
import { TABLE_SPECS } from '../../physics/table';
import { emit, KEYS, on, saveJSON, st } from '../../state';

export function initSettingsTab(root: HTMLElement) {
  root.innerHTML = `
    <h3>Table</h3>
    <div class="row"><select id="setTable" style="flex:1">
      ${Object.entries(TABLE_SPECS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('')}
    </select></div>
    <label class="opts"><span><input type="checkbox" id="setGrid" /> Diamond grid on the cloth</span></label>

    <h3>Cue ball style</h3>
    <div class="opts">
      <label><input type="radio" name="cueStyle" value="white" /> Pure white</label>
      <label><input type="radio" name="cueStyle" value="dots" /> White with red dots</label>
      <label><input type="radio" name="cueStyle" value="half" /> Half red, half white</label>
    </div>

    <h3>Spin indicators</h3>
    <div class="opts">
      <label><input type="checkbox" id="setMarks" /> Rotating ball marks <small>dots / red half turn with the ball</small></label>
      <label><input type="checkbox" id="setArrows" /> Spin arrows <small>green top, orange back, blue side</small></label>
      <label><input type="checkbox" id="setTipDot" /> Tip dot on the cue ball</label>
    </div>

    <h3>Playback</h3>
    <div class="row"><select id="setPlayback">
      <option value="1">1× real time</option>
      <option value="0.5">0.5× slow</option>
      <option value="0.25">0.25× slow-mo</option>
    </select></div>
  `;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const s = () => st.settings;
  const changed = () => {
    saveJSON(KEYS.settings, st.settings);
    emit('settings');
    C.requestDraw();
  };

  q<HTMLSelectElement>('#setTable').addEventListener('change', (e) => C.setTable((e.target as HTMLSelectElement).value, true));
  q<HTMLInputElement>('#setGrid').addEventListener('change', (e) => {
    s().grid = (e.target as HTMLInputElement).checked;
    changed();
  });
  root.querySelectorAll<HTMLInputElement>('input[name=cueStyle]').forEach((r) =>
    r.addEventListener('change', () => {
      s().cueStyle = r.value as never;
      changed();
    }),
  );
  const bool = (id: string, key: 'rotatingMarks' | 'spinArrows' | 'tipDot') =>
    q<HTMLInputElement>(id).addEventListener('change', (e) => {
      s()[key] = (e.target as HTMLInputElement).checked;
      changed();
    });
  bool('#setMarks', 'rotatingMarks');
  bool('#setArrows', 'spinArrows');
  bool('#setTipDot', 'tipDot');
  q<HTMLSelectElement>('#setPlayback').addEventListener('change', (e) => {
    s().playback = parseFloat((e.target as HTMLSelectElement).value);
    changed();
  });

  function sync() {
    q<HTMLSelectElement>('#setTable').value = s().tableKey;
    q<HTMLInputElement>('#setGrid').checked = s().grid;
    root.querySelectorAll<HTMLInputElement>('input[name=cueStyle]').forEach((r) => (r.checked = r.value === s().cueStyle));
    q<HTMLInputElement>('#setMarks').checked = s().rotatingMarks;
    q<HTMLInputElement>('#setArrows').checked = s().spinArrows;
    q<HTMLInputElement>('#setTipDot').checked = s().tipDot;
    q<HTMLSelectElement>('#setPlayback').value = String(s().playback);
  }
  on((t) => {
    if (t === 'settings') sync();
  });
  sync();
}
