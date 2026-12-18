import * as C from '../controller';
import { download, exportGIF, exportPNG, shareFiles, shareSupported, stamp, type ShareResult } from '../export';
import { gifWithComment, pngWithText } from '../embed';
import { toHash, toJSON } from '../scenario';
import { on, st } from '../state';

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
  const replayBtn = $<HTMLButtonElement>('replayBtn');
  replayBtn.addEventListener('click', () => C.replay());
  const syncReplay = () => {
    const on_ = st.replay != null;
    replayBtn.disabled = !on_ && !C.canReplay();
    replayBtn.classList.toggle('on', on_);
    replayBtn.querySelector('span')!.textContent = on_ ? 'Stop' : 'Replay';
  };
  on((t) => {
    if (t === 'replay' || t === 'phase' || t === 'history' || t === 'settings' || t === 'layout') syncReplay();
  });
  syncReplay();
  $('menuBtn').addEventListener('click', openMenu);

  // ball tools, same level as Aim / Move: they act on the selected ball (Move) or the target ball (Aim)
  const subject = () => st.balls.find((b) => b.id === (st.selected ?? (st.mode === 'aim' ? st.target : null)));
  const needBall = (what: string) => {
    C.setMode('edit');
    C.toast(`Tap a ball to select it, then ${what}`);
  };
  const addSel = $<HTMLSelectElement>('addSel');
  const narrow = window.matchMedia('(max-width: 640px) and (pointer: coarse)');
  addSel.addEventListener('change', () => {
    if (addSel.value) C.addBall(parseInt(addSel.value));
    addSel.value = '';
  });
  // phones: a small grid of balls instead of the system's large picker
  const addMenu = $('addMenu');
  $('addBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    const open = addMenu.hidden;
    closeMenus();
    addMenu.hidden = !open;
    placeMenu(addMenu);
  });
  addMenu.addEventListener('click', (e) => {
    e.stopPropagation(); // a tap between the balls keeps the grid open
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-ball]')?.dataset.ball;
    if (id == null) return;
    addMenu.hidden = true;
    C.addBall(parseInt(id));
  });
  document.addEventListener('click', () => (addMenu.hidden = true));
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
    addMenu.innerHTML = Array.from({ length: 17 }, (_, i) => {
      const name = i === 0 ? 'Cue ball' : i === 16 ? 'B ball (blocker)' : `${i}-ball`;
      return `<button data-ball="${i}" title="${name}" aria-label="${name}"${present.has(i) ? ' disabled' : ''}>${i === 0 ? 'Cue' : i === 16 ? 'B' : i}</button>`;
    }).join('');
    const sel = subject();
    $('removeBtn').classList.toggle('dim', !sel);
    $('lockBtn').classList.toggle('dim', !sel);
    $('lockBtn').querySelector('span')!.textContent = sel?.locked ? 'Unlock' : 'Lock';
    $('lockBtn').classList.toggle('unlocked', !!sel?.locked); // shows the open-lock icon
  };
  on((t) => {
    if (t === 'mode' || t === 'layout' || t === 'target') sync();
  });
  narrow.addEventListener('change', sync);
  sync();

  initExport();
}

/** Close every top-bar drop-down, except the one given. */
export function closeMenus(except?: HTMLElement) {
  for (const m of document.querySelectorAll<HTMLElement>('.topbar .dd-menu')) if (m !== except) m.hidden = true;
}

/** A drop-down hangs right-aligned under its button; flip it to left-aligned when that would run off the screen. */
export function placeMenu(menu: HTMLElement) {
  menu.classList.remove('dd-left');
  if (menu.hidden) return;
  if (menu.getBoundingClientRect().left < 4) menu.classList.add('dd-left');
}

