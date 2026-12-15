import * as C from '../controller';
import { download, exportGIF, exportPNG, stamp } from '../export';
import { fromJSON, toHash, toJSON } from '../scenario';
import { on, st } from '../state';
import { applyScenario } from './scenarioIO';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function initTopbar(openMenu: () => void) {
  $('modeAim').addEventListener('click', () => C.setMode('aim'));
  $('modeEdit').addEventListener('click', () => C.setMode('edit'));
  $('shootBtn').addEventListener('click', () => C.shoot());
  $('resetBtn').addEventListener('click', () => C.resetToStart());
  $('undoBtn').addEventListener('click', () => C.undo());
  $('redoBtn').addEventListener('click', () => C.redo());
  const syncHistory = () => {
    $<HTMLButtonElement>('resetBtn').disabled = !C.canReset();
    $<HTMLButtonElement>('undoBtn').disabled = !C.canUndo();
    $<HTMLButtonElement>('redoBtn').disabled = !C.canRedo();
    // a blocked cue: Shoot stays tappable (it explains why) but looks off
    $('shootBtn').classList.toggle('blocked', st.phase === 'setup' && st.cueBlock?.blockedBy != null);
  };
  on((t) => {
    if (t === 'history' || t === 'phase' || t === 'sim') syncHistory();
  });
  syncHistory();
  $('nextBtn').addEventListener('click', () => C.next());
  $('menuBtn').addEventListener('click', openMenu);

  // move-mode tools
  const addSel = $<HTMLSelectElement>('addSel');
  addSel.addEventListener('change', () => {
    if (addSel.value) C.addBall(parseInt(addSel.value));
    addSel.value = '';
  });
  $('removeBtn').addEventListener('click', () => C.removeSelected());
  $('lockBtn').addEventListener('click', () => C.toggleLock());

  const sync = () => {
    $('modeAim').classList.toggle('on', st.mode === 'aim');
    $('modeEdit').classList.toggle('on', st.mode === 'edit');
    $('editTools').hidden = st.mode !== 'edit';
    const present = new Set(st.balls.map((b) => b.id));
    addSel.innerHTML =
      '<option value="">+ Add ball</option>' +
      Array.from({ length: 16 }, (_, i) => i)
        .filter((i) => !present.has(i))
        .map((i) => `<option value="${i}">${i === 0 ? 'cue ball' : `${i}-ball`}</option>`)
        .join('');
    const sel = st.balls.find((b) => b.id === st.selected);
    $<HTMLButtonElement>('removeBtn').disabled = !sel;
    $<HTMLButtonElement>('lockBtn').disabled = !sel;
    $('lockBtn').querySelector('span')!.textContent = sel?.locked ? 'Unlock' : 'Lock';
    $('lockBtn').querySelector('i')!.textContent = sel?.locked ? '🔓' : '🔒';
  };
  on((t) => {
    if (t === 'mode' || t === 'layout') sync();
  });
  sync();

  initExport();
}

function initExport() {
  const btn = $('exportBtn');
  const menu = $('exportMenu');
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  });
  document.addEventListener('click', () => (menu.hidden = true));

  const fileInput = $<HTMLInputElement>('fileInput');
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    try {
      applyScenario(fromJSON(await f.text()));
      C.toast(`Loaded ${f.name}`);
    } catch (err) {
      C.toast(`Could not load: ${(err as Error).message}`);
    }
    fileInput.value = '';
  });

  menu.addEventListener('click', async (e) => {
    const kind = (e.target as HTMLElement).closest('button')?.dataset.x;
    if (!kind) return;
    menu.hidden = true;
    const R = st.params.R;
    if (kind === 'png') {
      const blob = await exportPNG(st.table, st.balls, R, st.prediction, st.shot, C.caption(), C.look);
      download(blob, `shotcoach-${stamp()}.png`);
    } else if (kind === 'gif') {
      if (!st.prediction) return;
      try {
        const blob = await exportGIF(st.table, st.balls, R, st.prediction, st.shot, C.caption(), C.look, (f) =>
          C.toast(`Encoding GIF… ${Math.round(f * 100)}%`),
        );
        download(blob, `shotcoach-${stamp()}.gif`);
        C.toast(`GIF ready (${(blob.size / 1024).toFixed(0)} KB)`);
      } catch (err) {
        C.toast(`GIF failed: ${(err as Error).message}`);
      }
    } else if (kind === 'json') {
      download(new Blob([toJSON(C.scenario())], { type: 'application/json' }), `shotcoach-${stamp()}.json`);
    } else if (kind === 'load') {
      fileInput.click();
    } else if (kind === 'link') {
      const url = `${location.origin}${location.pathname}#${toHash(C.scenario())}`;
      try {
        await navigator.clipboard.writeText(url);
        C.toast('Link copied — it reproduces this exact layout and shot.');
      } catch {
        prompt('Copy this link', url);
      }
    }
  });
}
