import * as C from '../controller';
import { DEFAULT_PARAMS } from '../physics/params';
import { TABLE_SPECS } from '../physics/table';
import { allPresets, resolve, sameParams } from '../physicsPresets';
import type { Scenario } from '../scenario';
import { emit, st } from '../state';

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
  C.setLayout(balls);
  C.setShot(s.shot);
  emit('target');
}
