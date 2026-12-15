import * as C from './controller';
import { GEN_MODES, GEN_SETS, type GenMode, type GenSet } from './generator';
import { allPresets, loadUserPresets, resolve } from './physicsPresets';
import { fromHash, fromJSON, type Scenario } from './scenario';
import { DEFAULT_SETTINGS, emit, KEYS, loadJSON, st, type Settings } from './state';
import { initHud } from './ui/hud';
import { initMenu } from './ui/menu';
import { initSpinCam } from './ui/spincam';
import { applyScenario } from './ui/scenarioIO';
import { initTopbar } from './ui/topbar';

// ---- restore persisted preferences ----
st.settings = { ...DEFAULT_SETTINGS, ...(loadJSON<Partial<Settings>>(KEYS.settings) ?? {}) };
const gen = loadJSON<{ set: GenSet; mode: GenMode }>(KEYS.gen);
if (gen && GEN_SETS.some((s) => s.key === gen.set)) st.gen.set = gen.set;
if (gen && GEN_MODES.some((m) => m.key === gen.mode)) st.gen.mode = gen.mode;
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
initSpinCam();

window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  const step = e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1;
  if (e.key === 'ArrowLeft') C.aimManually(st.shot.aimDeg + step);
  else if (e.key === 'ArrowRight') C.aimManually(st.shot.aimDeg - step);
  else if (e.key === ' ') st.phase === 'setup' ? C.shoot() : C.backToSetup();
  else if (e.key === 'r' || e.key === 'R') C.backToSetup();
  else if (e.key === 'n' || e.key === 'N') C.next();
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
