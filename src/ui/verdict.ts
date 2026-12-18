/** Rules UI: game status chip, aim-preview foul badge, and the notice after a foul or game end. */
import * as C from '../controller';
import { noticeFor } from '../rules';
import { on, st } from '../state';

export function initVerdict() {
  const chip = document.getElementById('gameChip')!;
  const layoutChip = document.getElementById('layoutChip')!;
  const tableChip = document.getElementById('tableChip')!;
  const badge = document.getElementById('foulBadge')!;
  const notice = document.getElementById('notice') as HTMLButtonElement;
  notice.addEventListener('click', () => C.dismissVerdict());

  const head = document.getElementById('tableHead')!;
  /** Does every visible span of the header show in full? (layout px, so right under body.scaled too) */
  const fits = () => {
    const cs = getComputedStyle(head);
    const spans = [layoutChip, tableChip, badge, chip].filter((el) => !el.hidden && getComputedStyle(el).display !== 'none');
    const gap = parseFloat(cs.columnGap) || 0;
    const need = spans.reduce((a, el) => a + el.scrollWidth, 0) + gap * Math.max(0, spans.length - 1);
    return need <= head.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  };
  /**
   * The header above the table, as long as it fits: full labels, then the short forms
   * ("9-ball rnd · 7", "9 ft", "on the 3"), then without the table. The foul badge comes
   * last: past that it is cut short with an ellipsis. Each chip's title keeps the long form.
   */
  const fitHead = () => {
    const full = { layout: C.layoutLabel(), table: C.tableLabel(), game: C.gameStatus() };
    const short = { layout: C.layoutLabel(true), table: C.tableLabel(true), game: C.gameStatus(true) };
    layoutChip.title = `${full.layout} (generator and layout option in use)`;
    tableChip.title = full.table;
    chip.title = full.game;
    chip.hidden = !full.game;
    for (const [labels, showTable] of [
      [full, true],
      [short, true],
      [short, false],
    ] as const) {
      layoutChip.textContent = labels.layout;
      tableChip.textContent = labels.table;
      tableChip.hidden = !showTable;
      chip.textContent = labels.game;
      if (fits()) return;
    }
  };
  const syncChip = fitHead;
  const syncBadge = () => {
    const f = st.mode === 'aim' && st.phase === 'setup' && !st.verdict ? st.previewFoul : null;
    badge.textContent = f ? `⚠ ${f}` : '';
    badge.title = f ?? '';
    badge.hidden = !f;
    fitHead(); // a foul appearing can need the short forms
  };
  /** Foul, ball in hand, game over: over the header line until closed. Full wording if it fits, else the short one. */
  const syncNotice = () => {
    const v = st.verdict;
    notice.hidden = !v;
    if (!v) return;
    for (const compact of [false, true]) {
      const n = noticeFor(v, compact);
      notice.title = `${n.title}\nTap to close`;
      notice.className = `notice ${n.parts[0]?.tone ?? ''}`;
      notice.replaceChildren(
        ...n.parts.map((p) => {
          const el = document.createElement('span');
          el.className = p.tone;
          el.textContent = p.text;
          return el;
        }),
      );
      if ([...notice.children].every((el) => el.scrollWidth <= el.clientWidth)) return;
    }
  };

  on((t) => {
    if (t === 'game' || t === 'layout' || t === 'history' || t === 'gen' || t === 'settings') syncChip();
    if (t === 'sim' || t === 'mode' || t === 'phase' || t === 'verdict') syncBadge();
    if (t === 'sim' && st.game?.rules === '8') syncChip(); // the 8's call follows the shot being aimed
    if (t === 'verdict') syncNotice();
  });
  new ResizeObserver(() => {
    fitHead();
    syncNotice();
  }).observe(head); // the window, or the table beside it, changed the header's width
  syncChip();
  syncBadge();
  syncNotice();
}
