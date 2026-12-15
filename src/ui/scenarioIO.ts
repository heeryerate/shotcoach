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
  C.setLayout(s.balls);
  C.setShot(s.shot);
  emit('target');
}
