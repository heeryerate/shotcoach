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

  // ball tools, same level as Aim / Move: they act on the selected ball (Move) or the target ball (Aim)
  const subject = () => st.balls.find((b) => b.id === (st.selected ?? (st.mode === 'aim' ? st.target : null)));
  const needBall = (what: string) => {
    C.setMode('edit');
    C.toast(`Tap a ball to select it, then ${what}`);
  };
  const addSel = $<HTMLSelectElement>('addSel');
  const narrow = window.matchMedia('(max-width: 640px)');
  addSel.addEventListener('change', () => {
    if (addSel.value) C.addBall(parseInt(addSel.value));
    addSel.value = '';
  });
  $('removeBtn').addEventListener('click', () => {
    const b = subject();
    if (b) C.removeSelected(b.id);
    else needBall('Remove');
  });
  $('lockBtn').addEventListener('click', () => {
    const b = subject();
    if (b) C.toggleLock(b.id);
    else needBall('Lock');
  });

  const sync = () => {
    $('modeAim').classList.toggle('on', st.mode === 'aim');
    $('modeEdit').classList.toggle('on', st.mode === 'edit');
    const present = new Set(st.balls.map((b) => b.id));
    addSel.innerHTML =
      `<option value="">${narrow.matches ? '＋' : '＋ Add'}</option>` +
      Array.from({ length: 17 }, (_, i) => i)
        .filter((i) => !present.has(i))
        .map((i) => `<option value="${i}">${i === 0 ? 'cue ball' : i === 16 ? 'B ball (blocker)' : `${i}-ball`}</option>`)
        .join('');
    const sel = subject();
    $('removeBtn').classList.toggle('dim', !sel);
    $('lockBtn').classList.toggle('dim', !sel);
    $('lockBtn').querySelector('span')!.textContent = sel?.locked ? 'Unlock' : 'Lock';
    $('lockBtn').querySelector('i')!.textContent = sel?.locked ? '🔓' : '🔒';
  };
  on((t) => {
    if (t === 'mode' || t === 'layout' || t === 'target') sync();
  });
  narrow.addEventListener('change', sync);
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
