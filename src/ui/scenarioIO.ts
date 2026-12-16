import * as C from '../controller';
import { DEFAULT_PARAMS } from '../physics/params';
import { TABLE_SPECS } from '../physics/table';
import { allPresets, resolve, sameParams } from '../physicsPresets';
import { GEN_MODES, GEN_SETS } from '../generator';
import type { Scenario } from '../scenario';
import { emit, KEYS, saveJSON, st } from '../state';

/** Load a scenario (file, link or autosave) into the app. */
export function applyScenario(s: Scenario) {
  if (TABLE_SPECS[s.table] && s.table !== st.settings.tableKey) C.setTable(s.table, false);
  // a scenario without physics values (e.g. a share link) keeps the active preset
  if (s.params && Object.keys(s.params).length) {
    st.params = { ...DEFAULT_PARAMS, ...s.params };
    const match = allPresets(st.userPresets).find((p) => sameParams(resolve(p), st.params));
    st.presetName = match ? match.name : 'Scenario';
    emit('params');
    emit('presets');
  }
  // keep every ball on the cloth (links made on a larger table)
  const r = st.params.R;
  const balls = s.balls.map((b) => ({ ...b, x: Math.min(st.table.L - r, Math.max(r, b.x)), y: Math.min(st.table.W - r, Math.max(r, b.y)) }));
  // the generator layout and option it came from; older files and links: the current generator choice
  const L = s.layout;
  const info = GEN_SETS.find((g) => g.key === L?.set);
  if (L && info) {
    st.gen.set = info.key;
    if (L.mode && GEN_MODES.some((m) => m.key === L.mode)) st.gen.mode = L.mode;
    if (L.count === 'random' || (typeof L.count === 'number' && L.count >= 1 && L.count <= (info.maxBalls ?? 15))) st.gen.count = L.count;
    saveJSON(KEYS.gen, { set: st.gen.set, mode: st.gen.mode, count: st.gen.count });
    emit('gen');
  }
  C.setLayout(balls, st.gen.set, !!L?.brk);
  st.layoutFrom = L?.from === 'image' ? 'image' : null;
  emit('layout');
  C.setShot(s.shot);
  emit('target');
}
