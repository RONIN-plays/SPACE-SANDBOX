import { create } from 'zustand';
import type { EngineApi, Quality } from '@/contracts/types';

/** Simulated seconds per real second. */
export const TIME_RATES = [1, 60, 3600, 86400, 604800, 2592000, 31557600] as const;

export interface AppState {
  ready: boolean;
  loadProgress: number; // 0..1
  selectedId: string | null;
  hoveredId: string | null;
  isFlying: boolean;
  /** Mirror of the engine clock, updated ~10x per second. Engine is the writer. */
  jd: number;
  /** Camera distance to the selected body's surface, km. Engine writes, ~10x per second. */
  cameraDistanceKm: number;
  fps: number;
  /** Signed; negative runs time backwards. UI writes. */
  timeRate: number;
  paused: boolean;
  /** Off = true scale. UI writes. */
  enlarge: boolean;
  showOrbits: boolean;
  showLabels: boolean;
  quality: Quality;
  set: (patch: Partial<Omit<AppState, 'set'>>) => void;
}

export const nowJd = () => Date.now() / 86400000 + 2440587.5;

export const useStore = create<AppState>((set) => ({
  ready: false, loadProgress: 0,
  selectedId: 'earth', hoveredId: null, isFlying: false,
  jd: nowJd(), cameraDistanceKm: 0, fps: 60,
  timeRate: 1, paused: false, enlarge: false,
  showOrbits: true, showLabels: true, quality: 'medium',
  set: (patch) => set(patch),
}));

let engine: EngineApi | null = null;
export const setEngine = (e: EngineApi | null) => { engine = e; };
export const getEngine = () => engine;
