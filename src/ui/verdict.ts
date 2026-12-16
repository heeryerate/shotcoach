/** Rules UI: game status chip, aim-preview foul badge, and the illegal-shot notice. */
import * as C from '../controller';
import { on, st } from '../state';

export function initVerdict() {
  const chip = document.getElementById('gameChip')!;
  const layoutChip = document.getElementById('layoutChip')!;
  const tableChip = document.getElementById('tableChip')!;
  const badge = document.getElementById('foulBadge')!;
  const modal = document.getElementById('verdict')!;
  const title = modal.querySelector('h2')!;
  const list = modal.querySelector('ul')!;
  const reason = modal.querySelector('.reason')!;
  const cont = document.getElementById('vContinue') as HTMLButtonElement;
  const reset = document.getElementById('vReset') as HTMLButtonElement;

  cont.addEventListener('click', () => C.resolveVerdict('continue'));
  reset.addEventListener('click', () => C.resolveVerdict('reset'));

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
  const syncModal = () => {
    const v = st.verdict;
    modal.hidden = !v;
    if (!v) return;
    const over = v.outcome === 'win' || v.outcome === 'loss';
    const two = st.game?.players === 2;
    title.textContent = v.illegalBreak
      ? 'Illegal break'
      : over
        ? v.outcome === 'win'
          ? two ? `P${v.next.over!.winner} wins` : 'You win'
          : two ? `P${v.next.over!.winner} wins` : 'Game over: you lose'
        : 'Illegal shot';
    modal.classList.toggle('win', v.outcome === 'win');
    list.innerHTML = v.fouls.map((f) => `<li>${f.text} <small>APA ${f.rule}</small></li>`).join('');
    list.hidden = v.fouls.length === 0;
    const extra = v.spot.length && !over ? ` Spotted: ${v.spot.map((id) => (id === 16 ? 'B' : id)).join(', ')}.` : '';
    reason.textContent = `${v.reason}${extra}`;
    cont.textContent = v.illegalBreak ? 'Continue (rerack)' : over ? (st.layoutSet ? 'Continue (new rack)' : 'Continue') : 'Continue';
    reset.textContent = 'Reset (undo shot)';
  };

  on((t) => {
    if (t === 'game' || t === 'layout' || t === 'history' || t === 'gen' || t === 'settings') syncChip();
    if (t === 'sim' || t === 'mode' || t === 'phase' || t === 'verdict') syncBadge();
    if (t === 'sim' && st.game?.rules === '8') syncChip(); // the 8's call follows the shot being aimed
    if (t === 'verdict') syncModal();
  });
  new ResizeObserver(fitHead).observe(head); // the window, or the table beside it, changed the header's width
  syncChip();
  syncBadge();
  syncModal();
}