function initExport() {
  const btn = $('exportBtn');
  const menu = $('exportMenu');
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    closeMenus(menu);
    placeMenu(menu);
    if (!menu.hidden) $('exportWhat').textContent = C.exportSource().latest ? 'Latest shot: tap Replay to preview it' : 'Current set-up (no shot played yet)';
  });
  document.addEventListener('click', () => (menu.hidden = true));

  // ---- what each export produces ----
  // PNG / GIF / JSON capture the latest shot played: the position before it, that shot's paths / animation and
  // its stroke. Before any shot they use the current set-up and its predicted shot.
  const R = () => st.params.R;
  // the scenario rides inside the picture, so Import can restore it exactly
  const embedded = () => JSON.stringify(JSON.parse(toJSON(C.exportSource().scenario)));
  const makePNG = async () => {
    const src = C.exportSource();
    const png = await exportPNG(st.table, src.balls, R(), src.result, src.shot, src.caption, src.look);
    return new Blob([pngWithText(new Uint8Array(await png.arrayBuffer()), embedded()) as BlobPart], { type: 'image/png' });
  };
  const makeGIF = async () => {
    const src = C.exportSource();
    if (!src.result) throw new Error('no shot to animate');
    const blob = await exportGIF(st.table, src.balls, R(), src.result, src.shot, src.caption, src.look, (f) =>
      C.toast(`Encoding GIF… ${Math.round(f * 100)}%`),
    );
    const out = new Blob([gifWithComment(new Uint8Array(await blob.arrayBuffer()), embedded()) as BlobPart], { type: 'image/gif' });
    C.toast(`GIF ready (${(out.size / 1024).toFixed(0)} KB)${src.latest ? ': latest shot' : ''}`);
    return out;
  };
  const makeJSON = () => new Blob([toJSON(C.exportSource().scenario)], { type: 'application/json' });
  const linkURL = () => `${location.origin}${location.pathname}#${toHash(C.exportSource().scenario)}`;

  // ---- sharing through the OS share sheet ----
  menu.classList.toggle('no-share', !shareSupported());
  const ready = $<HTMLButtonElement>('shareReady');
  let readyTimer = 0;
  let pending: File[] | null = null;
  const hideReady = () => {
    ready.hidden = true;
    pending = null;
    clearTimeout(readyTimer);
  };
  ready.addEventListener('click', async () => {
    const files = pending;
    hideReady();
    if (files) await finish(await shareFiles(files), files);
  });
  /** after a share attempt: offer a fresh tap if the first one expired, or fall back to a download */
  async function finish(r: ShareResult, files: File[]) {
    if (r === 'needsTap') {
      pending = files;
      const n = files[0].name;
      ready.textContent = `Share ${n.endsWith('.gif') ? 'GIF' : n.endsWith('.png') ? 'image' : 'scenario'} ▸`;
      ready.hidden = false;
      clearTimeout(readyTimer);
      readyTimer = window.setTimeout(hideReady, 15000);
    } else if (r === 'unsupported') {
      download(files[0], files[0].name);
      C.toast("Sharing this file isn't supported here: downloaded instead");
    }
  }
  async function shareBlob(blob: Blob, name: string, alt?: File) {
    const file = new File([blob], name, { type: blob.type });
    let r = await shareFiles([file]);
    // Chrome won't share application/json: retry the same content as text/plain
    if (r === 'unsupported' && alt) r = await shareFiles([alt]);
    await finish(r, [file]);
  }

  menu.addEventListener('click', async (e) => {
    const kind = (e.target as HTMLElement).closest('button')?.dataset.x;
    if (!kind) {
      e.stopPropagation(); // a tap on a row label keeps the menu open
      return;
    }
    menu.hidden = true;
    hideReady();
    try {
      if (kind === 'png') download(await makePNG(), `shotcoach-${stamp()}.png`);
      else if (kind === 'gif') {
        download(await makeGIF(), `shotcoach-${stamp()}.gif`);
      } else if (kind === 'json') download(makeJSON(), `shotcoach-${stamp()}.json`);
      else if (kind === 'link') {
        const url = linkURL();
        try {
          await navigator.clipboard.writeText(url);
          C.toast('Link copied — it reproduces this exact layout and shot.');
        } catch {
          prompt('Copy this link', url);
        }
      } else if (kind === 'share-png') await shareBlob(await makePNG(), `shotcoach-${stamp()}.png`);
      else if (kind === 'share-gif') {
        await shareBlob(await makeGIF(), `shotcoach-${stamp()}.gif`);
      } else if (kind === 'share-json') {
        const blob = makeJSON();
        const name = `shotcoach-${stamp()}.json`;
        // Chrome checks the extension too: the plain-text copy is .txt (Load scenario reads it)
        await shareBlob(blob, name, new File([blob], name.replace(/\.json$/, '.txt'), { type: 'text/plain' }));
      } else if (kind === 'share-link') {
        try {
          await navigator.share({ url: linkURL() });
        } catch (err) {
          if ((err as Error).name !== 'AbortError') C.toast(`Could not share: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      C.toast(`Export failed: ${(err as Error).message}`);
    }
  });

}
