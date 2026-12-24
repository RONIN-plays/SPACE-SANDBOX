import { BODIES, getBody } from '@/data/bodies';
import type { BodyData } from '@/contracts/types';
import { getEngine } from '@/state/store';
import { useUi } from './uiStore';

export const find = (id: string | null): BodyData | undefined =>
  id ? BODIES.find((b) => b.id === id) : undefined;

export const moonsOf = (id: string) => BODIES.filter((b) => b.kind === 'moon' && b.parentId === id);
const byDistance = (a: BodyData, b: BodyData) => (a.semiMajorAxisKm ?? 0) - (b.semiMajorAxisKm ?? 0);
/** Outward from the Sun. */
export const TOP = BODIES.filter((b) => b.kind !== 'moon').sort(byDistance);

export const EARTH = getBody('earth') as BodyData;
export const SUN = getBody('sun') as BodyData;

export function goTo(id: string) {
  useUi.getState().set({ pane: null });
  getEngine()?.flyTo(id);
}
export function goOverview() {
  useUi.getState().set({ pane: null });
  getEngine()?.overview();
}
