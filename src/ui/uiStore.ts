import { useSyncExternalStore } from 'react';
import { create } from 'zustand';

export type Pane = 'places' | 'body' | 'time' | 'view' | null;

interface UiState {
  hidden: boolean;
  about: boolean;
  /** Open popover (desktop) or sheet (small screens). */
  pane: Pane;
  /** Desktop: folded for the opening shot so Earth is unobstructed; opens on the first visit elsewhere. */
  bodyFolded: boolean;
  introDone: boolean;
  set: (p: Partial<Omit<UiState, 'set'>>) => void;
}

export const useUi = create<UiState>((set) => ({
  hidden: false, about: false, pane: null, bodyFolded: true, introDone: false,
  set: (p) => set(p),
}));

const query = (q: string) => {
  const m = window.matchMedia(q);
  const sub = (cb: () => void) => { m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
  return () => useSyncExternalStore(sub, () => m.matches);
};
/** Phones, portrait or landscape. Same query as the compact block in styles.css. */
export const useCompact = query('(max-width: 860px), (max-height: 520px)');
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
