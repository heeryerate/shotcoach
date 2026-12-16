import * as C from './controller';
import { TABLE_SPECS } from './physics/table';
import { GEN_MODES, GEN_SETS, type BallCount, type GenMode, type GenSet } from './generator';
import { allPresets, loadUserPresets, resolve } from './physicsPresets';
import { fromHash, fromJSON, type Scenario } from './scenario';
import { DEFAULT_SETTINGS, emit, KEYS, loadJSON, st, type Settings } from './state';
import { initHud } from './ui/hud';
import { initMenu } from './ui/menu';
import { applyScenario } from './ui/scenarioIO';
import { initTopbar } from './ui/topbar';
import { initVerdict } from './ui/verdict';
import { initImageImport } from './ui/importImage';

// ---- restore persisted preferences ----
const savedSettings = loadJSON<Partial<Settings>>(KEYS.settings) ?? {};
st.settings = { ...DEFAULT_SETTINGS, ...savedSettings };
const savedVersion = savedSettings.settingsVersion ?? 1;
// v2 turned the spin indicators on by default
if (savedVersion < 2) Object.assign(st.settings, { rotatingMarks: true, spinArrows: true, rotateObjects: true });
// v4: the grid became a style (boolean -> 'diamond' / 'off')
{
  const g = st.settings.grid as unknown;
  if (typeof g === 'boolean') st.settings.grid = g ? 'diamond' : 'off';
  if (!['off', 'diamond', 'diagonal', 'both'].includes(st.settings.grid)) st.settings.grid = 'off';
}
// v5: tables follow references/pool-table-reference. The old "8ft" was 88×44, now "8ft-home"; the 7 ft bar box is gone.
if (savedVersion < 5 && (st.settings.tableKey === '8ft' || st.settings.tableKey === '7ft')) st.settings.tableKey = '8ft-home';
if (!TABLE_SPECS[st.settings.tableKey]) st.settings.tableKey = '9ft';
st.settings.settingsVersion = DEFAULT_SETTINGS.settingsVersion;
for (const k of ['tipDot', 'spinCam'] as const) delete (st.settings as unknown as Record<string, unknown>)[k];
const gen = loadJSON<{ set: GenSet; mode: GenMode; count?: BallCount }>(KEYS.gen);
if (gen && GEN_SETS.some((s) => s.key === gen.set)) st.gen.set = gen.set;
if (gen && GEN_MODES.some((m) => m.key === gen.mode)) st.gen.mode = gen.mode;
if (gen && (gen.count === 'random' || (typeof gen.count === 'number' && gen.count >= 1))) st.gen.count = gen.count;
try {
  st.userPresets = loadUserPresets(localStorage);
  const active = localStorage.getItem(KEYS.preset);
  const p = allPresets(st.userPresets).find((x) => x.name === active);
  if (p) {
    st.presetName = p.name;
    st.params = resolve(p);
  }
} catch {
  /* storage unavailable */
}

// ---- wire up ----
C.attachCanvas(document.getElementById('table') as HTMLCanvasElement);
C.attachToast(document.getElementById('toast')!);
if (st.settings.tableKey !== '9ft') C.setTable(st.settings.tableKey, false);
const menu = initMenu();
initTopbar(menu.open);
initHud();
initVerdict();
initImageImport();

window.addEventListener('keydown', (e) => {
  if (!document.getElementById('importModal')!.hidden) return; // the import screen has its own keys
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  const step = e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1;
  if ((e.metaKey || e.ctrlKey) && !/^[zZyY]$/.test(e.key)) return; // leave browser shortcuts alone
  if (e.key === 'ArrowLeft') C.aimManually(st.shot.aimDeg + step);
  else if (e.key === 'ArrowRight') C.aimManually(st.shot.aimDeg - step);
  else if ((e.metaKey || e.ctrlKey) && (e.key === 'z' || e.key === 'Z')) e.shiftKey ? C.redo() : C.undo();
  else if ((e.metaKey || e.ctrlKey) && (e.key === 'y' || e.key === 'Y')) C.redo();
  else if (e.key === ' ') C.shoot();
  else if (e.key === 'r' || e.key === 'R') C.resetToStart();
  else if (e.key === 'n' || e.key === 'N') C.next();
  else if (e.key === 'p' || e.key === 'P') C.replay();
  else if (e.key === 'Escape' && st.replay) C.stopReplay();
  else if (e.key === 'a' || e.key === 'A') C.setMode('aim');
  else if (e.key === 'm' || e.key === 'M') C.setMode('edit');
  else if (e.key === 'l' || e.key === 'L') C.toggleLock();
  else if (e.key === 'Delete' || e.key === 'Backspace') C.removeSelected();
  else return;
  e.preventDefault();
});

// ---- initial layout: link > autosave > generator ----
let restored: Scenario | null = fromHash(location.hash);
if (!restored) {
  try {
    const raw = localStorage.getItem(KEYS.scenario);
    if (raw) restored = fromJSON(raw);
  } catch {
    restored = null;
  }
}
if (restored) applyScenario(restored);
else C.runGenerator({ seed: 1 });
emit('settings');
emit('presets');
emit('gen');
