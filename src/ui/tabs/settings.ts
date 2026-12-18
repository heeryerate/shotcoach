import * as C from '../../controller';
import { TABLE_SPECS, tableSpec } from '../../physics/table';
import { emit, KEYS, on, saveJSON, st, type Settings } from '../../state';

type Choice = [value: string, label: string];
/** a radio list for a pick-one setting */
const radios = (name: string, choices: Choice[]) =>
  `<div class="opts">${choices.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}" /> ${l}</label>`).join('')}</div>`;
/** a checkbox for an on/off setting */
const check = (id: string, label: string) => `<label><input type="checkbox" id="${id}" /> ${label}</label>`;

export function initSettingsTab(root: HTMLElement) {
  root.innerHTML = `
    <h3>Table</h3>
    ${radios('setTable', Object.entries(TABLE_SPECS).map(([k, v]) => [k, v.name]))}
    <div class="opts" id="customTableOpt" hidden><label><input type="radio" name="setTable" value="" /> <span></span></label></div>
    <h3>Cloth</h3>
    ${radios('setCloth', [
      ['green', 'Green'],
      ['blue', 'Blue'],
    ])}
    <h3>9-ball rack</h3>
    ${radios('setNineRack', [
      ['traditional', 'Traditional (APA): 1 on the foot spot, 9 in the centre'],
      ['wpa2025', 'WPA 2025: 9 on the foot spot'],
    ])}
    <h3>Cloth grid</h3>
    ${radios('setGrid', [
      ['off', 'Off'],
      ['diamond', 'Diamond grid'],
      ['diagonal', 'Diagonal grid'],
      ['both', 'Both'],
    ])}

    <h3>Cue ball style</h3>
    ${radios('cueStyle', [
      ['white', 'Pure white'],
      ['dots', 'White with red dots'],
      ['half', 'Half red, half white'],
    ])}

    <h3>Paths</h3>
    <div class="opts">${check('setFirstOnly', "Only show the cue ball's path to the first ball it touches")}</div>

    <h3>Spin indicators</h3>
    <div class="opts">
      ${check('setMarks', 'Rotating cue ball marks')}
      ${check('setArrows', 'Spin arrows')}
      ${check('setRotObj', 'Rotating object balls')}
    </div>

    <h3>Aiming</h3>
    <div class="opts">${check('setKeepLine', 'Keep pot line when changing tip / power / elevation')}</div>
    <div class="opts">${check('setAutoAim', 'Auto-aim at the lowest legal ball after each shot')}</div>

    <h3>Next layout</h3>
    <div class="opts">${check('setAutoNext', 'Deal the next layout when the table is cleared (off: tap Next)')}</div>

    <h3>Rules (APA)</h3>
    ${radios('setRules', [
      ['auto', 'Auto: 8-ball layouts → 8-ball, others → 9-ball'],
      ['8', '8-ball'],
      ['9', '9-ball (rotation)'],
      ['off', 'Off'],
    ])}
    <h3>Players</h3>
    ${radios('setPlayers', [
      ['1', 'Solo practice'],
      ['2', 'Two players, alternating'],
    ])}
    <div class="opts">${check('setJumpFoul', 'Jumping over a ball is a foul')}</div>

    <h3>Playback</h3>
    ${radios('setPlayback', [
      ['1', '1× real time'],
      ['0.5', '0.5× slow'],
      ['0.25', '0.25× slow-mo'],
    ])}
  `;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const s = () => st.settings;
  const changed = () => {
    saveJSON(KEYS.settings, st.settings);
    emit('settings');
    C.requestDraw();
  };
  const onRadio = (name: string, fn: (v: string) => void) =>
    root.querySelectorAll<HTMLInputElement>(`input[name=${name}]`).forEach((r) => r.addEventListener('change', () => r.checked && fn(r.value)));
  const setRadio = (name: string, v: string) =>
    root.querySelectorAll<HTMLInputElement>(`input[name=${name}]`).forEach((r) => (r.checked = r.value === v));

  onRadio('setTable', (v) => C.setTable(v, true));
  onRadio('setGrid', (v) => {
    s().grid = v as Settings['grid'];
    changed();
  });
  onRadio('setCloth', (v) => {
    s().cloth = v as Settings['cloth'];
    changed();
  });
  onRadio('setNineRack', (v) => {
    s().nineRack = v as Settings['nineRack'];
    changed();
    if (st.layoutSet === 'nineBreak') C.runGenerator({ set: 'nineBreak' });
  });
  onRadio('cueStyle', (v) => {
    s().cueStyle = v as Settings['cueStyle'];
    changed();
  });
  onRadio('setRules', (v) => {
    s().rules = v as Settings['rules'];
    changed();
    C.restartGame();
  });
  onRadio('setPlayers', (v) => {
    s().players = Number(v) as 1 | 2;
    changed();
    C.restartGame();
  });
  onRadio('setPlayback', (v) => {
    s().playback = parseFloat(v);
    changed();
  });
  const bool = (id: string, key: 'rotatingMarks' | 'spinArrows' | 'rotateObjects' | 'keepPotLine' | 'autoAim' | 'autoNext' | 'jumpFoul' | 'firstContactOnly', after?: () => void) =>
    q<HTMLInputElement>(`#${id}`).addEventListener('change', (e) => {
      s()[key] = (e.target as HTMLInputElement).checked;
      changed();
      after?.();
    });
  bool('setMarks', 'rotatingMarks');
  bool('setArrows', 'spinArrows');
  bool('setRotObj', 'rotateObjects');
  bool('setKeepLine', 'keepPotLine');
  bool('setAutoAim', 'autoAim', () => C.autoAim());
  bool('setAutoNext', 'autoNext', () => C.armNext());
  bool('setFirstOnly', 'firstContactOnly');
  bool('setJumpFoul', 'jumpFoul', () => C.requestSim());

  function sync() {
    // a temporary table from a picture shows as one more choice while it is active
    const custom = !TABLE_SPECS[s().tableKey] ? tableSpec(s().tableKey) : undefined;
    const co = q<HTMLElement>('#customTableOpt');
    co.hidden = !custom;
    if (custom) {
      co.querySelector('input')!.value = s().tableKey;
      co.querySelector('span')!.textContent = custom.name;
    }
    setRadio('setTable', s().tableKey);
    setRadio('setGrid', s().grid);
    setRadio('setCloth', s().cloth);
    setRadio('setNineRack', s().nineRack);
    setRadio('cueStyle', s().cueStyle);
    setRadio('setRules', s().rules);
    setRadio('setPlayers', String(s().players));
    setRadio('setPlayback', String(s().playback));
    q<HTMLInputElement>('#setMarks').checked = s().rotatingMarks;
    q<HTMLInputElement>('#setArrows').checked = s().spinArrows;
    q<HTMLInputElement>('#setRotObj').checked = s().rotateObjects;
    q<HTMLInputElement>('#setKeepLine').checked = s().keepPotLine;
    q<HTMLInputElement>('#setAutoAim').checked = s().autoAim;
    q<HTMLInputElement>('#setAutoNext').checked = s().autoNext;
    q<HTMLInputElement>('#setFirstOnly').checked = s().firstContactOnly;
    q<HTMLInputElement>('#setJumpFoul').checked = s().jumpFoul;
  }
  on((t) => {
    if (t === 'settings') sync();
  });
  sync();
}
