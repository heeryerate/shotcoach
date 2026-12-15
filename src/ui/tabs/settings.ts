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
      <label><input type="checkbox" id="setMarks" /> Rotating cue ball marks</label>
      <label><input type="checkbox" id="setArrows" /> Spin arrows</label>
      <label><input type="checkbox" id="setRotObj" /> Rotating object balls</label>
    </div>

    <h3>Aiming</h3>
    <div class="opts">
      <label><input type="checkbox" id="setKeepLine" /> Keep pot line when changing tip / power / elevation</label>
    </div>

    <h3>Rules (APA)</h3>
    <div class="row"><select id="setRules" style="flex:1">
      <option value="auto">Auto: 8-ball layouts → 8-ball, others → 9-ball</option>
      <option value="8">8-ball</option>
      <option value="9">9-ball (rotation)</option>
      <option value="off">Off</option>
    </select></div>
    <div class="row"><select id="setPlayers" style="flex:1">
      <option value="1">Solo practice</option>
      <option value="2">Two players, alternating</option>
    </select></div>
    <div class="opts">
      <label><input type="checkbox" id="setJumpFoul" /> Jumping over a ball is a foul</label>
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
  const bool = (id: string, key: 'rotatingMarks' | 'spinArrows' | 'rotateObjects' | 'keepPotLine') =>
    q<HTMLInputElement>(id).addEventListener('change', (e) => {
      s()[key] = (e.target as HTMLInputElement).checked;
      changed();
    });
  bool('#setMarks', 'rotatingMarks');
  bool('#setArrows', 'spinArrows');
  bool('#setRotObj', 'rotateObjects');
  bool('#setKeepLine', 'keepPotLine');
  q<HTMLSelectElement>('#setRules').addEventListener('change', (e) => {
    s().rules = (e.target as HTMLSelectElement).value as never;
    changed();
    C.restartGame();
  });
  q<HTMLSelectElement>('#setPlayers').addEventListener('change', (e) => {
    s().players = Number((e.target as HTMLSelectElement).value) as 1 | 2;
    changed();
    C.restartGame();
  });
  q<HTMLInputElement>('#setJumpFoul').addEventListener('change', (e) => {
    s().jumpFoul = (e.target as HTMLInputElement).checked;
    changed();
    C.requestSim();
  });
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
    q<HTMLInputElement>('#setRotObj').checked = s().rotateObjects;
    q<HTMLInputElement>('#setKeepLine').checked = s().keepPotLine;
    q<HTMLSelectElement>('#setPlayback').value = String(s().playback);
    q<HTMLSelectElement>('#setRules').value = s().rules;
    q<HTMLSelectElement>('#setPlayers').value = String(s().players);
    q<HTMLInputElement>('#setJumpFoul').checked = s().jumpFoul;
  }
  on((t) => {
    if (t === 'settings') sync();
  });
  sync();
}
