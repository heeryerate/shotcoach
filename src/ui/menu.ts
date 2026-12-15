import { initCalibrationTab } from './tabs/calibration';
import { initGeneratorTab } from './tabs/generator';
import { initSettingsTab } from './tabs/settings';
import { initToolsTab } from './tabs/tools';

const $ = (id: string) => document.getElementById(id)!;

export function initMenu() {
  const drawer = $('drawer');
  const backdrop = $('backdrop');
  const tabs = drawer.querySelectorAll<HTMLButtonElement>('[data-tab]');
  const panels = drawer.querySelectorAll<HTMLElement>('[data-panel]');

  const show = (name: string) => {
    tabs.forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
    panels.forEach((p) => (p.hidden = p.dataset.panel !== name));
    try {
      localStorage.setItem('shotcoach.tab', name);
    } catch {
      /* ignore */
    }
  };
  const open = () => {
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    backdrop.hidden = false;
  };
  const close = () => {
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    backdrop.hidden = true;
  };
  tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.tab!)));
  backdrop.addEventListener('click', close);
  $('closeMenu').addEventListener('click', close);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  initGeneratorTab($('tabGenerator'), close);
  initCalibrationTab($('tabCalibration'));
  initSettingsTab($('tabSettings'));
  initToolsTab($('tabTools'));
  show(localStorage.getItem('shotcoach.tab') ?? 'generator');
  return { open, close, show };
}
