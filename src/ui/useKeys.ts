import { useEffect } from 'react';
import { useStore } from '@/state/store';
import { goOverview } from './bodies';
import { stepRate, togglePause } from './time';
import { useUi } from './uiStore';

const TYPING = 'input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]';

/** The camera keys (arrows, +, -) belong to the engine and are not handled here. */
export function useKeys(compact: boolean) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      const s = useStore.getState();
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || ui.about) return;
      const t = e.target instanceof Element ? e.target : document.body;
      if (e.key === 'Escape') {
        if (ui.pane) ui.set({ pane: null });
        else if (ui.hidden) ui.set({ hidden: false });
        return;
      }
      if (t.closest(TYPING)) return;
      if (e.key === ' ') {
        // Space already means "press" on a focused control.
        if (t.closest('button, a, input, summary') || e.repeat) return;
        e.preventDefault(); togglePause(); return;
      }
      if (e.key === ',') return stepRate(-1);
      if (e.key === '.') return stepRate(1);
      if (e.repeat) return;
      switch (e.key.toLowerCase()) {
        case '/':
          e.preventDefault();
          ui.set(compact ? { hidden: false, pane: 'places' } : { hidden: false, pane: null });
          // Focus at once if the field is there, so the first letters typed are not taken as shortcuts.
          document.getElementById('place-search')?.focus();
          if (document.activeElement?.id !== 'place-search') requestAnimationFrame(() => document.getElementById('place-search')?.focus());
          break;
        case 'o': s.set({ showOrbits: !s.showOrbits }); break;
        case 'l': s.set({ showLabels: !s.showLabels }); break;
        case 'h': ui.set({ hidden: !ui.hidden, pane: null }); break;
        case '0': goOverview(); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [compact]);
}
