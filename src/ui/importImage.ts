/**
 * "Import image": read a layout from a screenshot or photo of a table.
 * Detection runs in the page (src/imageImport/), the user checks it on the
 * picture (corner handles on the four corner pockets, a number on each ball),
 * and Apply puts the layout on our table. Nothing is uploaded.
 */
import { DETECT_SIDE, shrink } from '../imageImport/scale';
import { placeMenu } from './topbar';
import * as C from '../controller';
import { applyH, type Pt } from '../imageImport/homography';
import { colourGuesses, detect, tableMapping, type ImgBall, type RGBAImage, type TableMapping } from '../imageImport/detect';
import { placeBalls, provisionalIds } from '../imageImport/place';
import { estimateSize, suggestTable } from '../imageImport/size';
import { customTableKey, makeTable, TABLE_SPECS, tableSpec, type Table } from '../physics/table';
import { readEmbedded } from '../embed';
import { BLOCKER_ID } from '../physics/simulate';
import { fromHash, fromJSON } from '../scenario';
import { applyScenario } from './scenarioIO';
import { drawScene, View } from '../render';
import { st } from '../state';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const MAX_SIDE = 1600;

export function initImageImport() {
  const modal = $('importModal');
  const pic = $<HTMLCanvasElement>('impPic');
  const prev = $<HTMLCanvasElement>('impPreview');
  const status = $('impStatus');
  const pop = $('impPop');
  const input = $<HTMLInputElement>('imageInput');

  let image: ImageBitmap | null = null;
  let data: RGBAImage | null = null; // the picture at detection size (DETECT_SIDE): every coordinate here is in its pixels
  let corners: Pt[] = [];
  let balls: ImgBall[] = [];
  let map: TableMapping | null = null;
  let adding = false;
  // the table the picture is read onto: the current one, or the size the picture suggests (the user picks)
  let tableKey = st.settings.tableKey;
  let tbl: Table = st.table;
  let suggestedKey: string | null = null;
  let sizeNote = '';
  // picture → screen
  let s = 1;
  let ox = 0;
  let oy = 0;

  const R = () => st.params.R;
  const say = (t: string) => (status.textContent = t);

  // ---------- the Import menu, and every way in: files, paste, drop, links ----------
  const anyInput = $<HTMLInputElement>('anyInput');
  const menu = $('importMenu');
  const link = $<HTMLInputElement>('importLink');
  const linkRow = link.closest<HTMLElement>('.i-link')!;
  $('importBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    $('exportMenu').hidden = true;
    placeMenu(menu);
    if (!menu.hidden) {
      link.value = '';
      linkRow.hidden = true;
    }
  });
  menu.addEventListener('click', (e) => {
    e.stopPropagation();
    const kind = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i;
    if (kind === 'picture') (menu.hidden = true), input.click();
    else if (kind === 'file') (menu.hidden = true), anyInput.click();
    else if (kind === 'paste') {
      // read the clipboard; when the browser won't, show a field to paste into
      navigator.clipboard
        ?.readText()
        .then((t) => {
          if (importText(t)) menu.hidden = true;
        })
        .catch(() => {
          linkRow.hidden = false;
          link.focus();
        }) ??
        ((linkRow.hidden = false), link.focus());
    } else if (kind === 'link') {
      if (importText(link.value)) menu.hidden = true;
    }
  });
  link.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && importText(link.value)) menu.hidden = true;
    e.stopPropagation();
  });
  document.addEventListener('click', () => (menu.hidden = true));

  for (const el of [input, anyInput])
    el.addEventListener('change', () => {
      const f = el.files?.[0];
      el.value = '';
      if (f) importFile(f);
    });
  window.addEventListener('paste', (e) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const f = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === 'file')?.getAsFile();
    if (f) {
      e.preventDefault();
      importFile(f);
      return;
    }
    const t = e.clipboardData?.getData('text/plain');
    if (t && (fromHash(t) || t.trim().startsWith('{'))) {
      e.preventDefault();
      importText(t);
    }
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) {
      e.preventDefault();
      importFile(f);
    }
  });

  /** A ShotCoach link or scenario JSON (text). Returns false if it is neither. */
  function importText(t: string): boolean {
    const s = t.trim();
    if (!s) return false;
    try {
      const sc = s.startsWith('{') ? fromJSON(s) : fromHash(s);
      if (!sc) throw new Error('not a ShotCoach link');
      applyScenario(sc);
      C.toast(s.startsWith('{') ? 'Scenario loaded' : 'Link loaded: exact layout and shot');
      return true;
    } catch (err) {
      C.toast(`Could not load: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Any file: a ShotCoach PNG / GIF carries its scenario (exact), any other
   * picture goes to the review screen, text is a scenario file or a link.
   */
  async function importFile(f: File) {
    const isImage = f.type.startsWith('image/') || /\.(png|gif|jpe?g|webp|heic)$/i.test(f.name);
    if (isImage) {
      const text = readEmbedded(new Uint8Array(await f.arrayBuffer()));
      if (text) {
        try {
          applyScenario(fromJSON(text));
          C.toast(`Loaded the exact layout from ${f.name}`);
          return;
        } catch {
          /* not ours after all: read the picture */
        }
      }
      return open(f);
    }
    importText(await f.text());
  }

  async function open(file: Blob) {
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(file);
    } catch {
      C.toast("Can't read that picture");
      return;
    }
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k);
    const h = Math.round(bmp.height * k);
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const cx = cv.getContext('2d', { willReadFrequently: true })!;
    cx.drawImage(bmp, 0, 0, w, h);
    // the review screen draws the sharp picture; detection, the handles and the balls use a copy at the
    // size detection was tuned for (a phone screenshot is 2500+ px: twice that scale breaks it)
    image = await createImageBitmap(cv);
    data = shrink(cx.getImageData(0, 0, w, h), DETECT_SIDE);
    modal.hidden = false;
    runDetect();
  }

  function runDetect() {
    if (!data) return;
    say('Looking for the table and balls…');
    // let the message paint before the work
    setTimeout(() => {
      const d = detect(data!, st.table, R());
      corners = d.corners;
      balls = d.balls;
      sizeTable(d.found);
      remap();
      const unknown = balls.filter((b) => b.id == null).length;
      say(
        d.found
          ? `Found the table and ${balls.length} ball${balls.length === 1 ? '' : 's'}. ${unknown ? `Tap each "?" ball to set its number. ` : ''}Drag a corner handle onto its pocket if it is off.`
          : 'Could not find the pockets: drag the four corner handles onto the corner pockets, then use + Ball to mark each ball.',
      );
    }, 30);
  }

  // ---------- table size ----------
  const IN = 0.0254;
  const short = (key: string) => (tableSpec(key)?.name ?? key).split(':')[0].replace(' (from picture)', '');
  /** Estimate the photographed table's size and preselect the closest table (or a custom size). */
  function sizeTable(found: boolean) {
    const cur = st.settings.tableKey;
    const est = found && data ? estimateSize(balls, corners, st.table, R(), data.width, data.height) : null;
    suggestedKey = null;
    if (!est) {
      sizeNote = found ? 'No balls to judge the table size by: keeping the current table.' : '';
    } else {
      const sg = suggestTable(est);
      suggestedKey = sg.key ?? customTableKey(sg.lengthM, sg.widthM);
      const pct = Math.round((est.ratio - 1) * 100);
      const look = Math.abs(pct) < 3 ? 'The balls look the right size for our ' : `The balls look ${Math.abs(pct)}% ${pct > 0 ? 'larger' : 'smaller'} than on our `;
      const w = Math.round((est.widthM / IN) * 2) / 2;
      sizeNote =
        `${look}${short(cur)}: the picture looks like ` +
        (sg.key ? `a ${short(sg.key)} table (≈ ${w}″ wide).` : `a ${w}″ × ${Math.round((est.lengthM / IN) * 2) / 2}″ table, no standard size: a temporary custom table.`) +
        ' Pick the table to place the balls on.';
    }
    pickTable(suggestedKey ?? cur);
  }
  function pickTable(key: string) {
    const spec = tableSpec(key);
    if (!spec) return;
    tableKey = key;
    tbl = key === st.settings.tableKey ? st.table : makeTable(spec);
    renderTableChips();
  }
  function renderTableChips() {
    const box = $('impTable');
    const keys = Object.keys(TABLE_SPECS);
    for (const k of [st.settings.tableKey, suggestedKey]) if (k && !keys.includes(k)) keys.push(k);
    box.querySelector('.imp-table-note')!.textContent = sizeNote;
    box.querySelector('.imp-table-chips')!.innerHTML = keys
      .map((k) => {
        const tags = [k === st.settings.tableKey ? 'current' : '', k === suggestedKey ? 'suggested' : ''].filter(Boolean).join(' · ');
        const label = tableSpec(k)!.name.includes('from picture') ? `Custom ${short(k).replace('Custom ', '')}` : short(k);
        return `<button data-table="${k}" class="${k === tableKey ? 'on' : ''}${k === suggestedKey ? ' sug' : ''}">${label}${tags ? `<small>${tags}</small>` : ''}</button>`;
      })
      .join('');
  }
  $('impTable').addEventListener('click', (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-table]')?.dataset.table;
    if (k) {
      pickTable(k);
      remap();
    }
  });

  // ---------- geometry ----------
  function remap() {
    map = data ? tableMapping(corners, tbl, R(), data.width, data.height) : null;
    draw();
  }
  const toScreen = ([x, y]: Pt): Pt => [ox + x * s, oy + y * s];
  const toPic = (sx: number, sy: number): Pt => [(sx - ox) / s, (sy - oy) / s];

  /** The layout Apply would produce (unmarked balls get provisional numbers). */
  function layout() {
    if (!map) return { placed: [], guessed: [] as number[] };
    const raw = balls.map((b) => {
      const [x, y] = map!.toTable([b.x, b.y]);
      return { x, y, id: b.id, guesses: b.guesses };
    });
    const ids = provisionalIds(raw);
    const placed = placeBalls(
      raw.map((b, i) => ({ id: ids[i], x: b.x, y: b.y })),
      tbl.L,
      tbl.W,
      R(),
    );
    return { placed, guessed: ids.filter((_, i) => balls[i].id == null) };
  }

  // ---------- drawing ----------
  function fit(c: HTMLCanvasElement) {
    const r = c.getBoundingClientRect();
    const d = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(r.width * d));
    c.height = Math.max(1, Math.round(r.height * d));
    const ctx = c.getContext('2d')!;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    return { ctx, w: r.width, h: r.height };
  }

  function draw() {
    if (modal.hidden || !image || !data) return;
    const { ctx, w, h } = fit(pic);
    s = Math.min(w / data.width, h / data.height);
    ox = (w - data.width * s) / 2;
    oy = (h - data.height * s) / 2;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, ox, oy, data.width * s, data.height * s);
    if (map) {
      // the cushion-nose outline and the pockets, as our table sees them
      const T = tbl;
      const outline: Pt[] = [
        [0, 0],
        [T.L, 0],
        [T.L, T.W],
        [0, T.W],
      ];
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 201, 64, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      outline.forEach((p, i) => {
        const [x, y] = toScreen(applyH(map!.cloth, p));
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      // head string, so the head end is obvious
      const a = toScreen(applyH(map.cloth, [T.L / 4, 0]));
      const b = toScreen(applyH(map.cloth, [T.L / 4, T.W]));
      ctx.strokeStyle = 'rgba(255, 201, 64, 0.5)';
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      ctx.restore();
    }
    // balls
    for (const bl of balls) {
      const [x, y] = toScreen([bl.x, bl.y]);
      const r = Math.max(9, bl.r * s + 3);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = bl.id == null ? '#ffc940' : '#5eead4';
      ctx.stroke();
      const label = bl.id == null ? '?' : bl.id === 0 ? 'C' : bl.id === BLOCKER_ID ? 'B' : String(bl.id);
      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tx = x + r * 0.75;
      const ty = y - r * 0.75;
      ctx.fillStyle = bl.id == null ? '#ffc940' : '#0f766e';
      ctx.beginPath();
      ctx.arc(tx, ty, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = bl.id == null ? '#111' : '#fff';
      ctx.fillText(label, tx, ty + 0.5);
    }
    // corner handles
    const names = ['Head R', 'Foot R', 'Foot L', 'Head L'];
    corners.forEach((p, i) => {
      const [x, y] = toScreen(p);
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 201, 64, 0.25)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffc940';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffc940';
      ctx.fill();
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#ffc940';
      ctx.fillText(names[i], x, y + 14);
    });
    drawPreview();
  }

  function drawPreview() {
    const { ctx, w, h } = fit(prev);
    ctx.clearRect(0, 0, w, h);
    const v = new View(tbl, w, h);
    v.fit(w, h, false);
    const { placed } = layout();
    drawScene(ctx, v, placed, R(), { grid: st.settings.grid, cloth: st.settings.cloth, cueStyle: st.settings.cueStyle });
  }

  // ---------- pointer ----------
  let drag: { kind: 'corner' | 'ball'; i: number; moved: boolean; x0: number; y0: number } | null = null;
  const hit = (sx: number, sy: number) => {
    for (let i = 0; i < corners.length; i++) {
      const [x, y] = toScreen(corners[i]);
      if (Math.hypot(x - sx, y - sy) < 18) return { kind: 'corner' as const, i };
    }
    let best = -1;
    let bd = Infinity;
    balls.forEach((b, i) => {
      const [x, y] = toScreen([b.x, b.y]);
      const d = Math.hypot(x - sx, y - sy);
      if (d < Math.max(16, b.r * s + 6) && d < bd) (best = i), (bd = d);
    });
    return best >= 0 ? { kind: 'ball' as const, i: best } : null;
  };
  const local = (e: PointerEvent) => {
    const r = pic.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  pic.addEventListener('pointerdown', (e) => {
    closePop();
    const [sx, sy] = local(e);
    const h = hit(sx, sy);
    if (h) {
      pic.setPointerCapture(e.pointerId);
      drag = { ...h, moved: false, x0: sx, y0: sy };
      return;
    }
    if (adding && map) {
      const p = toPic(sx, sy);
      const r = map.ballRadius(map.toTable(p));
      balls.push({ x: p[0], y: p[1], r, id: null, guesses: colourGuesses(null, false, false) });
      draw();
      openPop(balls.length - 1);
    }
  });
  pic.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const [sx, sy] = local(e);
    if (!drag.moved && Math.hypot(sx - drag.x0, sy - drag.y0) < 4) return;
    drag.moved = true;
    const p = toPic(sx, sy);
    if (drag.kind === 'corner') {
      corners[drag.i] = p;
      remap();
    } else {
      balls[drag.i].x = p[0];
      balls[drag.i].y = p[1];
      draw();
    }
  });
  const end = () => {
    if (drag && !drag.moved && drag.kind === 'ball') openPop(drag.i);
    drag = null;
  };
  pic.addEventListener('pointerup', end);
  pic.addEventListener('pointercancel', () => (drag = null));

  // ---------- number popover ----------
  let popFor = -1;
  function openPop(i: number) {
    popFor = i;
    const b = balls[i];
    const used = new Set(balls.filter((_, j) => j !== i).map((x) => x.id));
    const btn = (id: number | null, label: string, cls = '') =>
      `<button type="button" data-id="${id ?? ''}" class="${cls}${b.id === id ? ' on' : ''}${id != null && used.has(id) && id !== BLOCKER_ID ? ' used' : ''}">${label}</button>`;
    const likely = b.guesses.filter((n) => n !== 0).slice(0, 4);
    pop.innerHTML =
      `<div class="imp-pop-row">${btn(0, 'Cue', 'wide')}${btn(null, '?', '')}<button type="button" data-del class="del">Remove</button></div>` +
      (likely.length ? `<div class="imp-pop-label">Likely</div><div class="imp-pop-row">${likely.map((n) => btn(n, String(n), 'likely')).join('')}</div>` : '') +
      `<div class="imp-pop-grid">${Array.from({ length: 15 }, (_, k) => btn(k + 1, String(k + 1))).join('')}${btn(BLOCKER_ID, 'B')}</div>`;
    const [x, y] = toScreen([b.x, b.y]);
    const r = pic.getBoundingClientRect();
    pop.hidden = false;
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    pop.style.left = `${Math.min(Math.max(4, x - pw / 2), r.width - pw - 4)}px`;
    pop.style.top = `${y + 22 + ph < r.height ? y + 22 : Math.max(4, y - 22 - ph)}px`;
  }
  function closePop() {
    pop.hidden = true;
    popFor = -1;
  }
  pop.addEventListener('pointerdown', (e) => e.stopPropagation());
  pop.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('button');
    if (!t || popFor < 0) return;
    if (t.hasAttribute('data-del')) balls.splice(popFor, 1);
    else {
      const id = t.dataset.id === '' ? null : Number(t.dataset.id);
      // a number is unique: whoever had it becomes "?"
      if (id != null && id !== BLOCKER_ID) balls.forEach((b, j) => j !== popFor && b.id === id && (b.id = null));
      balls[popFor].id = id;
    }
    closePop();
    draw();
  });

  // ---------- buttons ----------
  $('impFile').addEventListener('click', () => input.click());
  $('impDetect').addEventListener('click', () => {
    closePop();
    runDetect();
  });
  $('impRotate').addEventListener('click', () => {
    // which pocket is which: turn the corner assignment a quarter
    corners = [corners[1], corners[2], corners[3], corners[0]];
    remap();
  });
  const addBtn = $('impAdd');
  addBtn.addEventListener('click', () => {
    adding = !adding;
    addBtn.classList.toggle('on', adding);
    pic.style.cursor = adding ? 'copy' : 'default';
    if (adding) say('Tap a ball in the picture to add it.');
  });
  $('impCancel').addEventListener('click', close);
  $('impApply').addEventListener('click', () => {
    const { placed, guessed } = layout();
    if (!placed.some((b) => b.id === 0)) {
      say('Mark the cue ball first: tap it and choose Cue.');
      return;
    }
    close();
    const switched = tableKey !== st.settings.tableKey;
    if (switched) C.setTable(tableKey, false);
    C.importLayout(placed);
    const on = switched ? ` Table: ${short(tableKey)}.` : '';
    C.toast(guessed.length ? `Imported. Guessed: ${guessed.join(', ')}. Check them in Move mode.${on}` : `Imported from the picture.${on}`);
  });
  window.addEventListener('keydown', (e) => {
    if (modal.hidden) return;
    if (e.key === 'Escape') {
      if (!pop.hidden) closePop();
      else close();
      e.stopPropagation();
    }
  });
  new ResizeObserver(() => draw()).observe(pic);

  function close() {
    closePop();
    modal.hidden = true;
    adding = false;
    addBtn.classList.remove('on');
  }

  return { open: () => input.click(), openFile: open };
}
