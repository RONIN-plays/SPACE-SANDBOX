import type { LoadingManager } from 'three';
import type { BodyData, BodyVisual, Quality } from '@/contracts/types';
import { createPlanet } from './planet';
import { createSun } from './sun';

export { createSky } from './sky';

export function createBodyVisual(body: BodyData, quality: Quality, manager: LoadingManager): BodyVisual {
  return body.kind === 'star' ? createSun(body, quality) : createPlanet(body, quality, manager);
}
